// Checkboxes the way design libraries draw them: a see-through real box, often without a label of its own.
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launch } from "../support/browser.ts";

const script = readFileSync(new URL("../../packages/core/dist/webdive.js", import.meta.url), "utf8");
let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(() => browser?.close());

const box = (id: string, more = "") => `<span style="display:inline-block; width:20px; height:20px; border:1px solid"><input type="checkbox" id="${id}" style="opacity:0" ${more}></span>`;
const TABLE = `<table><thead><tr><th>${box("all", `onchange="for (const b of document.querySelectorAll('tbody input')) b.checked = this.checked"`)}</th><th>Name</th></tr></thead><tbody>
  ${["Ann Lee", "Bo Ray", "Cara Diaz"].map((name, i) => `<tr><td>${box(`r${i}`)}</td><td><a href="#${i}">${name}</a></td><td>Active</td></tr>`).join("")}</tbody></table>`;
const LABELED = `<label>${box("news")} Send me news</label><label>${box("terms")} I agree to the terms</label><div><div>Email alerts</div>${box("alerts", 'role="switch"')}</div>`;

async function open(html: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.route("http://site.test/**", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><html lang="en"><body>${html}</body></html>` }));
  await page.goto("http://site.test/");
  await page.addScriptTag({ content: script });
  await page.waitForFunction(() => "webdive" in window);
  return page;
}
const say = (page: Page, text: string) => page.evaluate(async (t) => { const w = (window as any).webdive; await w.run(t).later; await new Promise((go) => setTimeout(go, 20)); return w.log.at(-1).did; }, text);
const on = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLInputElement>("input:checked")].map((e) => e.id));

describe.concurrent("checkboxes", () => {
  it.each([
    ["select bo ray", ["r1"]], ["tick the checkbox for ann lee", ["r0"]], ["check ann lee and cara diaz", ["r0", "r2"]],
    ["select the first row", ["r0"]], ["tick the last checkbox in the table", ["r2"]], ["select the first two rows", ["r0", "r1"]],
    ["select all", ["all", "r0", "r1", "r2"]], ["select all rows", ["all", "r0", "r1", "r2"]],
  ])("in a table: %s", async (said, ids) => {
    const page = await open(TABLE);
    expect(await say(page, said)).toMatchObject({ status: "done" });
    expect(await on(page)).toEqual(ids);
    expect(page.url()).not.toContain("#"); // Not the link with the same name.
    await page.context().close();
  });

  it("can be turned off again, one or all", async () => {
    const page = await open(TABLE);
    await say(page, "select all");
    await say(page, "deselect bo ray");
    expect(await on(page)).toEqual(["all", "r0", "r2"]);
    await say(page, "uncheck all");
    expect(await on(page)).toEqual([]);
  });

  it("still open the link when asked to, and leave a box on that is on", async () => {
    const page = await open(TABLE);
    await say(page, "select ann lee");
    expect((await say(page, "select ann lee")).message).toContain("already on");
    expect(await on(page)).toEqual(["r0"]);
    await say(page, "open bo ray");
    expect(page.url()).toContain("#1");
    expect(await on(page)).toEqual(["r0"]);
  });

  it("ask when a word fits several rows", async () => {
    const page = await open(TABLE);
    expect(await say(page, "tick active")).toMatchObject({ status: "choices", message: "Which one?" });
    expect(await on(page)).toEqual([]);
  });

  it("with a label, or words next to them", async () => {
    const page = await open(LABELED);
    await say(page, "tick send me news and i agree to the terms");
    await say(page, "turn on email alerts");
    expect(await on(page)).toEqual(["news", "terms", "alerts"]);
    await say(page, "turn off email alerts");
    await say(page, "uncheck send me news");
    expect(await on(page)).toEqual(["terms"]);
  });

  it("do not take a choice called Everyone for all rows", async () => {
    const page = await open(`${TABLE}<label><input type="radio" name="who" id="every"> Everyone</label><label><input type="radio" name="who"> Only me</label>`);
    await say(page, "choose everyone");
    expect(await on(page)).toEqual(["every"]);
  });

  it("are set by the server, which is told their labels but not the names in rows", async () => {
    const page = await open(`<div role="dialog" aria-label="Share">${LABELED}${TABLE}<button>Save</button></div>`);
    const sent = await page.evaluate(async () => {
      const w = (window as any).webdive; let sent: any;
      w.assistFirst = true;
      w.assist = async (r: any) => { sent ??= r; return { steps: [{ do: "fill", field: "Send me news", value: "on" }, { do: "fill", field: "I agree to the terms", value: "on" }] }; };
      await w.run("please set the usual two for me").later;
      return sent;
    });
    expect(sent.fields).toEqual([{ name: "Send me news", kind: "checkbox" }, { name: "I agree to the terms", kind: "checkbox" }]);
    expect(sent.buttons).toEqual(["Save"]);
    expect(JSON.stringify(sent)).not.toContain("Ann Lee");
    expect(await on(page)).toEqual(["news", "terms"]);
  });
});
