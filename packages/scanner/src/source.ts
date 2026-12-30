import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, extname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import type { RouteParam } from "@webdive/manifest";
import { readFeatures } from "./features.js";
import { clean, isAssetPath, normalizePath, type PageLink } from "./page.js";

export interface CodeRoute {
  path: string;
  params: RouteParam[];
  title: string;
  heading: string;
}

export interface SourceInfo {
  routes: CodeRoute[];
  /** Links written in the code, whose text says what people call a page. */
  links: PageLink[];
  /** What each page offers, by address: the buttons, tabs and menu items of the page and of the components it uses. */
  features: Map<string, string[]>;
  /** Every route CodeGraph reported and what we did with it, kept for checkpoints. */
  decisions: RouteDecision[];
  warnings: string[];
}

export interface RouteDecision {
  route: string;
  file: string;
  outcome: string;
}

/** The parts of CodeGraph we use. Everything that depends on it is in this file. */
interface Graph {
  indexAll(): Promise<{ success?: boolean; errors?: { message: string }[] }>;
  sync(): Promise<unknown>;
  getNodesByKind(kind: "route"): { name: string; filePath: string }[];
  /** Not in older versions. */
  getFileImportPairs?(): { source: string; target: string }[];
  close(): void;
}
interface CodeGraphClass {
  isInitialized(root: string): boolean;
  init(root: string): Promise<Graph>;
  open(root: string): Promise<Graph>;
}

const PACKAGE = "@colbymchenry/codegraph";

async function loadCodeGraph(root: string): Promise<CodeGraphClass> {
  // Our users did not agree to CodeGraph's usage statistics, so keep them off unless they chose otherwise.
  process.env["CODEGRAPH_TELEMETRY"] ??= "0";
  for (const from of [join(root, "package.json"), import.meta.url]) {
    let file: string;
    try {
      file = createRequire(from).resolve(PACKAGE);
    } catch {
      continue; // Not installed there: try the next place.
    }
    const module = await import(pathToFileURL(file).href);
    return module.CodeGraph ?? module.default.CodeGraph ?? module.default;
  }
  throw new Error(`Reading source code needs CodeGraph. Install it with: npm install --save-dev ${PACKAGE}`);
}

export async function readSource(root: string): Promise<SourceInfo> {
  const CodeGraph = await loadCodeGraph(root);
  // The project may be a folder of a larger one that has an index already.
  const above = indexedFolder(root, (dir) => CodeGraph.isInitialized(dir));
  const graph = above ? await CodeGraph.open(above) : await CodeGraph.init(root);
  const prefix = above ? relative(above, root).replaceAll("\\", "/") : "";
  const inside = (file: string) => (!prefix ? file : file.startsWith(prefix + "/") ? file.slice(prefix.length + 1) : undefined);
  let nodes: { name: string; filePath: string }[];
  let uses: { source: string; target: string }[];
  let current = true;
  try {
    if (above) current = await refresh(graph);
    else await graph.indexAll();
    nodes = graph.getNodesByKind("route").flatMap(({ name, filePath }) => {
      const file = inside(filePath);
      return file === undefined ? [] : [{ name, filePath: file }];
    });
    uses = (graph.getFileImportPairs?.() ?? []).flatMap(({ source, target }) => {
      const [from, to] = [inside(source), inside(target)];
      return from === undefined || to === undefined ? [] : [{ source: from, target: to }];
    });
  } finally {
    graph.close();
  }

  const { pages, decisions, warnings } = pageRoutes(await joinDjango(root, nodes));
  if (!current) warnings.push("CodeGraph was busy updating its index, so the newest changes in the code may be missing. Scan again in a minute.");
  const perFile = new Map<string, number>();
  for (const page of pages) perFile.set(page.filePath, (perFile.get(page.filePath) ?? 0) + 1);
  const routes = await Promise.all(pages.map(async ({ path, params, filePath }) => {
    // A file with one route is the page itself, so its title belongs to that route.
    const code = perFile.get(filePath) === 1 ? await readFile(join(root, filePath), "utf8").catch(() => "") : "";
    return { path, params, ...pageNames(code) };
  }));
  // A file with many routes says what the site offers, not what one page does.
  const own = pages.filter((page) => perFile.get(page.filePath) === 1).map(({ path, filePath }) => ({ path, file: filePath }));
  const features = await readFeatures({ pages: own, uses, read: (file) => readFile(join(root, file), "utf8") });
  return { routes, links: routes.length ? await readLinks(root) : [], features, decisions, warnings };
}

