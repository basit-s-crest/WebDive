import { gunzipSync } from "node:zlib";
import * as cheerio from "cheerio";
import { analyzePage, isAssetPath, isUnsafePath, normalizePath, type Page } from "./page.js";

export interface LoadedPage {
  status: number;
  /** Address after redirects. */
  url: string;
  /** Undefined when the response is not HTML. */
  html?: string;
}

export interface Loader {
  load(url: string): Promise<LoadedPage>;
  close(): Promise<void>;
}

export interface CrawlOptions {
  url: string;
  maxPages: number;
  concurrency: number;
  ignoreRobots: boolean;
  loader: Loader;
}

/** What happened to one address, kept for checkpoints. */
export interface Visit {
  path: string;
  outcome: string;
}

export interface CollectedPages {
  pages: Page[];
  visits: Visit[];
  /** False when pages may be missing, so nothing should be removed from the site map. */
  complete: boolean;
  warnings: string[];
}

export const USER_AGENT = "WebDiveScanner/0.0";
const TIMEOUT = 15_000;

const get = (url: string) => fetch(url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT) });

export const fetchLoader: Loader = {
  async load(url) {
    const response = await get(url);
    const isHtml = /text\/html|application\/xhtml/.test(response.headers.get("content-type") ?? "");
    if (!isHtml) await response.body?.cancel();
    return { status: response.status, url: response.url, ...(isHtml && { html: await response.text() }) };
  },
  async close() {},
};

export async function crawl(options: CrawlOptions): Promise<CollectedPages> {
  const start = new URL(options.url);
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\]|.+\.(localhost|test))$/.test(start.hostname);
  const warnings: string[] = [];
  const robots = parseRobots(await getText(new URL("/robots.txt", start).href));
  const allowed = options.ignoreRobots || isLocal ? () => true : robots.allowed;

  const queue: string[] = [];
  const queued = new Set<string>();
  const blocked = new Set<string>();
  const enqueue = (pathname: string) => {
    const path = normalizePath(pathname);
    if (queued.has(path) || isAssetPath(path) || isUnsafePath(path)) return;
    if (!allowed(path)) return void blocked.add(path);
    queued.add(path);
    queue.push(path);
  };

  enqueue(start.pathname);
  for (const pathname of await readSitemaps(start, robots.sitemaps, isLocal)) enqueue(pathname);

  const pages = new Map<string, Page>();
  const failed: string[] = [];
  const visits: Visit[] = [];
  // Pages load side by side but are handled in order, so the same site always gives the same result.
  const loads: Promise<LoadedPage | Error>[] = [];
  let loading = 0;
  const loadMore = () => {
    while (loading < options.concurrency && loads.length < Math.min(queue.length, options.maxPages)) {
      loading++;
      loads.push(options.loader.load(new URL(queue[loads.length]!, start).href).catch((error: Error) => error).finally(() => {
        loading--;
        loadMore();
      }));
    }
  };
  let next = 0;
  for (; next < Math.min(queue.length, options.maxPages); next++) {
    loadMore();
    const path = queue[next]!;
    const result = await loads[next]!;
    delete loads[next]; // Large sites would fill the memory.
    const handle = () => {
      const note = (outcome: string) => void visits.push({ path, outcome });
      const fail = (reason: string) => {
        failed.push(`${path} (${reason})`);
        note(`failed: ${reason}`);
      };
      if (result instanceof Error) return fail(result.message.split("\n")[0]!);
      if (result.status === 429 || result.status >= 500) return fail(`HTTP ${result.status}`);
      if (result.status >= 400) return note(`skipped: HTTP ${result.status}`);
      if (new URL(result.url).origin !== start.origin) return note("skipped: redirects to another site");
      if (!result.html) return note("skipped: not an HTML page");
      const page = analyzePage(result.html, result.url);
      // Apps that render in the browser answer 200 even for pages that don't exist.
      if (options.loader !== fetchLoader && /^(error )?404\b|^(page )?not found\b/i.test(page.heading)) return note("skipped: shows a not found message");
      if (pages.has(page.path)) return note(`skipped: same page as ${page.path}`);
      note(page.path === path ? "read" : `read: redirects to ${page.path}`);
      pages.set(page.path, page);
      queued.add(page.path);
      for (const link of page.links) enqueue(link.path);
    };
    handle();
  }

  if (pages.size === 0) {
    const reason = failed[0] ?? (blocked.size ? "robots.txt blocks it; use --ignore-robots on a site you own" : "no HTML page there");
    throw new Error(`Could not read ${start.href}: ${reason}`);
  }
  const unread = queue.length - next;
  if (unread > 0) warnings.push(`Stopped at ${options.maxPages} pages with at least ${unread} more to read. Raise --max-pages to cover them.`);
  if (failed.length) warnings.push(`${failed.length} page(s) failed to load: ${failed.slice(0, 5).join(", ")}`);
  if (blocked.size) warnings.push(`robots.txt blocks ${blocked.size} page(s). Use --ignore-robots on a site you own.`);
  visits.push(...[...blocked].map((path) => ({ path, outcome: "skipped: blocked by robots.txt" })), ...queue.slice(next).map((path) => ({ path, outcome: "not read: page limit reached" })));
  return { pages: [...pages.values()], visits, complete: unread <= 0 && failed.length === 0 && blocked.size === 0, warnings };
}

