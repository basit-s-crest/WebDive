import { describe, expect, it } from "vitest";
import { parseManifest, serializeManifest, slugify, type Manifest } from "../../packages/manifest/src/index.js";

const route = (id: string, path: string, params: Manifest["routes"][number]["params"] = []) => ({
  id, path, title: id, synonyms: [], params, source: "crawl" as const, locked: [],
});

describe("manifest", () => {
  it("round-trips and orders routes the same way every time", () => {
    const a = route("a", "/a");
    const b = route("b", "/b/:id", [{ name: "id", type: "number" }]);
    const text = serializeManifest({ version: 1, routes: [b, a], actions: [] });
    expect(text).toBe(serializeManifest({ version: 1, routes: [a, b], actions: [] }));
    expect(parseManifest(text).routes.map((r) => r.path)).toEqual(["/a", "/b/:id"]);
  });

  it("fills in defaults for hand-written files", () => {
    const m = parseManifest('{"version":1,"routes":[{"id":"home","path":"/","title":"Home","source":"manual"}]}');
    expect(m.routes[0]).toMatchObject({ synonyms: [], params: [], locked: [] });
    expect(m.actions).toEqual([]);
  });

  it.each([
    ["broken JSON", "{", /not valid JSON/],
    ["wrong version", '{"version":2,"routes":[]}', /version/],
    ["duplicate paths", JSON.stringify({ version: 1, routes: [route("a", "/a"), route("b", "/a")] }), /duplicate path "\/a"/],
    ["undeclared params", JSON.stringify({ version: 1, routes: [route("a", "/a/:id")] }), /do not match path/],
    ["unknown fields", JSON.stringify({ version: 1, routes: [{ ...route("a", "/a"), sinonyms: [] }] }), /sinonyms/],
  ])("rejects %s", (_name, json, message) => {
    expect(() => parseManifest(json)).toThrow(message);
  });

  it("slugifies accented text", () => expect(slugify("  Café & Menü ")).toBe("cafe-menu"));
});
