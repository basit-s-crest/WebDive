// Controls that sites draw themselves, instead of using the browser's own.
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launch } from "../support/browser.ts";

const script = readFileSync(new URL("../../packages/core/dist/webdive.js", import.meta.url), "utf8");
let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(() => browser?.close());

async function open(html: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.route("http://site.test/**", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><html lang="en"><body>${html}</body></html>` }));
  await page.goto("http://site.test/");
  await page.addScriptTag({ content: script });
  await page.waitForFunction(() => "webdive" in window);
  return page;
}
interface Ran { status: string; message: string; choices?: string[] }
/** Runs a command and waits for how it ended. */
const run = (page: Page, text: string) => page.evaluate(async (said) => {
  const { webdive } = window as never as { webdive: { run(t: string): { later?: Promise<unknown> }; log: { did: Ran }[] } };
  await webdive.run(said).later;
  await new Promise((done) => setTimeout(done, 20));
  return webdive.log.at(-1)!.did;
}, text);
const value = (page: Page, selector: string) => page.locator(selector).inputValue();

/** A dropdown made of plain elements. Its list only exists while it is open, and comes a little late. */
const DROPDOWN = `<label>Status</label><div id="status" role="combobox" tabindex="0" aria-haspopup="listbox" aria-expanded="false">Any</div>
  <script>{ const box = document.querySelector("#status");
    const close = () => document.querySelector("#list")?.remove();
    box.addEventListener("mousedown", () => setTimeout(() => {
      document.body.insertAdjacentHTML("beforeend", '<ul id="list" role="listbox"><li role="option">Active</li><li role="option">Under Contract</li><li role="option">Closed</li></ul>');
      for (const o of document.querySelectorAll("#list li")) o.addEventListener("click", () => { box.textContent = o.textContent; close(); });
    }, 100));
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); }); }</script>`;

describe.concurrent("controls that sites draw themselves", () => {
  it("finds a search box that only says so to people", async () => {
    const page = await open(`<input id="name" placeholder="Name"><input id="q" placeholder="Search by name, email, or phone...">`);
    expect((await run(page, "search for john")).status).toBe("done");
    expect(await value(page, "#q")).toBe("john");
    expect(await value(page, "#name")).toBe("");
  });

  it("does not send the form around a search box that is only a part of it", async () => {
    const page = await open(`<form onsubmit="event.preventDefault(); document.title = 'sent'"><input id="q" placeholder="Search users"><input name="note"></form>`);
    await run(page, "search for john");
    expect(await value(page, "#q")).toBe("john");
    expect(await page.title()).toBe("");
  });

  it("types without a field name when there is only one place to type", async () => {
    const page = await open(`<input id="q" placeholder="City">`);
    await run(page, "type hello");
    expect(await value(page, "#q")).toBe("hello");
  });

  it("skips invisible characters next to a field when naming it", async () => {
    const page = await open(`<div><span>\u200b</span><input id="q" placeholder="Search people"></div>`);
    expect((await run(page, "type john in the search field")).message).toBe("Search people: john");
  });

  it("opens a dropdown and picks from it", async () => {
    const page = await open(DROPDOWN);
    expect(await run(page, "set status to closed")).toMatchObject({ status: "done", message: "Status: Closed" });
    expect(await page.locator("#status").textContent()).toBe("Closed");
    expect(await run(page, "choose under contract in status")).toMatchObject({ status: "done" });
    expect(await page.locator("#status").textContent()).toBe("Under Contract");
  });

  it("offers what a dropdown has when the word is not in it, and leaves it open to choose from", async () => {
    const page = await open(DROPDOWN);
    expect(await run(page, "set status to banana")).toMatchObject({ status: "choices", choices: ["Active", "Under Contract", "Closed"] });
    expect(await page.locator("#status").textContent()).toBe("Any");
    expect(await page.locator("#list").count()).toBe(1);
    await run(page, "the third one");
    await expect.poll(() => page.locator("#status").textContent()).toBe("Closed");
    expect(await page.locator("#list").count()).toBe(0);
  });

  it("fills in a date made of a separate month, day and year", async () => {
    const part = (label: string, max: number, text: string) => `<span><span role="spinbutton" aria-label="${label}" aria-valuemax="${max}" inputmode="numeric" contenteditable="true">${text}</span>/</span>`;
    const page = await open(`<label id="l">Closing date</label><div role="group" aria-labelledby="l">${part("Month", 12, "MM")}${part("Day", 31, "DD")}${part("Year", 9999, "YYYY")}<input id="d" aria-hidden="true" tabindex="-1"></div>`);
    expect((await run(page, "set closing date to 5th of March 2027")).status).toBe("done");
    expect(await value(page, "#d")).toBe("03/05/2027");
    expect((await run(page, "set closing date to banana")).status).toBe("none");
  });

  it("clicks a row or a card that is not a button", async () => {
    const page = await open(`<table><tr style="cursor:pointer" onclick="document.title='opened'"><td>Riverside Plaza</td><td>Atlanta</td></tr></table><p>Oakmont Tower</p>`);
    expect((await run(page, "open oakmont tower")).status).toBe("none"); // Plain text does nothing.
    await run(page, "open riverside plaza");
    expect(await page.title()).toBe("opened");
  });

  it("fills in a form however it is said", async () => {
    // Labels that are only text above the field, as on many admin sites.
    const page = await open(`<form><div><h6>First Name *</h6><input name="firstName"></div><div><h6>Last Name *</h6><input name="lastName"></div><div><h6>Email Address *</h6><input type="email" name="email"></div>
      <div><h6>Contact Number</h6><input name="mobileNo"></div><div><h6>Date of birth</h6><input type="date" name="dob"></div><div><h6>Password</h6><input type="password" name="pw"></div></form>`);
    await run(page, "ok in first name add basit basit");
    expect(await value(page, "[name=firstName]")).toBe("Basit Basit");
    await run(page, "in first name and Basit");
    expect(await value(page, "[name=firstName]")).toBe("Basit");
    await run(page, "contact number 98765 43210");
    expect(await value(page, "[name=mobileNo]")).toBe("9876543210");
    expect((await run(page, "date of birth select 20 August 224")).message).toContain("Say it like");
    await run(page, "date of birth select 20 August 2024");
    expect(await value(page, "[name=dob]")).toBe("2024-08-20");
    await run(page, "first name Asha last name Rao email asha at example dot com");
    expect([await value(page, "[name=firstName]"), await value(page, "[name=lastName]"), await value(page, "[name=email]")]).toEqual(["Asha", "Rao", "asha@example.com"]);
  });

  it("knows labels next to buttons or hidden labels, and answers yes or no", async () => {
    const page = await open(`<div><div><span>Rent ($/SF)</span><div role="group"><button type="button">Mo</button><button type="button">Yr</button></div></div><input id="rent" type="number"></div>
      <div><span>Owner</span><div><label style="display:none">Select owner</label><div><input id="owner"></div></div></div>
      <div><span>Is vacant ?</span><div role="group"><button type="button" onclick="document.title='yes'">Yes</button><button type="button" onclick="document.title='no'">No</button></div></div>
      <div><span>Is new ?</span><div role="group"><button type="button" onclick="document.title='new'">Yes</button><button type="button">No</button></div></div>`);
    await run(page, "rent 25");
    expect(await value(page, "#rent")).toBe("25");
    await run(page, "in owner add Asha");
    expect(await value(page, "#owner")).toBe("Asha");
    await run(page, "set is vacant to yes");
    expect(await page.title()).toBe("yes");
    await run(page, "is vacant no");
    expect(await page.title()).toBe("no");
  });

  it("waits for the value after a field was named", async () => {
    const page = await open(`<label>First name <input id="a"></label><label>Last name <input id="b"></label>`);
    await run(page, "in first name");
    await run(page, "Basit");
    expect(await value(page, "#a")).toBe("Basit");
    expect((await run(page, "hello there")).status).toBe("none");
    expect(await value(page, "#a")).toBe("Basit");
  });

  it("keeps a password out of the page and the log, however it is said", async () => {
    const page = await open(`<label>Name <input></label><label>Password <input id="p" type="password"></label>`);
    for (const said of ["in password add hunter two", "password is hunter two", "name John password hunter two", "password", "hunter two"]) await run(page, said);
    expect(await value(page, "#p")).toBe("");
    expect(await page.evaluate(() => JSON.stringify((window as never as { webdive: { log: unknown[] } }).webdive.log))).not.toContain("hunter");
  });

  it("searches for the name, not the kind of thing", async () => {
    const page = await open(`<h1>Projects</h1><input id="q" placeholder="Search projects...">`);
    for (const said of ["search for project XYZ", "search for the project called XYZ", "in the search bar type XYZ", "find project XYZ"]) {
      await run(page, "clear the search bar");
      await run(page, said);
      expect((await value(page, "#q")).toLowerCase(), said).toBe("xyz");
    }
    await run(page, "search bar");
    await run(page, "Franklin forest");
    expect(await value(page, "#q")).toBe("Franklin forest");
  });

  it("opens the row, not a button in it, when only the row is named", async () => {
    const page = await open(`<table><tr style="cursor:pointer" onclick="document.title='opened'"><td>Riverside Plaza</td><td><button onclick="event.stopPropagation(); document.title='edited'">Edit</button></td></tr></table>`);
    await run(page, "open riverside plaza");
    expect(await page.title()).toBe("opened");
    await run(page, "click edit riverside plaza");
    expect(await page.title()).toBe("edited");
  });

  it("opens a row that does not react to clicks with its own view button", async () => {
    const row = (name: string) => `<tr><td>${name}</td><td><button title="View" onclick="document.title='${name}'"><svg></svg></button><button title="Delete" onclick="document.title='deleted'"><svg></svg></button></td></tr>`;
    const page = await open(`<table>${row("John Carter")}${row("Maria Lopez")}</table>`);
    await run(page, "open maria lopez");
    expect(await page.title()).toBe("Maria Lopez");
    expect((await run(page, "click delete maria lopez")).status).toBe("confirm");
    expect(await page.title()).toBe("Maria Lopez");
  });

  it("finds the right row in a long list of similar ones", async () => {
    const page = await open(`<table>${Array.from({ length: 200 }, (_, i) => `<tr style="cursor:pointer" onclick="document.title='${i}'"><td>Project ${i} Plaza</td></tr>`).join("")}</table>`);
    await run(page, "open project 150 plaza");
    expect(await page.title()).toBe("150");
  });

  it("never opens a row when asked to delete it", async () => {
    const row = (more: string) => `<table><tr style="cursor:pointer" onclick="document.title='opened'"><td>Riverside Plaza</td><td>${more}</td></tr></table>`;
    const without = await open(row(""));
    await run(without, "click delete riverside plaza");
    expect(await without.title()).toBe("");
    const withButton = await open(row(`<button onclick="event.stopPropagation(); document.title='deleted'"><svg class="lucide lucide-trash-2"><path d="M1 1"/></svg></button>`));
    expect((await run(withButton, "click delete riverside plaza")).status).toBe("confirm");
    expect(await withButton.title()).toBe("");
  });

  it("cancels a pop-up at once, but asks before any other cancel", async () => {
    const inside = await open(`<div role="dialog" aria-modal="true"><button onclick="document.title='closed'">Cancel</button></div>`);
    expect((await run(inside, "click cancel")).status).toBe("done");
    expect(await inside.title()).toBe("closed");
    const outside = await open(`<button>Cancel</button>`);
    expect((await run(outside, "click cancel")).status).toBe("confirm");
  });

  it("knows a Material icon by its shape", async () => {
    const page = await open(`<button onclick="document.title='closed'"><svg><path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg></button>`);
    await run(page, "click close");
    expect(await page.title()).toBe("closed");
  });

  it("clicks a radio button that is hidden behind its label", async () => {
    const page = await open(`<label><input type="radio" name="side" style="opacity:0">Seller</label>`);
    await run(page, "select seller");
    expect(await page.locator("input[type=radio]").isChecked()).toBe(true);
  });

  it("still leaves secrets alone, whatever draws them", async () => {
    const page = await open(`<div><p>Card number</p><input id="c"></div>`);
    expect((await run(page, "set card number to 4242")).message).toContain("by hand");
    expect(await value(page, "#c")).toBe("");
  });

  it("lets the site change page with its own router", async () => {
    const page = await open(`<a href="/pricing">Pricing</a>`);
    await page.evaluate(async () => {
      const manifest = { version: 1, actions: [], routes: [{ id: "about", path: "/about", title: "About us", synonyms: [], params: [], source: "code", locked: [] }] };
      document.querySelector("webdive-voice")!.remove();
      delete (window as never as { webdive?: unknown }).webdive;
      addEventListener("webdive:navigate", (event) => { event.preventDefault(); history.pushState({}, "", (event as CustomEvent<{ path: string }>).detail.path); });
      document.body.dataset["map"] = `data:application/json,${encodeURIComponent(JSON.stringify(manifest))}`;
    });
    await page.evaluate((source) => {
      const tag = document.createElement("script");
      tag.dataset["manifest"] = document.body.dataset["map"]!;
      tag.textContent = source;
      document.body.append(tag);
    }, script);
    await page.waitForFunction(() => "webdive" in window);
    await page.evaluate(() => { document.title = "same page"; });
    await run(page, "open about us");
    expect(new URL(page.url()).pathname).toBe("/about");
    expect(await page.title()).toBe("same page");
  });
});
