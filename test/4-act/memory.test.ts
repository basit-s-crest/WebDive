// What was said and done lately, kept in a sliding window.
import { readFileSync } from "node:fs";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { slide } from "../../packages/core/src/memory.js";
import { launch } from "../support/browser.ts";

describe("the window", () => {
  const turn = (i: number, time = i, size = 5) => ({ said: String(i).padEnd(size, "x"), did: "", page: "", time });
  it("keeps the newest ten, in order", () => {
    const kept = slide(Array.from({ length: 25 }, (_, i) => turn(i)), 25);
    expect(kept.map((t) => t.time)).toEqual([15, 16, 17, 18, 19, 20, 21, 22, 23, 24]);
  });
  it("drops what is over five minutes old", () => expect(slide([turn(1, 0), turn(2, 200_000)], 400_000).map((t) => t.time)).toEqual([200_000]));
  it("drops old ones when they are too long together, but always keeps the last", () => {
    expect(slide([turn(1, 1, 900), turn(2, 2, 900), turn(3, 3, 900)], 3).map((t) => t.time)).toEqual([2, 3]);
    expect(slide([turn(1, 1, 5000)], 1)).toHaveLength(1);
  });
});

const script = readFileSync(new URL("../../packages/core/dist/webdive.js", import.meta.url), "utf8");
let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(() => browser?.close());
const PAGE = `<h1>New user</h1><label>First name <input id="a"></label><label>Notes <input id="n"></label><label>Password <input type="password"></label><button type="button">Help me</button>
  <div role="tablist"><button role="tab" aria-selected="false">General</button><button role="tab" aria-selected="true">Contact</button></div><ol><li aria-current="step">Details</li></ol>`;
async function open(extra = "") {
  const page = await (await browser.newContext()).newPage();
  await page.route("http://site.test/**", (route) => route.fulfill(route.request().url().endsWith(".js") ? { contentType: "text/javascript", body: script } : { contentType: "text/html", body: `<!doctype html><html lang="en"><body>${PAGE}${extra}<script src="/webdive.js"></script></body></html>` }));
  await page.goto("http://site.test/one");
  const ready = () => page.waitForFunction(() => "webdive" in window);
  await ready();
  /** Says something, and gives what the server was told. */
  const say = (text: string, steps: object[] = []) => page.evaluate(async ([t, given]) => {
    const w = (window as any).webdive;
    let got: any;
    w.assistFirst = true;
    w.assist = async (request: any) => { got = request; return { steps: given }; };
    await w.run(t).later;
    await new Promise((go) => setTimeout(go, 10));
    return got;
  }, [text, steps] as const);
  return { page, ready, say };
}

describe.concurrent("what the server is told", () => {
  it("has the latest commands with what was done, also after a page load", async () => {
    const { page, ready, say } = await open();
    await say("scroll down");
    await say("put Ann as first name", [{ do: "fill", field: "First name", value: "Ann" }]);
    await page.goto("http://site.test/two");
    await ready();
    const { before } = await say("do the same for notes");
    expect(before).toMatchObject([{ said: "scroll down", page: "/one" }, { said: "put Ann as first name", did: "fill First name = Ann", page: "/one" }]);
    expect(before[1].secondsAgo).toBeLessThan(20);
  });

  it("says when something did not work, and leaves out talk that was not for us", async () => {
    const { say } = await open();
    await say("good morning everyone how are you");
    await say("open the moon page");
    const { before } = await say("change it to something");
    expect(before).toMatchObject([{ said: "open the moon page", did: expect.stringContaining("did not work") }]);
  });

  it("never holds a password or what was typed by hand", async () => {
    const { page, say } = await open();
    await say("password");
    await say("hunter two");
    await page.locator("#n").fill("typed by hand and and more");
    await say("remove the double and from notes", [{ do: "replace", field: "Notes", from: "and and", to: "and" }]);
    expect(await page.locator("#n").inputValue()).toBe("typed by hand and more");
    const told = JSON.stringify(await say("change it again please")) + (await page.evaluate(() => JSON.stringify(sessionStorage)));
    expect(told).toContain("in Notes");
    expect(told).not.toMatch(/hunter|typed by hand/);
  });

  it("can empty a dropdown", async () => {
    const { page, say } = await open(`<label>Role <select id="r" onchange="document.title='changed'"><option value="">Select</option><option selected>Admin</option></select></label>`);
    await say("change the role, remove it", [{ do: "clear", field: "Role" }]);
    expect([await page.locator("#r").inputValue(), await page.title()]).toEqual(["", "changed"]);
  });

  it("can be forgotten", async () => {
    const { page, say } = await open();
    await say("scroll down");
    await page.evaluate(() => (window as any).webdive.memory.clear());
    expect((await say("change it to something")).before).toEqual([]);
    expect(await page.evaluate(() => sessionStorage.getItem("webdive:memory") ?? "")).not.toContain("scroll");
  });

  it("knows the open tab, the step and the pop-up in front", async () => {
    const plain = await (await open()).say("change it to something");
    expect(plain.page).toMatchObject({ title: "New user", tab: "Contact", step: "Details" });
    const popup = await (await open(`<div role="dialog" aria-modal="true" aria-label="Add contact" style="position:fixed;inset:20px;background:#fff"><label>City <input></label></div>`)).say("change it to something");
    expect(popup.page.dialog).toBe("Add contact");
    expect(popup.fields.map((f: { name: string }) => f.name)).toEqual(["City"]);
  });
});
