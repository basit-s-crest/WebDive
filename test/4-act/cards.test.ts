// Big buttons with a title and a description, chosen by name or by position.
import { readFileSync } from "node:fs";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launch } from "../support/browser.ts";

const script = readFileSync(new URL("../../packages/core/dist/webdive.js", import.meta.url), "utf8");
let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(() => browser?.close());

const card = (tag: string, title: string, about: string) => `<${tag} class="card" onclick="document.title='${title}'"><div><span>*</span><div><p>${title}</p><p>${about}</p></div></div></${tag}>`;
const cards = (tag: string) => `<style>.card{display:block;cursor:pointer}p{margin:0}</style><nav><a href="/projects">Projects</a> <a href="/projects/create">Create Project</a></nav><h1>What are you creating?</h1>
  ${card(tag, "New Project", "Create a new master asset with its own site plan and deal history.")}
  ${card(tag, "Existing Project", "Add another sale under an existing master. Optionally clone layers and site plan.")}
  <button type="button">Back</button><button type="button">Continue</button>`;
const map = { version: 1, routes: [["/projects", "Projects"], ["/projects/create", "Create Project"]].map(([path, title]) => ({ path, title, synonyms: [], params: [] })), actions: [] };

async function open(tag: string) {
  const page = await (await browser.newContext()).newPage();
  await page.route("http://site.test/**", (route) => route.fulfill(route.request().url().endsWith("/map") ? { json: map } : route.request().url().endsWith("/webdive.js") ? { contentType: "text/javascript", body: script } : { contentType: "text/html", body: `<!doctype html><html lang="en"><body>${cards(tag)}<script src="/webdive.js" data-manifest="/map"></script></body></html>` }));
  await page.goto("http://site.test/projects/create");
  await page.waitForFunction(() => "webdive" in window);
  return page;
}

describe.concurrent.each(["button", "div"])("cards made with <%s>", (tag) => {
  it.each([
    ["select existing project", "Existing Project"], ["existing project", "Existing Project"], ["choose the existing project option", "Existing Project"],
    ["select new project", "New Project"], ["create new project option", "New Project"], ["select the create new project option", "New Project"],
    ["select the second option", "Existing Project"], ["second option", "Existing Project"], ["select this second option", "Existing Project"], ["choose the 2nd one", "Existing Project"], ["click on the last card", "Existing Project"], ["option two", "Existing Project"], ["pick the first one", "New Project"],
  ])("%s", async (said, title) => {
    const page = await open(tag);
    const log = await page.evaluate(async (t) => { const w = (window as any).webdive; await w.run(t).later; return w.log.at(-1); }, said);
    expect(await page.title(), JSON.stringify(log)).toBe(title);
    await page.context().close();
  });
});

it("does not guess when there is no such card", async () => {
  const page = await open("button");
  await page.evaluate(() => (window as any).webdive.run("select the fifth option"));
  expect(await page.title()).toBe("");
});

it("tells the server about the cards, in order", async () => {
  for (const tag of ["button", "div"]) {
    const page = await open(tag);
    const sent = await page.evaluate(async () => {
      const w = (window as any).webdive;
      let got: any;
      w.assistFirst = true;
      w.assist = async (request: any) => { got = request; return { steps: [{ do: "click", name: "Existing Project" }] }; };
      await w.run("please use the one where I add another sale").later;
      return got;
    });
    expect(sent.cards).toEqual([{ name: "New Project", about: "Create a new master asset with its own site plan and deal history." }, { name: "Existing Project", about: "Add another sale under an existing master. Optionally clone layers and site plan." }]);
    expect(await page.title()).toBe("Existing Project");
  }
});
