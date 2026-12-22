import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";

const bin = fileURLToPath(new URL("../../packages/cli/bin/webdive.js", import.meta.url));
const demo = fileURLToPath(new URL("../../artifacts/html-shop", import.meta.url));
let cwd: string;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "webdive-"));
  await cp(demo, join(cwd, "site"), { recursive: true });
});
afterEach(() => rm(cwd, { recursive: true, force: true }));

const run = (...args: string[]) => new Promise<{ code: number; out: string }>((done) => {
  execFile(process.execPath, [bin, ...args], { cwd }, (error, stdout, stderr) => done({ code: error ? Number(error.code) : 0, out: stdout + stderr }));
});
const file = () => join(cwd, "webdive.manifest.json");

it("keeps the site map current as the site changes, without losing hand edits", async () => {
  expect(await run("scan", "--dir", "site")).toMatchObject({ code: 0, out: expect.stringContaining("6 routes") });
  expect((await run("check", "--dir", "site")).code).toBe(0);

  const map = JSON.parse(await readFile(file(), "utf8"));
  const pricing = map.routes.find((r: { path: string }) => r.path === "/pricing");
  Object.assign(pricing, { synonyms: ["how much"], locked: ["synonyms"] });
  await writeFile(file(), JSON.stringify(map));
  await writeFile(join(cwd, "site", "careers.html"), "<title>Careers | Acme Shop</title><h1>Careers</h1>");
  await rm(join(cwd, "site", "contact.html"));

  const stale = await run("check", "--dir", "site");
  expect(stale.code).toBe(1);
  expect(stale.out).toContain("+ route  /careers");
  expect(stale.out).toContain("- route  /contact");

  expect((await run("scan", "--dir", "site")).code).toBe(0);
  expect((await run("check", "--dir", "site")).code).toBe(0);
  const shown = (await run("inspect")).out;
  expect(shown).toMatch(/\/pricing .*how much/);
  expect(shown).toContain("/careers");
  expect(shown).not.toContain("/contact");
});

it("saves what every step found", async () => {
  expect((await run("scan", "--dir", "site", "--checkpoints", "why")).code).toBe(0);
  const read = JSON.parse(await readFile(join(cwd, "why", "3-pages-read.json"), "utf8"));
  expect(read.visits).toContainEqual({ path: "pricing.html", outcome: "read" });
  expect(JSON.parse(await readFile(join(cwd, "why", "4-site-map.json"), "utf8")).routes).toHaveLength(6);
});

it("refuses to overwrite a site map it cannot read", async () => {
  await writeFile(file(), "{ broken");
  expect(await run("scan", "--dir", "site")).toMatchObject({ code: 1, out: expect.stringContaining("not valid JSON") });
  expect(await readFile(file(), "utf8")).toBe("{ broken");
});

it("explains wrong usage", async () => {
  const cases = [["scan", "--url", "a", "--dir", "b"], ["scan", "--url", "localhost:3000"], ["bogus"], ["scan", "--dir", "site", "--max-pages", "0"], ["scan", "--nope"]];
  for (const result of await Promise.all(cases.map((args) => run(...args)))) expect(result.code).toBe(2);
  expect(await run("check", "--dir", "site")).toMatchObject({ code: 1, out: expect.stringContaining('Run "webdive scan" first') });
});
