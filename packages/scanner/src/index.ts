import { matchesGlob } from "node:path";
import type { Manifest } from "@webdive/manifest";
import { buildManifest, type CodeInfo } from "./build.js";
import { crawl, fetchLoader, type CollectedPages } from "./crawl.js";
import { withoutPageNames } from "./features.js";
import { readHtmlFolder } from "./files.js";
import { mergeManifest } from "./merge.js";
import { hasSource, readSource } from "./source.js";

export { mergeManifest } from "./merge.js";

export interface ScanOptions {
  /** Project folder, whose routes are read from its source code. Combine with `url` to add names from the pages. */
  src?: string | undefined;
  /** Address of the running site. */
  url?: string | undefined;
  /** Folder of built HTML. Not together with `url`. */
  dir?: string | undefined;
  /** Open pages in Chrome or Edge, for sites that render with JavaScript. */
  render?: boolean | undefined;
  maxPages?: number | undefined;
  concurrency?: number | undefined;
  ignoreRobots?: boolean | undefined;
  /** Address patterns to leave out, such as `/admin/**`. The manifest is public once the site ships. */
  exclude?: string[] | undefined;
  /** Called after each step with what it found, for finding out why a page is missing or misnamed. */
  checkpoint?: ((name: string, data: unknown) => void) | undefined;
  /** The existing manifest, whose hand edits are kept. */
  current?: Manifest | undefined;
}

export interface ScanResult {
  manifest: Manifest;
  pageCount: number;
  complete: boolean;
  warnings: string[];
}

export async function scan(options: ScanOptions): Promise<ScanResult> {
  if (options.url && options.dir) throw new Error("Give a url or a dir, not both.");
  if (!options.url && !options.dir && !options.src) throw new Error("Give a src, url or dir to scan.");

  const { checkpoint = () => {} } = options;
  let code: CodeInfo | undefined;
  let { dir } = options;
  const warnings: string[] = [];
  if (options.src && hasSource(options.src)) {
    const source = await readSource(options.src);
    checkpoint("1-routes-in-code", source.decisions);
    checkpoint("2-names-in-code", { pages: source.routes, links: source.links, features: Object.fromEntries(source.features) });
    warnings.push(...source.warnings);
    if (source.routes.length) code = source;
    else if (!options.url && !dir) throw new Error("Found no page routes in the source code. Start the site and add --url with its address.");
  } else if (options.src && !options.url) {
    dir ??= options.src; // A plain HTML site is its own source.
  }

  let read: CollectedPages = { pages: [], visits: [], complete: true, warnings: [] };
  if (options.url) read = await crawlSite(options);
  else if (dir) read = await readHtmlFolder(dir);
  const { pages, complete } = read;
  if (options.url || dir) checkpoint("3-pages-read", { complete, visits: read.visits, pages });
  warnings.push(...read.warnings);

  if (!options.render && pages.some((p) => p.looksClientRendered)) {
    warnings.push(dir
      ? "This site renders with JavaScript, so its files show few pages. Run it and use --url with --render."
      : "This site renders with JavaScript. Add --render to find all its pages.");
  }
  const merged = mergeManifest(options.current, buildManifest(pages, options.url ? "crawl" : "files", code), complete);
  const manifest = leaveOut({ ...merged, routes: withoutPageNames(merged.routes) }, options.exclude ?? []);
  const internal = manifest.routes.filter((r) => r.source !== "manual" && /^\/(admin|internal|debug)(\/|$)/i.test(r.path));
  if (internal.length) {
    warnings.push(`The site map is public once the site ships, and it lists ${internal.map((r) => r.path).slice(0, 3).join(", ")}. To leave pages out, use --exclude "/admin/**".`);
  }
  const listed = new Set(manifest.routes.map((r) => r.path));
  checkpoint("4-site-map", { leftOut: merged.routes.map((r) => r.path).filter((path) => !listed.has(path)), ...manifest });
  return { manifest, pageCount: pages.length, complete, warnings };
}

function leaveOut(manifest: Manifest, patterns: string[]): Manifest {
  // "/admin/**" also covers "/admin" itself.
  const excluded = (path: string) => patterns.some((p) => matchesGlob(path, p) || (p.endsWith("/**") && path === p.slice(0, -3)));
  return {
    ...manifest,
    routes: manifest.routes.filter((r) => r.source === "manual" || !excluded(r.path)),
    actions: manifest.actions
      .map((a) => (a.source === "manual" ? a : { ...a, routes: a.routes.filter((path) => !excluded(path)) }))
      .filter((a) => a.routes.length > 0),
  };
}

async function crawlSite(options: ScanOptions) {
  const loader = options.render ? await (await import("./browser.js")).browserLoader() : fetchLoader;
  try {
    return await crawl({
      url: options.url!,
      maxPages: options.maxPages ?? 500,
      concurrency: options.concurrency ?? 5,
      ignoreRobots: options.ignoreRobots ?? false,
      loader,
    });
  } finally {
    await loader.close();
  }
}
