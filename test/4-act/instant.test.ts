// With a language model first, what needs no interpretation is still done at once: keys, and text for a field that is clearly named.
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launch } from "../support/browser.ts";

const script = readFileSync(new URL("../../packages/core/dist/webdive.js", import.meta.url), "utf8");
let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(() => browser?.close());

const FORM = `<h1>New user</h1><form onsubmit="window.sent = [...new FormData(this).values()].join('|'); return false">
  <label>First name <input name="first" id="first" value="Al"></label><label>Last name <input name="last" id="last"></label>
  <label>City <input id="city"></label><label>Email <input id="email" type="email"></label><label>Budget <input id="budget" type="number"></label>
  <label>Contact number <input id="phone"></label><label>Start date <input id="start"></label><label>Project <input id="project"></label>
  <label>Password <input id="secret" type="password"></label><label>Notes <textarea id="notes"></textarea></label>
  <label>Priority <select id="priority"><option value="">-</option><option>High</option><option>Low</option></select></label>
  <label>Owner <select id="owner"><option value="">-</option><option>Ann Lee</option><option>Bo Ray</option></select></label>
  <button>Send</button></form><input type="search" id="q" placeholder="Search projects"><button type="button">Clear city</button>`;

/** The model answers each sentence with these steps, after a while. */
async function open(answers: Record<string, unknown> = {}, wait = 150): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.route("http://site.test/**", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><html lang="en"><body>${FORM}</body></html>` }));
  await page.goto("http://site.test/");
  await page.addScriptTag({ content: script });
  await page.waitForFunction(() => "webdive" in window);
  await page.evaluate(([given, ms]) => {
    const w = window as any;
    w.asked = [];
    w.webdive.assistFirst = true;
    w.webdive.assist = async (r: any) => {
      w.asked.push(r.text);
      await new Promise((go) => setTimeout(go, ms as number));
      return { steps: (given as any)[r.text] ?? [] };
    };
  }, [answers, wait] as const);
  return page;
}
/** What is in the field right after the command, and whether the model was asked. */
const at = (page: Page, text: string, id: string) => page.evaluate(([t, i]) => {
  const w = window as any;
  const { later } = w.webdive.run(t);
  return { waits: later !== undefined, value: (document.getElementById(i!) as HTMLInputElement).value };
}, [text, id]);
const asked = async (page: Page) => { await page.waitForTimeout(20); return page.evaluate(() => (window as any).asked as string[]); };
const value = (page: Page, id: string) => page.locator(`#${id}`).inputValue();
const fill = (field: string, to: string) => [{ do: "fill", field, value: to }];

describe.concurrent("at once", () => {
  it.each([
    ["type Pune in city", "city", "Pune"], ["set city to New York", "city", "New York"], ["please write Pune in the city field.", "city", "Pune"], ["in city add Pune", "city", "Pune"],
    ["set email to john at site dot test", "email", "john@site.test"], ["set budget to five hundred", "budget", "500"], ["type 98765 43210 in contact number", "phone", "9876543210"],
    ["contact number 98765 43210", "phone", "9876543210"], ["type hello there in notes", "notes", "hello there"], ["set priority to high", "priority", "High"], ["select low in priority", "priority", "Low"],
    ["clear first name", "first", ""],
  ])("%s", async (text, id, want) => {
    const page = await open();
    expect(await at(page, text, id)).toEqual({ waits: false, value: want });
    expect(await asked(page)).toEqual([]);
  });

  it.each(["enter", "escape", "tab", "down", "backspace", "space"])("press %s", async (key) => {
    const page = await open();
    await page.locator("#first").focus();
    expect((await at(page, `press ${key}`, "first")).waits).toBe(false);
    expect(await asked(page)).toEqual([]);
  });
});

describe.concurrent("still for the model", () => {
  it.each([
    ["type Smith in last name and Pune in city", "city"], ["type Pune and and Mumbai in city", "city"], ["type no sorry Pune in city", "city"], ["type the same in city", "city"],
    ["set city to my city", "city"], ["change Pune to Mumbai in city", "city"], ["type one hundred in city", "city"], ["set city to capital p u n e", "city"], ["type Pune in town", "city"],
    ["set start date to 5 March", "start"], ["set owner to Ann Lee", "owner"], ["type Riverside in search projects", "q"], ["set priority to urgent", "priority"], ["city is missing", "city"],
    ["contact number is wrong", "phone"], ["clear city", "city"], ["clear everything", "city"],
  ])("%s", async (text, id) => {
    const page = await open();
    expect(await at(page, text, id)).toEqual({ waits: true, value: "" });
    expect(await asked(page)).toEqual([text]);
  });

  it("but never a password", async () => {
    const page = await open();
    expect(await at(page, "type hunter in password", "secret")).toEqual({ waits: false, value: "" });
    expect(await asked(page)).toEqual([]);
  });
});

describe.concurrent("names", () => {
  it("are filled in at once, and corrected without moving the visitor", async () => {
    const page = await open({ "type tages in first name": fill("First name", "Tejas") });
    expect(await at(page, "type tages in first name", "first")).toEqual({ waits: false, value: "Tages" });
    await at(page, "city", "city");
    await page.waitForTimeout(250);
    expect(await value(page, "first")).toBe("Tejas");
    expect(await page.evaluate(() => document.activeElement!.id)).toBe("city");
    await at(page, "type Pune in city", "city");
    expect(await value(page, "city")).toBe("Pune");
  });

  it("go back to what was there before with one undo", async () => {
    const page = await open({ "type tages in first name": fill("First name", "Tejas") });
    await at(page, "type tages in first name", "first");
    await page.waitForTimeout(250);
    expect((await at(page, "undo", "first")).value).toBe("Al");
  });

  it("stay as they are when they were changed or undone since, or the answer is about something else", async () => {
    const page = await open({ "type tages in first name": fill("First name", "Tejas"), "type Li in last name": fill("City", "Li") });
    await at(page, "type tages in first name", "first");
    await page.locator("#first").fill("By Hand");
    await at(page, "type Li in last name", "last");
    await page.waitForTimeout(250);
    expect([await value(page, "first"), await value(page, "last"), await value(page, "city")]).toEqual(["By Hand", "Li", ""]);
    await at(page, "type tages in first name", "first");
    await at(page, "undo", "first");
    await page.waitForTimeout(250);
    expect(await value(page, "first")).toBe("By Hand");
  });
});

describe.concurrent("the order of what was said", () => {
  const all = (page: Page, said: string[]) => page.evaluate(async (texts) => {
    const w = window as any;
    await Promise.all(texts.map((t) => w.webdive.run(t).later));
    await new Promise((go) => setTimeout(go, 20));
    return w.sent as string | undefined;
  }, said);

  it.each(["press enter", "submit"])("%s waits for a field that is still being worked out", async (send) => {
    const page = await open({ "the last one is Lee": fill("Last name", "Lee"), "please write the last one as Lee": fill("Last name", "Lee") });
    await page.locator("#first").focus();
    expect(await all(page, ["please write the last one as Lee", send])).toBe("Al|Lee");
  });

  it("press enter waits for the spelling of a name", async () => {
    const page = await open({ "type tages in first name": fill("First name", "Tejas") });
    expect(await all(page, ["type tages in first name", "press enter"])).toBe("Tejas|");
  });

  it("clear typing waits too, and cancel stops it", async () => {
    const page = await open({ "please write that town there": fill("City", "Pune") });
    await all(page, ["please write that town there", "set city to Mumbai"]);
    expect(await value(page, "city")).toBe("Mumbai");
    await all(page, ["please write that town there", "set budget to 5", "cancel"]);
    expect([await value(page, "city"), await value(page, "budget")]).toEqual(["Mumbai", ""]);
  });
});
