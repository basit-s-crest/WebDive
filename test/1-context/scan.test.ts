import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { serializeManifest } from "@webdive/manifest";
import { afterEach, describe, expect, it } from "vitest";
import { ARTIFACTS, close, serveFolder } from "../support/sites.ts";
import { scan } from "../../packages/scanner/src/index.js";

const servers: Server[] = [];
afterEach(() => { for (const s of servers.splice(0)) close(s); });

async function demo(site: string): Promise<string> {
  const server = await serveFolder(join(ARTIFACTS, site), 0, site === "tasks-spa");
  servers.push(server);
  return `http://localhost:${(server.address() as AddressInfo).port}`;
}
async function site(pages: Record<string, string | number>) {
  const requested: string[] = [];
  const server = createServer((req, res) => {
    requested.push(req.url!);
    const page = pages[req.url!] ?? 404;
    if (typeof page === "number") return void res.writeHead(page, { "content-type": "text/html" }).end("error");
    if (page.startsWith("->")) return void res.writeHead(302, { location: page.slice(2) }).end();
    res.writeHead(200, { "content-type": req.url!.endsWith(".txt") ? "text/plain" : "text/html" }).end(page);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return { url: `http://localhost:${(server.address() as AddressInfo).port}`, requested };
}
const paths = (r: Awaited<ReturnType<typeof scan>>) => r.manifest.routes.map((x) => x.path);

describe("scanning", () => {
  it("finds the same site by address and by folder", async () => {
    const byUrl = await scan({ url: await demo("html-shop") });
    const byDir = await scan({ dir: join(ARTIFACTS, "html-shop") });
    expect(paths(byUrl)).toEqual(["/", "/account/orders", "/contact", "/pricing", "/products", "/products/:id"]);
    expect(serializeManifest(byUrl.manifest).replaceAll('"crawl"', '"files"')).toBe(serializeManifest(byDir.manifest));
    expect(byUrl).toMatchObject({ complete: true, warnings: [] });
  });

  it("never opens a logout or delete address", async () => {
    const { url, requested } = await site({ "/": `<a href="/logout">Log out</a><a href="/item/delete/1">Delete</a><a href="/a">A</a>`, "/a": "a" });
    const result = await scan({ url });
    expect(requested.sort()).toEqual(["/", "/a", "/robots.txt", "/sitemap.xml"]);
    expect(result.manifest.actions.map((a) => [a.label, a.destructive])).toEqual([["Log out", true], ["Delete", true]]);
  });

  it("keeps known routes when a page fails or the page limit is hit", async () => {
    const pages: Record<string, string | number> = { "/": `<a href="/a">A</a><a href="/b">B</a>`, "/a": "a", "/b": "b" };
    const { url } = await site(pages);
    const current = (await scan({ url })).manifest;
    pages["/b"] = 503;
    const failed = await scan({ url, current });
    expect(failed.complete).toBe(false);
    expect(failed.warnings[0]).toMatch(/\/b \(HTTP 503\)/);
    expect(paths(failed)).toEqual(["/", "/a", "/b"]);
    expect(paths(await scan({ url, current, maxPages: 1 }))).toEqual(["/", "/a", "/b"]);
    pages["/b"] = 404;
    expect(paths(await scan({ url, current }))).toEqual(["/", "/a"]);
  });

  it("follows redirects on the site and ignores ones that leave it", async () => {
    const { url } = await site({ "/": `<a href="/old">Old</a><a href="/out">Out</a>`, "/old": "->/new", "/new": "new", "/out": "->http://127.0.0.1:1/" });
    const other = await site({ "/": "elsewhere" });
    const leaving = await site({ "/": `<a href="/out">Out</a>`, "/out": `->${other.url}/` });
    expect(paths(await scan({ url }))).toEqual(["/", "/new"]);
    expect(paths(await scan({ url: leaving.url }))).toEqual(["/"]);
  });

  it("explains an address that cannot be read", async () => {
    await expect(scan({ url: "http://127.0.0.1:1" })).rejects.toThrow(/Could not read/);
  });

  it("says when a site needs --render, and finds its pages with it", async () => {
    const url = await demo("tasks-spa");
    const plain = await scan({ url });
    expect(paths(plain)).toEqual(["/"]);
    expect(plain.warnings[0]).toMatch(/--render/);
    const rendered = await scan({ url, render: true });
    expect(rendered.manifest.routes.map((r) => [r.path, r.title])).toEqual([["/", "Home"], ["/settings", "Settings"], ["/settings/profile", "Profile"], ["/tasks", "My tasks"]]);
    expect(rendered.manifest.actions).toMatchObject([{ label: "New task", routes: ["*"] }]);
  });
});
