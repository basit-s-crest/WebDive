import type { Browser, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeSpeech, launch } from "../support/browser.ts";
import { serveCopy } from "../support/sites.ts";

let browser: Browser;
const copies: { stop(): void }[] = [];
const sites: Record<string, string> = {};

beforeAll(async () => {
  for (const site of ["html-shop", "tasks-spa"]) {
    const copy = await serveCopy(site);
    copies.push(copy);
    sites[site] = copy.url;
  }
  browser = await launch();
});
afterAll(async () => {
  await browser?.close();
  for (const copy of copies) copy.stop();
});

async function open(site: string, path = "/", speech: "fake" | "none" = "fake"): Promise<Page> {
  const context = await browser.newContext();
  if (speech === "fake") await context.addInitScript(fakeSpeech);
  else await context.addInitScript(() => { for (const k of ["SpeechRecognition", "webkitSpeechRecognition"]) Object.defineProperty(window, k, { value: undefined }); });
  const page = await context.newPage();
  await page.goto(sites[site] + path);
  await page.waitForFunction(() => "webdive" in window);
  return page;
}
const speak = (page: Page, ...versions: string[]) => page.evaluate((v) => (window as never as { speak: (...v: string[]) => void }).speak(...v), versions);
const mic = (page: Page) => page.getByRole("button", { name: "Voice control" });
const answer = (page: Page) => page.locator("webdive-voice .answer");
const pathname = (page: Page) => new URL(page.url()).pathname;

