import type { Manifest, Route } from "@webdive/manifest";
import { describe, expect, it } from "vitest";
import { buildManifest, groupPaths } from "../../packages/scanner/src/build.js";
import { parseRobots } from "../../packages/scanner/src/crawl.js";
import { mergeManifest } from "../../packages/scanner/src/merge.js";
import { analyzePage, isUnsafePath, normalizePath } from "../../packages/scanner/src/page.js";

const analyze = (body: string, head = "") => analyzePage(`<html><head>${head}</head><body>${body}</body></html>`, "http://x.test/dir/page");

describe("reading a page", () => {
  it("keeps same-site page links and drops the rest", () => {
    const page = analyze(`<a href="/a/?q=1#x">A</a><a href="b">B</a><a href="https://other.test/">O</a>
      <a href="/file.pdf">P</a><a href="mailto:a@b.c">M</a><a href="http://[bad">Bad</a><a href="/v1.2">V</a>`);
    expect(page.links).toEqual([{ path: "/a", text: "A" }, { path: "/dir/b", text: "B" }, { path: "/v1.2", text: "V" }]);
  });

  it("never names a page after a link to a part of it, or a heading every page has", () => {
    const pages = ["/", "/shop"].map((path) => analyzePage(`<head><title>T</title></head><h1>My site</h1><a href="#">Instagram</a><a href="">Our story</a><a href="/#deals">Deals</a><a href="/shop">Shop</a>`, `http://x.test${path}`));
    expect(buildManifest(pages, "crawl").routes.map((r) => [r.path, r.title, r.synonyms])).toEqual([["/", "Home", []], ["/shop", "Shop", []]]);
  });

  it("names actions the way a screen reader would", () => {
    const { actions } = analyze(`<button aria-label="Close menu">x</button><span id="n">Named</span><button aria-labelledby="n">y</button>
      <button><svg><title>no</title></svg><img alt="Cart"></button><input type="submit" value="Go now"><button hidden>Hidden</button><button></button>`);
    expect(actions.map((a) => a.label)).toEqual(["Close menu", "Named", "Cart", "Go now"]);
  });

  it("keeps a label apart from its badge", () => {
    expect(analyze(`<a href="/chats"><span>Chats</span><span>3</span></a>`).links).toEqual([{ path: "/chats", text: "Chats 3" }]);
  });

  it("names pages by their links when every page has the site's title", () => {
    const links = `<a href="/chats"><span>Chats</span><span>3</span></a><a href="/help">Help Center</a>`;
    const pages = ["/", "/chats", "/help"].map((path) => analyzePage(`<head><title>My Admin</title></head><h1>Inbox</h1>${links}`, `http://x.test${path}`));
    expect(buildManifest(pages, "crawl").routes.map((r) => [r.path, r.title])).toEqual([["/", "Home"], ["/chats", "Chats"], ["/help", "Help Center"]]);
  });

  it("uses only selectors that are stable and match one element", () => {
    const { actions } = analyze(`<button id="save">Save</button><button id=":r1:">Gen</button><button name="d">One</button><button name="d">Two</button>`);
    expect(actions.map((a) => a.selector)).toEqual(['[id="save"]', undefined, undefined, undefined]);
  });

  it("marks risky actions, without blaming a neighbour for an unlabelled logout link", () => {
    const { actions } = analyze(`<button>Delete account</button><button>Save</button><a href="/logout"></a><a href="/auth/sign-out">Leave</a>`);
    expect(actions.map((a) => [a.label, a.destructive]).sort()).toEqual([["Delete account", true], ["Leave", true], ["Save", false]]);
  });

  it("spots pages that need a browser", () => {
    expect(analyze(`<div id="root"></div><script src="/app.js"></script>`).looksClientRendered).toBe(true);
    expect(analyze(`<a href="/a">A</a><script src="/app.js"></script>`).looksClientRendered).toBe(false);
  });

  it("normalises paths", () => {
    expect(["/", "/a/", "//a//b", "/a/index.html", "/index.html"].map(normalizePath)).toEqual(["/", "/a", "/a/b", "/a", "/"]);
  });

  it("knows unsafe addresses from look-alikes", () => {
    expect(["/logout", "/user/sign-out", "/item/delete/3", "/log-out.php"].every(isUnsafePath)).toBe(true);
    expect(["/blog", "/deleted-scenes", "/logouts-guide", "/removers"].some(isUnsafePath)).toBe(false);
  });
});

