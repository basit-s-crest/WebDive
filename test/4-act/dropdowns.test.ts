// Dropdowns that sites draw themselves, in the ways that bigger forms use them.
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launch } from "../support/browser.ts";

const script = readFileSync(new URL("../../packages/core/dist/webdive.js", import.meta.url), "utf8");
let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(() => browser?.close());

/** Like react-select: a see-through input in a drawn box, next to the chosen value or "Select...". `slow` loads its list, `closed` cannot be typed in. */
const drawn = (id: string, options: string[], { slow = 0, closed = false } = {}) => `<div class="box" id="${id}" data-options="${options}" data-slow="${slow}">
  <span aria-live="polite"></span><div style="border:1px solid; display:grid; width:220px"><div class="shown" style="grid-area:1/1">Select...</div>
  <div style="grid-area:1/1"><input role="combobox" aria-expanded="false" ${closed ? 'inputmode="none" style="opacity:0"' : ""}></div></div></div>`;
const BEHAVIOR = `<script>
for (const box of document.querySelectorAll(".box")) {
  const input = box.querySelector("input"), all = box.dataset.options.split(","), slow = +box.dataset.slow, note = box.querySelector("[aria-live]"); let list, timer;
  const close = () => { const old = list; list = undefined; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-controls"); setTimeout(() => old?.remove(), 200); };
  const draw = () => { list ??= document.body.appendChild(document.createElement("div")); list.className = "menu"; list.innerHTML = ""; input.setAttribute("aria-expanded", "true");
    const fits = all.filter((o) => o.toLowerCase().includes(input.value.toLowerCase())); list.id = box.id + "-list"; list.role = "listbox"; input.setAttribute("aria-controls", list.id);
    for (const o of fits) { const e = list.appendChild(document.createElement("div")); e.role = "option"; e.textContent = o; e.onclick = () => { box.dataset.value = o; box.querySelector(".shown").textContent = o; input.value = ""; input.style.opacity = 0; close(); }; } };
  const open = () => { note.textContent = "Select is focused, type to refine the list, press Down to open the menu"; if (!slow) return draw(); clearTimeout(timer); list ??= document.body.appendChild(document.createElement("div")); list.className = "menu"; list.textContent = "Loading..."; timer = setTimeout(draw, slow); };
  input.addEventListener("input", () => input.value ? open() : 0); box.addEventListener("mousedown", () => { if (document.activeElement !== input) { input.focus(); open(); } else if (!list) open(); });
}</script>`;
async function open(html: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.route("http://site.test/**", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><html lang="en"><body>${html}${BEHAVIOR}</body></html>` }));
  await page.goto("http://site.test/");
  await page.addScriptTag({ content: script });
  await page.waitForFunction(() => "webdive" in window);
  return page;
}
const say = (page: Page, text: string) => page.evaluate(async (t) => { const w = (window as any).webdive; await w.run(t).later; await new Promise((go) => setTimeout(go, 20)); return w.log.at(-1).did; }, text);
const value = (page: Page, id: string) => page.evaluate((i) => document.getElementById(i)!.dataset["value"], id);
const fields = (page: Page) => page.evaluate(async () => { const w = (window as any).webdive; let sent: any; w.assistFirst = true; w.assist = async (r: any) => { sent = r; return {}; }; await w.run("please fill in that thing").later; return sent.fields; });

describe.concurrent("dropdowns in bigger forms", () => {
  it("are named by their label, not by what they show, also after a choice", async () => {
    const page = await open(`<div><h6>Zoning</h6>${drawn("z", ["Residential", "Mixed use"])}</div>`);
    expect((await fields(page))[0].name).toBe("Zoning");
    await page.evaluate(() => { (window as any).webdive.assistFirst = false; });
    await say(page, "set zoning to residential");
    expect(await value(page, "z")).toBe("Residential");
    await say(page, "set zoning to mixed use"); // The input is see-through now.
    expect(await value(page, "z")).toBe("Mixed use");
    expect((await fields(page))[0].name).toBe("Zoning");
  });

  it("are found when they cannot be typed in, and behind an explanation", async () => {
    const page = await open(`<div><h6>Access level</h6><small style="display:block">Choose what this person can do with the project</small>${drawn("a", ["Viewer", "Owner only"], { closed: true })}</div>`);
    await say(page, "set access level to owner only");
    expect(await value(page, "a")).toBe("Owner only");
  });

  it("get time while they say that they are loading", async () => {
    const page = await open(`<div><h6>Company</h6>${drawn("c", ["Northwind", "Blue Harbor"], { slow: 2600 })}</div>`);
    expect(await say(page, "set company to northwind")).toMatchObject({ status: "done" });
    expect(await value(page, "c")).toBe("Northwind");
  });

  it("do not take the list of the one before", async () => {
    const page = await open(`<div><h6>Country</h6>${drawn("c", ["India", "Canada"], { closed: true })}</div><div><h6>State</h6>${drawn("s", ["Gujarat", "Ontario"], { closed: true })}</div>`);
    await say(page, "set country to canada");
    await say(page, "set state to ontario");
    expect([await value(page, "c"), await value(page, "s")]).toEqual(["Canada", "Ontario"]);
  });

  it("with the same name are told apart by their section or their row", async () => {
    const part = (title: string, id: string) => `<div><h6>${title}</h6><div><p>Status</p>${drawn(id, ["Active", "Closed"])}</div></div>`;
    const page = await open(`${part("Seller", "s")}${part("Buyer", "b")}<table>${["Lease", "Survey"].map((d) => `<tr><td>${d}</td><td>${drawn(d, ["Contract", "Drawing"])}</td></tr>`).join("")}</table>`);
    expect((await fields(page)).map((f: any) => f.name).slice(0, 2)).toEqual(["Seller Status", "Buyer Status"]);
    await page.evaluate(() => { (window as any).webdive.assistFirst = false; });
    expect(await say(page, "set status to active")).toMatchObject({ status: "choices", choices: ["Seller Status", "Buyer Status"] });
    await say(page, "set buyer status to closed");
    await say(page, "set survey to drawing");
    expect([await value(page, "s"), await value(page, "b"), await value(page, "Survey"), await value(page, "Lease")]).toEqual([undefined, "Closed", "Drawing", undefined]);
  });

  const shown = (page: Page) => page.evaluate(() => [...document.querySelectorAll("[role=option]")].map((o) => o.textContent));
  const TWO = `<div><h6>Zoning</h6>${drawn("z", ["Residential", "Mixed use"])}</div><div><h6>Access level</h6>${drawn("a", ["Viewer", "Owner only"], { closed: true })}</div><label>Note <input id="n"></label>`;

  it("open when they are named, and stay open until something is chosen", async () => {
    for (const said of ["zoning", "open zoning", "click on zoning", "open the zoning dropdown", "show me the options for zoning"]) {
      const page = await open(TWO);
      expect(await say(page, said), said).toMatchObject({ status: "done", message: "Zoning" });
      await page.waitForTimeout(400);
      expect(await shown(page), said).toEqual(["Residential", "Mixed use"]);
      await say(page, "mixed use");
      expect(await value(page, "z"), said).toBe("Mixed use");
      await page.context().close();
    }
  });

  it("stay open when the choice is not in the list", async () => {
    const page = await open(TWO);
    expect(await say(page, "set access level to swimmer")).toMatchObject({ status: "choices", choices: ["Viewer", "Owner only"] });
    expect(await shown(page)).toEqual(["Viewer", "Owner only"]);
    await say(page, "owner only");
    expect(await value(page, "a")).toBe("Owner only");
  });

  it("open for the server too, which is not told what is in an open list of people", async () => {
    const page = await open(`<div><h6>Assignee</h6>${drawn("o", ["Ann Lee", "Bo Ray"])}</div><button>Save</button>`);
    const sent = await page.evaluate(async () => {
      const w = (window as any).webdive, all: any[] = [];
      w.assistFirst = true;
      w.assist = async (r: any) => { all.push(r); return all.length > 1 ? {} : { steps: [{ do: "click", name: "Assignee" }] }; };
      await w.run("please show whom i could pick there").later;
      await new Promise((go) => setTimeout(go, 400));
      await w.run("please take the one we had before").later;
      return all;
    });
    expect(await shown(page)).toEqual(["Ann Lee", "Bo Ray"]);
    expect(sent[1].current).toMatchObject({ field: "Assignee", waiting: true });
    expect(sent[1].buttons).toEqual(["Save"]);
    expect(JSON.stringify(sent)).not.toContain("Ann Lee");
  });

  it("of the browser itself show a short list by the logo", async () => {
    const page = await open(`<label>Country <select id="c"><option value="">Choose</option><option>India</option><option>Canada</option></select></label>`);
    expect(await say(page, "country")).toMatchObject({ status: "choices", choices: ["India", "Canada"] });
    await say(page, "canada");
    expect(await page.locator("#c").inputValue()).toBe("Canada");
  });

  it("tell the server their options without being opened, but never a list of people or a long one", async () => {
    const page = await open(`<div><p>Priority</p>${drawn("p", ["High", "Low"])}</div><div><p>Assignee</p>${drawn("o", ["Ann Lee"])}</div><div><p>Year</p>${drawn("y", ["1"])}</div>`);
    await page.evaluate(() => {
      const give = (id: string, options: unknown) => { (document.querySelector(`#${id} input`) as any).__reactFiber$x = { memoizedProps: {}, return: { memoizedProps: { options } } }; };
      give("p", [{ label: "Group", options: [{ label: "High" }, { label: "Low" }] }]); give("o", [{ label: "Ann Lee" }]); give("y", Array.from({ length: 30 }, (_, i) => `Year ${i}`));
    });
    expect(await fields(page)).toEqual([{ name: "Priority", kind: "choice", options: ["High", "Low"] }, { name: "Assignee", kind: "choice" }, { name: "Year", kind: "choice" }]);
    await page.evaluate(() => { (window as any).webdive.assistFirst = false; });
    await say(page, "select high");
    expect(await value(page, "p")).toBe("High");
  });
});