/** Updates the index. An editor may be doing the same, so wait for that a little. False when it stays busy. */
export async function refresh(graph: Pick<Graph, "sync">, wait = 1500): Promise<boolean> {
  for (let tries = 0; tries < 4; tries++) {
    try {
      await graph.sync();
      return true;
    } catch (error) {
      if (!/lock/i.test((error as Error).name + (error as Error).message)) throw error;
      await new Promise((go) => setTimeout(go, wait));
    }
  }
  return false;
}

/** The nearest folder with an index, going up. Never the home folder: that is not a project. */
function indexedFolder(from: string, has: (dir: string) => boolean): string | undefined {
  for (let dir = from; ; dir = dirname(dir)) {
    if (dir === homedir() || dirname(dir) === dir) return undefined;
    if (has(dir)) return dir;
  }
}

/**
 * Django spreads an address over files: "shop/" in one urls.py includes another that has "<int:id>/".
 * CodeGraph reports the parts, so put them together. What an installed package adds stays unknown.
 */
async function joinDjango(root: string, nodes: { name: string; filePath: string }[]) {
  const isDjango = (path: string) => path.endsWith(".py");
  const files = new Map<string, string>();
  for (const { name, filePath } of nodes) {
    if (isDjango(filePath) && !name.includes(" ") && !files.has(filePath)) files.set(filePath, await readFile(join(root, filePath), "utf8").catch(() => ""));
  }
  return joinUrls(files, nodes);
}

