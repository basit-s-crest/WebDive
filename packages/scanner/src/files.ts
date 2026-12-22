import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { CollectedPages } from "./crawl.js";
import { analyzePage, normalizePath } from "./page.js";

const ORIGIN = "http://site.invalid";
const NOT_PAGES = /(^|\/)(404|500|_not-found)(\.html|\/index\.html)$/;

/** Read a folder of built HTML, such as `dist`, `out` or `public`. */
export async function readHtmlFolder(dir: string): Promise<CollectedPages> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((e) => e.isFile() && /\.html?$/i.test(e.name))
    .map((e) => relative(dir, join(e.parentPath, e.name)).split(sep).join("/"))
    .filter((f) => !f.split("/").includes("node_modules") && !NOT_PAGES.test(f))
    .sort();
  if (files.length === 0) {
    throw new Error(`No HTML files in ${dir}. Build the site first, or scan it running with --url.`);
  }

  const pages = await Promise.all(files.map(async (file) => {
    const url = new URL(file.split("/").map(encodeURIComponent).join("/"), `${ORIGIN}/`);
    return analyzePage(await readFile(join(dir, file), "utf8"), url.href);
  }));

  // `about.html` may be served as `/about` or `/about.html`: follow the site's own links.
  const linked = new Set(pages.flatMap((p) => p.links.map((l) => l.path)));
  const usesExtensions = [...linked].some((path) => /\.html?$/i.test(path));
  for (const page of pages) {
    const short = normalizePath(page.path.replace(/\.html?$/i, ""));
    if (linked.has(short) || (!linked.has(page.path) && !usesExtensions)) page.path = short;
  }
  const unique = new Map(pages.map((p) => [p.path, p]));
  return { pages: [...unique.values()], visits: files.map((path) => ({ path, outcome: "read" })), complete: true, warnings: [] };
}
