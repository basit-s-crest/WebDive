// Finds, prepares and starts the test websites in artifacts/.
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, cpSync, createReadStream, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { serializeManifest, type Manifest } from "@webdive/manifest";
import { scan } from "@webdive/scanner";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const ARTIFACTS = join(ROOT, "artifacts");
export const CHECKPOINTS = join(ROOT, "test", "checkpoints");
const ENGINE = join(ROOT, "packages", "core", "dist");
const FILES = ["webdive.js", "webdive-cloud.js"];

export interface Command {
  from: string;
  say: string;
  /** Said first, to set the scene. */
  before?: string[];
  /** What the log should show, when it differs from what was said. */
  heard?: string;
  /** The page or element it should mean. Null when it should not settle on one. */
  understand: string | null;
  then: { path?: string; text?: string; status?: string; noReload?: boolean };
}

/** The contents of a website's webdive.test.json. */
export interface Site {
  name: string;
  folder: string;
  about: string;
  /** Left out when the website cannot run here, so only its context is tested. */
  run?: { port: number; command?: string[]; static?: boolean; singlePage?: boolean };
  /** Folder whose files the website serves. */
  public?: string;
  scan: { src?: string; dir?: string; url?: boolean; render?: boolean; exclude?: string[] };
  expect: { routes: string[] };
  commands?: Command[];
}

export type Checkpoint = (name: string, data: unknown) => void;

export function loadSites(): Site[] {
  return readdirSync(ARTIFACTS).filter((name) => existsSync(join(ARTIFACTS, name, "webdive.test.json"))).map((name) => {
    const folder = join(ARTIFACTS, name);
    return { name, folder, ...JSON.parse(readFileSync(join(folder, "webdive.test.json"), "utf8")) };
  });
}

export const isInstalled = (site: Site) => !existsSync(join(site.folder, "package-lock.json")) || existsSync(join(site.folder, "node_modules"));

/** Start the website and gather its context: what a developer does when adding WebDive. */
export async function prepareSite(site: Site, checkpoint: Checkpoint): Promise<{ url?: string; manifest: Manifest; warnings: string[]; stop(): void }> {
  const publicFile = (name: string) => join(site.folder, site.public ?? ".", name);
  const gather = async (url?: string) => {
    const { src, dir, render, exclude } = site.scan;
    const result = await scan({
      src: src && resolve(site.folder, src), dir: dir && resolve(site.folder, dir), url: site.scan.url ? url : undefined, render, exclude, checkpoint,
    });
    if (site.run) writeFileSync(publicFile("webdive.manifest.json"), serializeManifest(result.manifest));
    return result;
  };
  if (site.run) for (const file of FILES) copyFileSync(join(ENGINE, file), publicFile(file));
  // Reading only files needs no running website. The site map must be there before some servers start.
  const early = site.scan.url ? undefined : await gather();
  const running = site.run ? await startSite(site) : undefined;
  try {
    const { manifest, warnings } = early ?? await gather(running?.url);
    return { ...(running && { url: running.url }), manifest, warnings, stop: () => running?.stop() };
  } catch (error) {
    running?.stop();
    throw error;
  }
}

async function startSite(site: Site): Promise<{ url: string; stop(): void }> {
  const { port, command, singlePage = false } = site.run!;
  const url = `http://localhost:${port}`;
  // Already started with "npm run site": use it, and leave it running.
  if (await answers(url)) return { url, stop() {} };
  if (!command) {
    const server = await serveFolder(site.folder, port, singlePage);
    return { url, stop: () => close(server) };
  }
  const child = spawn(process.execPath, command, { cwd: site.folder, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" } });
  let output = "";
  const collect = (data: Buffer) => { output = (output + data).slice(-3000); };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  const stop = () => {
    if (child.exitCode !== null) return;
    // Development servers start helpers of their own, which kill() leaves behind on Windows.
    if (process.platform === "win32") try { execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* Already gone. */ }
    else child.kill();
  };
  for (const end = Date.now() + 60_000; Date.now() < end; await sleep(200)) {
    if (child.exitCode !== null) break;
    if (await answers(url)) return { url, stop };
  }
  stop();
  throw new Error(`${site.name} did not start:\n${output}`);
}

const answers = (url: string) => fetch(url, { signal: AbortSignal.timeout(20_000) }).then((r) => r.body?.cancel().then(() => true) ?? true, () => false);

/** Serve a private copy of a plain website, with its log and speech addresses replaced, so tests never share files. */
export async function serveCopy(name: string, log?: string, stt?: string, port = 0): Promise<{ url: string; stop(): void }> {
  const folder = mkdtempSync(join(tmpdir(), "webdive-site-"));
  cpSync(join(ARTIFACTS, name), folder, { recursive: true });
  for (const file of readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".html"))) {
    const html = readFileSync(join(folder, file), "utf8");
    writeFileSync(join(folder, file), html.replace(/ data-log="[^"]*"/, (log ? ` data-log="${log}"` : "") + (stt ? ` data-stt="${stt}"` : "")));
  }
  for (const file of FILES) copyFileSync(join(ENGINE, file), join(folder, file));
  writeFileSync(join(folder, "webdive.manifest.json"), serializeManifest((await scan({ dir: folder })).manifest));
  const server = await serveFolder(folder, port, name === "tasks-spa");
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    stop() {
      close(server);
      rmSync(folder, { recursive: true, force: true });
    },
  };
}

export function close(server: Server): void {
  server.closeAllConnections();
  server.close();
}

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".json": "application/json", ".xml": "application/xml", ".js": "text/javascript", ".css": "text/css" };

/** A small web server. With singlePage, every unknown address gets index.html. Port 0 picks a free one. */
export async function serveFolder(root: string, port = 0, singlePage = false): Promise<Server> {
  const folder = resolve(root);
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url!, "http://localhost").pathname);
    const wanted = resolve(folder, `.${path}`);
    const isFile = (file: string) => existsSync(file) && statSync(file).isFile();
    let file = wanted === folder || wanted.startsWith(folder + sep) ? [wanted, `${wanted}.html`, join(wanted, "index.html")].find(isFile) : undefined;
    if (!file && singlePage && !extname(path)) file = join(folder, "index.html");
    if (!file) return void res.writeHead(404, { "content-type": "text/html" }).end("<h1>Not found</h1>");
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  await new Promise<void>((done, fail) => server.once("error", fail).listen(port, done));
  return server;
}