export function joinUrls(files: Map<string, string>, nodes: { name: string; filePath: string }[]) {
  const includes = new Map<string, { prefix: string; to: string | undefined }[]>();
  const included = new Set<string>();
  const parts = new Set<string>(); // Lines that lead to more addresses and are not a page themselves.
  for (const [file, text] of files) {
    if (!/\burlpatterns\b/.test(text)) continue;
    const code = text.replace(/^\s*#.*$/gm, "");
    const found: { prefix: string; to: string | undefined }[] = [];
    for (const [, prefix, target, module] of code.matchAll(/\b(?:re_path|path|url)\(\s*r?["']([^"']*)["']\s*,\s*(include\(\s*\(?\s*(?:["']([\w.]+)["'])?|[\w.]+\.urls\b)/g)) {
      parts.add(`${file}\n${prefix}`);
      if (!target!.startsWith("include")) continue;
      const end = module && `${module.replaceAll(".", "/")}.py`;
      const to = end ? [...files.keys()].find((f) => f.replaceAll("\\", "/") === end || f.replaceAll("\\", "/").endsWith(`/${end}`)) : undefined;
      if (to) included.add(to);
      found.push({ prefix: prefix!, to });
    }
    includes.set(file, found);
  }
  const bases = new Map<string, string[]>();
  const visit = (file: string, base: string, above: string[]) => {
    if (above.includes(file)) return;
    bases.set(file, [...(bases.get(file) ?? []), base]);
    for (const { prefix, to } of includes.get(file) ?? []) if (to) visit(to, base + plainPattern(prefix), [...above, file]);
  };
  for (const file of includes.keys()) if (!included.has(file)) visit(file, "/", []);
  return nodes.flatMap((node) => {
    const at = bases.get(node.filePath);
    if (!at || node.name.startsWith("/")) return [node];
    if (parts.has(`${node.filePath}\n${node.name}`)) return [];
    return at.map((base) => ({ ...node, name: base + plainPattern(node.name) }));
  });
}

/** Older Django addresses are regular expressions: "^items/(?P<id>\d+)/$" is "items/<int:id>/". */
const plainPattern = (text: string) => text.replace(/^\^/, "").replace(/\$$/, "")
  .replace(/\(\?P<(\w+)>([^()]*)\)/g, (_, name: string, rule: string) => (/^(?:\\d|\[0-9\])(?:\+|\{[\d,]+\})$/.test(rule) ? `<int:${name}>` : `<${name}>`));

/** Keep the addresses a visitor can open, written in one style. */
export function pageRoutes(nodes: { name: string; filePath: string }[]) {
  const parsed = nodes.map(({ name, filePath }) => {
    const match = /^(?:([A-Z]+)\s+)?(.*)$/.exec(name)!;
    return { name, method: match[1], raw: match[2]!, filePath };
  });
  // With a frontend router, routes that name an HTTP method are its backend.
  const hasPages = parsed.some((r) => !r.method && r.raw.startsWith("/") && !isApi(r.raw));
  const pages = new Map<string, { path: string; params: RouteParam[]; filePath: string }>();
  const decisions: RouteDecision[] = [];
  const decide = ({ method, raw, filePath }: (typeof parsed)[number]): string => {
    if (method && !["GET", "ANY", "ALL"].includes(method)) return `dropped: ${method} is not a page visit`;
    if (method && hasPages) return "dropped: backend route, since the project has a page router";
    if (!raw.startsWith("/")) return PARTIAL;
    if (isApi(raw)) return "dropped: API address";
    const route = parsePath(raw);
    if (!route) return "dropped: matches many addresses, so it cannot be spoken";
    if (isAssetPath(route.path)) return "dropped: a file, not a page";
    if (pages.has(route.path)) return `dropped: ${route.path} is already listed`;
    pages.set(route.path, { ...route, filePath });
    return `kept as ${route.path}`;
  };
  for (const route of parsed) decisions.push({ route: route.name, file: route.filePath, outcome: decide(route) });
  const partial = decisions.filter((d) => d.outcome === PARTIAL).length;
  const warnings = partial
    ? [`${partial} route(s) are only partly written in the code, as in Django's urls.py, so they were skipped. Add --url with the running site to find them.`]
    : [];
  return { pages: [...pages.values()], decisions, warnings };
}

const PARTIAL = "dropped: only part of the address is in the code";

const isApi = (path: string) => /^\/(api|graphql|trpc|_[^/]*)(\/|$)/i.test(path);

/** Read `:id`, `{id}`, `[id]` and `<int:id>`. Catch-all addresses give undefined: nobody can say them. */
export function parsePath(raw: string): { path: string; params: RouteParam[] } | undefined {
  const params: RouteParam[] = [];
  const segments: string[] = [];
  for (const segment of raw.split("/").filter(Boolean)) {
    const match = /^(?::(\w+)(\?)?|\{(\w+)(?::[^}]*)?(\?)?\}|\[(\w+)\]|<(?:(\w+):)?(\w+)>)$/.exec(segment);
    if (!match) {
      if (/[:{}[\]<>*()?]/.test(segment)) return undefined;
      segments.push(segment);
      continue;
    }
    if (match[2] || match[4]) continue; // Optional: the address works without it.
    const name = (match[1] ?? match[3] ?? match[5] ?? match[7])!;
    const type = match[6] === "int" ? "number" : match[6] === "uuid" ? "uuid" : "string";
    if (params.some((p) => p.name === name)) return undefined;
    params.push({ name, type });
    segments.push(`:${name}`);
  }
  return { path: normalizePath(`/${segments.join("/")}`), params };
}

const entities: Record<string, string> = { amp: "&", quot: '"', apos: "'", "#39": "'", lt: "<", gt: ">", nbsp: " " };
const plain = (text: string) => clean(text.replace(/&(\w+|#39);/g, (all, name: string) => entities[name] ?? all));
/** Text with code in it, such as `{user.name}`, is not a name. */
const isStatic = (text: string) => text !== "" && !/[{}<>$]|=>/.test(text);

function pageNames(code: string): { title: string; heading: string } {
  const first = (...patterns: RegExp[]) => {
    for (const pattern of patterns) {
      const text = plain(pattern.exec(code)?.[1] ?? "");
      if (isStatic(text)) return text;
    }
    return "";
  };
  return {
    title: first(/\bmetadata\b[^=;]*=\s*\{[^}]*?\btitle:\s*["'`]([^"'`]+)["'`]/, /<title>([^<]+)<\/title>/i, /\buseHead\(\s*\{[^}]*?\btitle:\s*["'`]([^"'`]+)["'`]/),
    heading: first(/<h1\b[^>]*>([^<]+)<\/h1>/i),
  };
}

const CODE = new Set([".js", ".jsx", ".ts", ".tsx", ".mjs", ".vue", ".svelte", ".astro", ".html", ".htm", ".php", ".erb", ".ejs", ".hbs", ".twig", ".liquid", ".cshtml", ".razor", ".jsp", ".jinja", ".njk"]);
const SKIP = new Set(["node_modules", "vendor", "dist", "build", "out", "coverage", "target", "bin", "obj", "test", "tests", "__tests__", "venv"]);

async function readLinks(root: string): Promise<PageLink[]> {
  const files: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || SKIP.has(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && CODE.has(extname(entry.name)) && !/\.(test|spec|stories|min)\./.test(entry.name)) files.push(path);
    }
  };
  await walk(root);
  const links: PageLink[] = [];
  files.sort();
  // Some at a time: a large project has more files than may be open at once.
  for (let i = 0; i < files.length; i += 64) {
    const texts = await Promise.all(files.slice(i, i + 64).map(async (file) => ((await stat(file)).size < 500_000 ? readFile(file, "utf8") : "")));
    for (const text of texts) links.push(...linksInCode(text));
  }
  return links;
}

/** `<Link href="/x">Text</Link>` in any template language, and `{ label: "Text", href: "/x" }` menus. */
export function linksInCode(code: string): PageLink[] {
  const links: PageLink[] = [];
  const add = (path: string, text: string) => {
    const name = plain(text.replace(/<[^>]*>/g, " "));
    if (isStatic(name) && !path.startsWith("/#")) links.push({ path: normalizePath(path.replace(/[?#].*$/, "")), text: name });
  };
  for (const m of code.matchAll(/<([A-Za-z][\w.-]*)\b[^<>]*?\s(?:href|to|routerLink)=(?:["'](\/(?!\/)[^"'{}<>]*)["']|\{\s*["'`](\/(?!\/)[^"'`{}$]*)["'`]\s*\})[^<>]*>([\s\S]{1,300}?)<\/\1\s*>/g)) {
    add((m[2] ?? m[3])!, m[4]!);
  }
  for (const m of code.matchAll(/\{[^{}]{1,400}\}/g)) {
    const path = /\b(?:href|to|path|url|link)["']?\s*:\s*["'`](\/(?!\/)[^"'`$:]*)["'`]/.exec(m[0])?.[1];
    const text = /\b(?:label|title|name|text)["']?\s*:\s*["'`]([^"'`]+)["'`]/.exec(m[0])?.[1];
    if (path && text) add(path, text);
  }
  return links;
}

/** Whether the folder looks like a project's source code, not a folder of built pages. */
export const hasSource = (root: string) =>
  ["package.json", "composer.json", "manage.py", "requirements.txt", "pyproject.toml", "Gemfile", "pom.xml", "build.gradle", "go.mod", "Cargo.toml"]
    .some((file) => existsSync(join(root, file)));