describe.concurrent("in a real browser", () => {
  it("goes through a multi-page site by voice, and keeps listening on each new page", async () => {
    const page = await open("html-shop");
    await mic(page).click();
    await speak(page, "open the shop");
    await page.waitForURL("**/products");
    await page.waitForFunction(() => (window as never as { fake: { current?: unknown } }).fake.current);
    expect(await mic(page).getAttribute("aria-pressed")).toBe("true");
    await speak(page, "show me product two");
    await page.waitForURL("**/products/2");
    await page.waitForFunction(() => (window as never as { fake: { current?: unknown } }).fake.current);
    await speak(page, "go to my orders"); // Nothing links here: it is only in the site map.
    await page.waitForURL("**/account/orders");
    await page.waitForFunction(() => (window as never as { fake: { current?: unknown } }).fake.current);
    await speak(page, "go back");
    await page.waitForURL("**/products/2");
    await page.context().close();
  });

  it("asks before a risky action, and takes no for an answer", async () => {
    const page = await open("html-shop", "/account/orders");
    await page.evaluate(() => document.querySelector("[data-testid=cancel-order]")!.addEventListener("click", () => (document.title = "CANCELLED")));
    await mic(page).click();
    await speak(page, "cancel order");
    expect(await answer(page).textContent()).toBe("Cancel order?");
    await speak(page, "no");
    expect(await page.title()).not.toBe("CANCELLED");
    await speak(page, "yes"); // The question is gone, so this must do nothing.
    expect(await page.title()).not.toBe("CANCELLED");
    await speak(page, "cancel order");
    await page.getByRole("button", { name: "Yes" }).click();
    expect(await page.title()).toBe("CANCELLED");
    await speak(page, "log out");
    expect(await answer(page).textContent()).toBe("Log out?");
    expect(pathname(page)).toBe("/account/orders");
    await page.context().close();
  });

  it("searches", async () => {
    const page = await open("html-shop", "/pricing");
    await mic(page).click();
    await speak(page, "search for red shoes");
    await page.waitForURL(/\?q=red\+shoes$/);
    await page.context().close();
  });

  it("changes page in a single-page app without a reload", async () => {
    const page = await open("tasks-spa");
    await page.evaluate(() => ((window as never as Record<string, boolean>)["same"] = true));
    await mic(page).click();
    await speak(page, "open my tasks");
    await page.waitForFunction(() => document.querySelector("h1")?.textContent === "My tasks");
    expect([pathname(page), await page.evaluate(() => (window as never as Record<string, boolean>)["same"])]).toEqual(["/tasks", true]);
    await page.context().close();
  });

  it("works under a strict security policy", async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const blocked: string[] = [];
    page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) blocked.push(m.text()); });
    await page.route("**/pricing", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": "default-src 'self'" } });
    });
    await page.goto(`${sites["html-shop"]}/pricing`);
    await page.waitForFunction(() => "webdive" in window);
    expect((await mic(page).boundingBox())!.width).toBe(56);
    await page.evaluate(() => (window as never as { webdive: { run(t: string): void } }).webdive.run("click yearly"));
    expect(blocked).toEqual([]);
    await context.close();
  });

  /** Puts a form on a plain page and gives a way to talk to it. */
  async function withForm(html: string) {
    const page = await open("html-shop", "/pricing");
    await page.evaluate((markup) => { document.querySelector("main")!.innerHTML = markup; }, html);
    const run = (text: string) => page.evaluate((t) => { const { status, message, choices } = (window as any).webdive.run(t); return { status, message, choices: choices?.map((c: { label: string }) => c.label) }; }, text);
    return { page, run, value: (selector: string) => page.locator(selector).inputValue() };
  }

  it("remembers the field in use after the mic takes the focus", async () => {
    const { page, value } = await withForm(`<label>Name <input id="n"></label><label>Notes <textarea id="t"></textarea></label>`);
    await page.locator("#t").click();
    await mic(page).click();
    await speak(page, "type hello there");
    expect(await value("#t")).toBe("hello there");
    await speak(page, "press enter");
    await speak(page, "type second line");
    expect(await value("#t")).toBe("hello there second line");
    await speak(page, "clear it");
    expect(await value("#t")).toBe("");
    await page.context().close();
  });

  it("never fills or reveals secret fields, however they are written", async () => {
    const { page, run } = await withForm(`<input id="a" type="password" aria-label="Password"><input id="b" aria-label="Login" autocomplete="current-password"><input id="c" name="cardNumber">
      <input id="d" placeholder="CVV"><input id="e" aria-label="OTP"><label>Account number <input id="f"></label><div data-voice-off><input id="g" aria-label="Notes"><button id="h">Launch</button></div><input id="i" aria-label="ATM PIN"><label>PIN code <input id="pin"></label>`);
    for (const name of ["password", "login", "card number", "cvv", "otp", "account number", "notes", "atm pin"]) expect(await run(`type 12345 in ${name}`)).toMatchObject({ status: "none", message: expect.stringMatching(/by hand$/) });
    await page.locator("#a").focus();
    expect((await run("type hunter2")).status).toBe("none"); // The field in use is a password.
    await run("press backspace");
    expect((await run("click launch")).status).toBe("none");
    for (const id of "abcdefgi") expect(await page.locator(`#${id}`).inputValue()).toBe("");
    const log = await page.evaluate(() => JSON.stringify((window as any).webdive.log));
    expect(log).not.toMatch(/12345|hunter2/);
    expect((await run("type 411001 in pin code")).status).toBe("done"); // A postal code in India.
    await page.context().close();
  });

  it("asks before sending a risky form, by any route", async () => {
    const { page, run } = await withForm(`<form><label>Reason <input id="r"></label><button>Delete account</button></form>`);
    await page.evaluate(() => document.querySelector("main form")!.addEventListener("submit", (e) => { e.preventDefault(); document.title = "SENT"; }));
    await run("type bye in reason");
    for (const way of ["submit", "press enter", "click delete account"]) {
      expect(await run(way)).toMatchObject({ status: "confirm", message: "Delete account?" });
      await run("no");
    }
    expect(await page.title()).not.toBe("SENT");
    await run("submit");
    await run("yes");
    expect(await page.title()).toBe("SENT");
    await page.context().close();
  });

  it("works with rich text, custom switches, arrow keys and dialogs", async () => {
    const { page, run } = await withForm(`<div id="rich" contenteditable="true" aria-label="Comment"></div><button id="sw" role="switch" aria-checked="false" onclick="this.setAttribute('aria-checked', this.getAttribute('aria-checked') !== 'true')">Dark mode</button>
      <label>Size <select id="s"><option>Small</option><option>Medium</option><option>Large</option></select></label><dialog id="d"><p>Hi</p></dialog>`);
    await run("type Great shoes in comment");
    expect(await page.locator("#rich").innerText()).toBe("Great shoes");
    await run("turn on dark mode");
    await run("turn on dark mode");
    expect(await page.locator("#sw").getAttribute("aria-checked")).toBe("true");
    await run("choose medium for size");
    await run("press down");
    expect(await page.locator("#s").inputValue()).toBe("Large");
    expect(await run("choose purple for size")).toMatchObject({ status: "none", message: 'Size has no "purple"' });
    await page.evaluate(() => (document.querySelector("#d") as HTMLDialogElement).showModal());
    await run("press escape");
    expect(await page.locator("#d").evaluate((d) => (d as HTMLDialogElement).open)).toBe(false);
    await page.context().close();
  });

  it("still opens pages and clicks buttons that sound like form commands", async () => {
    const { page, run } = await withForm(`<label>Name <input></label><button onclick="document.title='CHECKED'">Check order</button><button onclick="document.title='SET'">Set up later</button><button onclick="document.title='ADDED'">Put in basket</button>`);
    for (const [say, title] of [["check order", "CHECKED"], ["set up later", "SET"], ["put in basket", "ADDED"]] as const) {
      expect((await run(say)).status, say).toBe("done");
      expect(await page.title()).toBe(title);
    }
    await page.context().close();
  });

  it("picks a choice by saying its place or its name", async () => {
    const { page, run, value } = await withForm(`<fieldset><legend>Home</legend><label>City <input id="a"></label></fieldset><fieldset><legend>Work</legend><label>City <input id="b"></label></fieldset>`);
    expect((await run("type Pune in city")).status).toBe("choices");
    expect((await run("um what was it")).status).toBe("none"); // Talk in between does not lose the choices.
    expect((await run("the second one")).status).toBe("done");
    expect(await value("#b")).toBe("Pune");
    await run("type Delhi in city");
    await run("home city");
    expect(await value("#a")).toBe("Delhi");
    expect((await run("the second one")).status).not.toBe("done"); // Nothing is on offer now.
    await page.context().close();
  });
});
