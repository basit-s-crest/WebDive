import { createHash } from "node:crypto";
import { slugify, type Action, type Manifest, type Route, type RouteParam } from "@webdive/manifest";
import { distinct } from "./features.js";
import type { Page, PageLink } from "./page.js";
import type { CodeRoute } from "./source.js";

type Source = "crawl" | "files";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isIdLike = (segment: string) => /^\d+$/.test(segment) || UUID.test(segment);
const GENERIC_LINK = /^(click here|here|read more|learn more|more|view|view all|see more|see all|details|view details|open|next|previous|prev|back|continue|go|skip to .*|\W*|\d+)$/i;
const MAX_SYNONYMS = 6;

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
const singular = (word: string) => word.replace(/ies$/, "y").replace(/([^s])s$/, "$1");
const sentence = (slug: string) => {
  const words = decode(slug).replace(/\.\w+$/, "").replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** An id from text, falling back to a short hash for scripts that have no a-z letters. */
const idFrom = (text: string) => slugify(text) || createHash("sha256").update(text).digest("hex").slice(0, 8);

export function uniqueId(wanted: string, taken: Set<string>): string {
  let id = wanted;
  for (let n = 2; taken.has(id); n++) id = `${wanted}-${n}`;
  taken.add(id);
  return id;
}

/** Map `/products/1` and `/products/2` to `/products/:id`. A lone number stays as it is. */
export function groupPaths(paths: string[]): Map<string, { path: string; params: RouteParam[] }> {
  const groups = new Map<string, string[]>();
  for (const path of paths) {
    const shape = path.split("/").map((s) => (isIdLike(s) ? ":" : s)).join("/");
    groups.set(shape, [...(groups.get(shape) ?? []), path]);
  }
  const result = new Map<string, { path: string; params: RouteParam[] }>();
  for (const [shape, members] of groups) {
    if (members.length < 2) {
      for (const path of members) result.set(path, { path, params: [] });
      continue;
    }
    const segments = shape.split("/");
    const last = segments.lastIndexOf(":");
    const names = new Set<string>();
    const params: RouteParam[] = [];
    const path = segments.map((segment, index) => {
      if (segment !== ":") return segment;
      const owner = slugify(singular(segments[index - 1] ?? "")).replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
      const base = index === last ? "id" : `${owner || "parent"}Id`;
      let name = base;
      for (let n = 2; names.has(name); n++) name = `${base}${n}`;
      names.add(name);
      const numeric = members.every((m) => /^\d+$/.test(m.split("/")[index]!));
      const uuid = members.every((m) => UUID.test(m.split("/")[index]!));
      params.push({ name, type: numeric ? "number" : uuid ? "uuid" : "string" });
      return `:${name}`;
    }).join("/");
    for (const member of members) result.set(member, { path, params });
  }
  return result;
}

/** Matches the addresses a route with parameters covers. */
export function routePattern(route: { path: string; params: RouteParam[] }): RegExp {
  const types = { number: "\\d+", uuid: "[0-9a-fA-F-]{36}", string: "[^/]+" };
  const source = route.path.split("/").map((segment) => {
    const param = route.params.find((p) => `:${p.name}` === segment);
    return param ? types[param.type] : segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  });
  return new RegExp(`^${source.join("/")}$`);
}

/** The part most titles share, such as " | Acme" in "Pricing | Acme". */
function siteName(titles: string[]): string | undefined {
  const counts = new Map<string, number>();
  for (const title of new Set(titles)) {
    const parts = title.split(/\s+[|–—·-]\s+/);
    if (parts.length < 2) continue;
    for (const part of new Set([parts[0]!, parts.at(-1)!])) counts.set(part, (counts.get(part) ?? 0) + 1);
  }
  const [name, count] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [];
  return count && count >= 2 && count >= new Set(titles).size / 2 ? name : undefined;
}

export interface CodeInfo {
  routes: CodeRoute[];
  links: PageLink[];
  /** What each page offers, by address. */
  features?: Map<string, string[]>;
}

/** Combine pages that were read with routes from the code. The code decides which routes exist. */
export function buildManifest(pages: Page[], source: Source, code: CodeInfo = { routes: [], links: [] }): Manifest {
  const codePaths = new Map(code.routes.map((r) => [r.path, r]));
  const patterns = code.routes.filter((r) => r.params.length).sort((a, b) => a.params.length - b.params.length)
    .map((route) => ({ route, pattern: routePattern(route) }));
  const codeRoute = (path: string) => codePaths.get(path) ?? patterns.find((p) => p.pattern.test(path))?.route;

  const read = new Set(pages.map((p) => p.path));
  const unread = code.routes.filter((r) => !read.has(r.path))
    .map((r): Page => ({ path: r.path, title: r.title, heading: r.heading, links: [], actions: [], looksClientRendered: false }));
  const sorted = [...pages, ...unread].sort((a, b) => (a.path < b.path ? -1 : 1));
  const grouped = groupPaths(sorted.map((p) => p.path).filter((path) => !codeRoute(path)));
  for (const { path } of sorted) {
    const route = codeRoute(path);
    if (route) grouped.set(path, { path: route.path, params: route.params });
  }
  const readRoutes = new Set(pages.map((p) => grouped.get(p.path)!.path));
  const site = siteName(sorted.map((p) => p.title));
  const withoutSite = (title: string) =>
    title.split(/\s+[|–—·-]\s+/).filter((part, _, all) => all.length === 1 || part !== site).join(" - ");

  // Many apps give every page the same title. It names the site, not the page.
  const titleCounts = new Map<string, number>();
  const headingCounts = new Map<string, number>();
  for (const { title, heading } of pages) {
    titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1);
    headingCounts.set(heading, (headingCounts.get(heading) ?? 0) + 1);
  }

  const linkTexts = new Map<string, Map<string, number>>();
  for (const links of [...sorted.map((p) => p.links), code.links]) {
    for (const { path, text } of links) {
      if (!text || text.length > 40 || GENERIC_LINK.test(text)) continue;
      const texts = linkTexts.get(path) ?? new Map<string, number>();
      texts.set(text, (texts.get(text) ?? 0) + 1);
      linkTexts.set(path, texts);
    }
  }

  const seen = new Map<string, string[]>();
  for (const page of pages) {
    const { path } = grouped.get(page.path)!;
    seen.set(path, [...(seen.get(path) ?? []), ...page.actions.filter((a) => a.kind === "button").map((a) => a.label)]);
  }
  const offered = distinct(seen);

  const routeIds = new Set<string>();
  const routes = new Map<string, Route>();
  for (const page of sorted) {
    const { path, params } = grouped.get(page.path)!;
    if (routes.has(path)) continue;
    const words = path.split("/").filter((s) => s && !s.startsWith(":"));
    const id = uniqueId(path === "/" ? "home" : idFrom(decode(path.replace(/\.html?$/i, ""))), routeIds);
    let title: string;
    let names: string[] = [];
    if (params.length) {
      // Titles of single items ("Red shoes") would mislabel the whole group.
      title = sentence(/:[^/]+$/.test(path) ? singular(words.at(-1) ?? "page") : words.at(-1)!);
    } else {
      const slug = sentence(words.at(-1) ?? "");
      // "Chats 3" on a link to /chats is its name and a count of new messages.
      const texts = [...(linkTexts.get(page.path) ?? [])].sort((a, b) => b[1] - a[1]).map(([text]) => {
        const plain = text.replace(/ \d+\+?$/, "");
        return same(plain, slug) ? plain : text;
      });
      const links = [...new Set(texts)];
      const own = (titleCounts.get(page.title) ?? 0) > 1 ? "" : withoutSite(page.title);
      // Many themes put the site's name in the main heading of every page.
      const heading = (headingCounts.get(page.heading) ?? 0) > 1 ? "" : page.heading;
      title = path === "/" ? "Home" : own || (page.title && !own ? links[0] : "") || heading || links[0] || slug;
      names = [...links, heading.length <= 40 ? heading : "", path === "/" ? "" : sentence(words.at(-1)!)];
    }
    const synonyms = names
      .filter((name, i) => name && !same(name, title) && names.findIndex((n) => same(n, name)) === i)
      .slice(0, MAX_SYNONYMS);
    routes.set(path, { id, path, title, synonyms, params, features: [...new Set([...(code.features?.get(path) ?? []), ...(offered.get(path) ?? [])])], source: codePaths.has(path) ? "code" : source, locked: [] });
  }

  const found = new Map<string, Action & { on: Set<string> }>();
  for (const page of sorted) {
    const route = grouped.get(page.path)!.path;
    for (const action of page.actions) {
      const key = [action.kind, action.label.toLowerCase(), action.selector].join("\n");
      const known = found.get(key);
      if (known) {
        known.on.add(route);
        known.destructive ||= action.destructive;
      } else {
        found.set(key, { ...action, id: "", routes: [], source, locked: [], on: new Set([route]) });
      }
    }
  }
  const actionIds = new Set<string>();
  const actions = [...found.values()].map(({ on, ...action }) => ({
    ...action,
    id: uniqueId(idFrom(action.label), actionIds),
    routes: readRoutes.size > 1 && on.size === readRoutes.size ? ["*"] : [...on].sort(),
  }));
  return { version: 1, routes: [...routes.values()], actions };
}