async function getText(url: string): Promise<string> {
  try {
    const response = await get(url);
    if (!response.ok) return "";
    const bytes = Buffer.from(await response.arrayBuffer());
    return (bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes).toString("utf8");
  } catch {
    return ""; // robots.txt and sitemaps are optional.
  }
}

/** Paths listed in the site's sitemaps, following sitemap indexes. */
async function readSitemaps(start: URL, declared: string[], isLocal: boolean): Promise<string[]> {
  const pending = declared.length ? [...declared] : ["/sitemap.xml"];
  const seen = new Set<string>();
  const paths: string[] = [];
  // Local builds often list the production address, so only the path counts there.
  const resolve = (loc: string) => {
    try {
      const url = new URL(loc.trim(), start);
      if (url.origin === start.origin) return url;
      return isLocal ? new URL(url.pathname, start) : undefined;
    } catch {
      return undefined;
    }
  };
  while (pending.length && seen.size < 50) {
    const url = resolve(pending.shift()!);
    if (!url || seen.has(url.href)) continue;
    seen.add(url.href);
    const $ = cheerio.load(await getText(url.href), { xml: true });
    $("sitemap > loc").each((_, el) => void pending.push($(el).text()));
    $("url > loc").each((_, el) => {
      const page = resolve($(el).text());
      if (page) paths.push(page.pathname);
    });
  }
  return paths;
}

/** The rules for all crawlers: the longest matching rule wins, and Allow wins a tie. */
export function parseRobots(text: string) {
  const sitemaps: string[] = [];
  const rules: { allow: boolean; length: number; pattern: RegExp }[] = [];
  let applies = false;
  let inAgents = false;
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([a-z-]+)\s*:\s*(.*?)\s*(?:#.*)?$/i.exec(line);
    if (!match) continue;
    const key = match[1]!.toLowerCase();
    const value = match[2]!;
    if (key === "sitemap") sitemaps.push(value);
    else if (key === "user-agent") {
      applies = (inAgents && applies) || value === "*";
      inAgents = true;
    } else {
      inAgents = false;
      if (!applies || !value || (key !== "allow" && key !== "disallow")) continue;
      const source = value.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\$(?!$)/g, "\\$");
      rules.push({ allow: key === "allow", length: value.length, pattern: new RegExp(`^${source}`) });
    }
  }
  const allowed = (path: string) => {
    const best = rules.filter((r) => r.pattern.test(path)).sort((a, b) => b.length - a.length || Number(b.allow) - Number(a.allow))[0];
    return best?.allow ?? true;
  };
  return { sitemaps, allowed };
}