describe("grouping addresses", () => {
  const group = (...paths: string[]) => [...new Set([...groupPaths(paths).values()].map((g) => g.path))];
  it("groups numbered pages, but leaves a lone number", () => {
    expect(group("/products/1", "/products/22")).toEqual(["/products/:id"]);
    expect(group("/blog/2024", "/about")).toEqual(["/blog/2024", "/about"]);
  });
  it("names every parameter differently", () => {
    expect(group("/users/1/orders/5", "/users/2/orders/6")).toEqual(["/users/:userId/orders/:id"]);
    expect(group("/1/2/3", "/4/5/6")).toEqual(["/:parentId/:parentId2/:id"]);
  });
});

it("gives non-Latin names valid, distinct ids", () => {
  const page = analyzePage(`<h1>होम</h1><button>खोजें</button><button>जोड़ें</button>`, "http://x.test/%E0%A4%AE");
  const m = buildManifest([page], "crawl");
  expect(new Set([...m.routes, ...m.actions].map((x) => x.id)).size).toBe(3);
  for (const item of [...m.routes, ...m.actions]) expect(item.id).toMatch(/^[a-z0-9-]+$/);
});

describe("robots.txt", () => {
  it("follows the rules for all crawlers, longest match first", () => {
    const { allowed, sitemaps } = parseRobots(`User-agent: BadBot\nDisallow: /\n\nUser-agent: *\nDisallow: /admin # private\nAllow: /admin/help\nDisallow: /*.php$\nSitemap: https://x.test/s.xml`);
    expect(["/", "/admin", "/admin/help", "/a.php", "/a.phpx"].map(allowed)).toEqual([true, false, true, false, true]);
    expect(sitemaps).toEqual(["https://x.test/s.xml"]);
  });
});

describe("merging with the existing site map", () => {
  const route = (path: string, extra: Partial<Route> = {}): Route => ({
    id: path.replace(/\W+/g, "") || "home", path, title: path, synonyms: [], params: [], source: "crawl", locked: [], ...extra,
  });
  const map = (...routes: Route[]): Manifest => ({ version: 1, routes, actions: [] });
  const paths = (m: Manifest) => m.routes.map((r) => r.path);

  it("refreshes fields but keeps ids and locked ones", () => {
    const merged = mergeManifest(map(route("/a", { id: "mine", title: "Old", synonyms: ["ours"], locked: ["synonyms"] })), map(route("/a", { title: "New", synonyms: ["theirs"] })), true);
    expect(merged.routes[0]).toMatchObject({ id: "mine", title: "New", synonyms: ["ours"], locked: ["synonyms"] });
  });
  it("removes missing routes only after a complete scan, and never manual ones", () => {
    const current = map(route("/a"), route("/gone"), route("/hand", { source: "manual" }));
    expect(paths(mergeManifest(current, map(route("/a")), true))).toEqual(["/a", "/hand"]);
    expect(paths(mergeManifest(current, map(route("/a")), false))).toEqual(["/a", "/gone", "/hand"]);
  });
  it("does not list single pages that a parameter route covers", () => {
    const blog = route("/blog/:slug", { source: "manual", params: [{ name: "slug", type: "string" }] });
    expect(paths(mergeManifest(map(blog), map(route("/blog/hello"), route("/blog")), true))).toEqual(["/blog/:slug", "/blog"]);
    const product = route("/p/:id", { params: [{ name: "id", type: "number" }] });
    expect(paths(mergeManifest(map(product), map(route("/p/1"), route("/p/new")), false))).toEqual(["/p/:id", "/p/new"]);
  });
  it("gives a new route a free id", () => {
    expect(mergeManifest(map(route("/a", { id: "b" })), map(route("/a"), route("/b")), true).routes.map((r) => r.id)).toEqual(["b", "b-2"]);
  });
});
