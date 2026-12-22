import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { RouteParam } from "@webdive/manifest";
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
  const known = CodeGraph.isInitialized(root);
  const graph = known ? await CodeGraph.open(root) : await CodeGraph.init(root);
  let nodes: { name: string; filePath: string }[];
  try {
    if (known) await graph.sync();
    else await graph.indexAll();
    nodes = graph.getNodesByKind("route").map(({ name, filePath }) => ({ name, filePath }));
  } finally {
    graph.close();
  }

  const { pages, decisions, warnings } = pageRoutes(nodes);
  const perFile = new Map<string, number>();
  for (const page of pages) perFile.set(page.filePath, (perFile.get(page.filePath) ?? 0) + 1);
  const routes = await Promise.all(pages.map(async ({ path, params, filePath }) => {
    // A file with one route is the page itself, so its title belongs to that route.
    const code = perFile.get(filePath) === 1 ? await readFile(join(root, filePath), "utf8").catch(() => "") : "";
    return { path, params, ...pageNames(code) };
  }));
  return { routes, links: routes.length ? await readLinks(root) : [], decisions, warnings };
}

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
  for (const file of files.sort()) {
    if ((await stat(file)).size < 500_000) links.push(...linksInCode(await readFile(file, "utf8")));
  }
  return links;
}

/** `<Link href="/x">Text</Link>` in any template language, and `{ label: "Text", href: "/x" }` menus. */
export function linksInCode(code: string): PageLink[] {
  const links: PageLink[] = [];
  const add = (path: string, text: string) => {
    const name = plain(text.replace(/<[^>]*>/g, " "));
    if (isStatic(name)) links.push({ path: normalizePath(path.replace(/[?#].*$/, "")), text: name });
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
