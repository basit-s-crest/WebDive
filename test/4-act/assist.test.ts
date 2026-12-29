// Help from the site's own server, for sentences the rules do not understand.
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mayAsk, readAnswer } from "../../packages/core/src/assist.js";
import { spelled } from "../../packages/core/src/spelling.js";
import { launch } from "../support/browser.ts";

const script = readFileSync(new URL("../../packages/core/dist/webdive.js", import.meta.url), "utf8");
let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(() => browser?.close());

interface Site { webdive: { assist?: unknown; run(t: string): { later?: Promise<unknown> }; log: { understood: { type: string }; did: { status: string; message: string; choices?: string[] } }[] }; asked: { text: string }[]; answer: unknown; wait: number }
const FORM = `<h1>New user</h1><label>First name <input id="a" value="Private Old Name"></label><label>Password <input id="p" type="password"></label>
  <button type="button" onclick="document.title='sent'">Send</button><button type="button" onclick="document.title='deleted'">Delete user</button><button type="button" onclick="document.title='help'">Help</button><table><tr><td><button>Maria Lopez</button></td></tr></table>`;
async function open(html = FORM, path = "/"): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.route("http://site.test/**", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><html lang="en"><body>${html}</body></html>` }));
  await page.goto(`http://site.test${path}`);
  await page.addScriptTag({ content: script });
  await page.waitForFunction(() => "webdive" in window);
  await page.evaluate(() => {
    const w = window as never as Site;
    w.asked = []; w.wait = 10; w.answer = {};
    w.webdive.assist = async (request: { text: string }) => { w.asked.push(request); await new Promise((go) => setTimeout(go, w.wait)); return w.answer; };
  });
  return page;
}
const run = (page: Page, text: string, answer: unknown = {}) => page.evaluate(async ([said, given]) => {
  const w = window as never as Site;
  w.answer = given;
  await w.webdive.run(said as string).later;
  await new Promise((done) => setTimeout(done, 20));
  const { understood, did } = w.webdive.log.at(-1)!;
  return { type: understood.type, ...did, title: document.title };
}, [text, answer] as const);
const asked = (page: Page) => page.evaluate(() => (window as never as Site).asked);

describe.concurrent("help from the site's server", () => {
  it("is only asked when the rules do not understand, and does the steps", async () => {
    const page = await open();
    await run(page, "first name John");
    expect(await asked(page)).toEqual([]);
    const result = await run(page, "use Asha for this one", { steps: [{ do: "fill", field: "First name", value: "Asha" }, { do: "click", name: "Help" }] });
    expect(result).toMatchObject({ type: "assist", status: "done", title: "help" });
    expect(await page.locator("#a").inputValue()).toBe("Asha");
  });

  it("sends names, but nothing that is filled in, no password field and no names from a table", async () => {
    const page = await open();
    await run(page, "please make this one nicer for me");
    const sent = JSON.stringify(await asked(page));
    expect(sent).toContain("First name");
    for (const secret of ["Private Old Name", "Password", "Maria"]) expect(sent).not.toContain(secret);
  });

  it("asks before it sends or deletes, unless the visitor said so", async () => {
    const page = await open();
    expect(await run(page, "make them aware that all is fine", { steps: [{ do: "click", name: "Send" }] })).toMatchObject({ status: "confirm", message: "Send?", title: "" });
    expect(await run(page, "yes")).toMatchObject({ title: "sent" });
    expect(await run(page, "take them out of here for good", { steps: [{ do: "click", name: "Delete user" }] })).toMatchObject({ status: "confirm", title: "sent" });
    await run(page, "no");
    const other = await open();
    expect(await run(other, "could we maybe send that thing now", { steps: [{ do: "click", name: "Send" }] })).toMatchObject({ status: "done", title: "sent" });
  });

  it("never fills in a password, leaves the site or presses what is not there", async () => {
    const page = await open();
    await run(page, "please use the usual one there", { steps: [{ do: "fill", field: "Password", value: "x" }] });
    expect(await page.locator("#p").inputValue()).toBe("");
    for (const path of ["https://evil.test/", "//evil.test", "/\\evil.test", "javascript:alert(1)"]) await run(page, "please open that other thing", { steps: [{ do: "open", path, label: "Evil" }] });
    expect(page.url()).toBe("http://site.test/");
    expect(await run(page, "please press the odd thing", { steps: [{ do: "click", name: "Odd" }] })).toMatchObject({ status: "none" });
  });

  it("takes words out of a field, and never types the instruction", async () => {
    const page = await open();
    const remove = (value: string) => ({ steps: [{ do: "fill", field: "First name", value }] });
    expect(await run(page, "please use it without that other word", remove("remove banana"))).toMatchObject({ status: "none" });
    expect(await page.locator("#a").inputValue()).toBe("Private Old Name");
    await run(page, "please use it without the old one", remove("remove old"));
    expect(await page.locator("#a").inputValue()).toBe("Private Name");
  });

  it("drops an answer that comes after the next command", async () => {
    const page = await open();
    await page.evaluate(() => {
      const w = window as never as Site;
      w.wait = 300; w.answer = { steps: [{ do: "click", name: "Help" }] };
      w.webdive.run("please do use the usual thing"); w.webdive.run("first name John");
    });
    await page.waitForTimeout(600);
    expect((await asked(page)).length).toBe(1);
    expect(await page.title()).toBe("");
  });

  it("gives the usual answer when the server fails", async () => {
    const page = await open();
    await page.evaluate(() => { (window as never as Site).webdive.assist = () => Promise.reject(new Error("down")); });
    expect(await run(page, "please use the usual thing")).toMatchObject({ type: "none", status: "none" });
  });

  it("repairs the spelling of a searched name, and offers pages to choose from", async () => {
    const page = await open(`<h1>Projects</h1><input id="q" placeholder="Search projects...">`, "/projects");
    await run(page, "search for project franking forest", { steps: [{ do: "search", value: "Franklin Forest" }] });
    expect(await page.locator("#q").inputValue()).toBe("Franklin Forest");
    expect(await run(page, "open project thirty take park", { choices: [{ label: "30 Deck Park", path: "/projects/view/1" }] })).toMatchObject({ status: "choices", choices: ["30 Deck Park"] });
    await page.evaluate(() => { (window as never as Site).webdive.run("30 deck park"); });
    await page.waitForURL("**/projects/view/1", { timeout: 5000 });
  });
});

describe.concurrent("a language model first", () => {
  /** `answers` by sentence, after a delay. */
  const first = async (answers: Record<string, unknown>, waits: Record<string, number> = {}) => {
    const page = await open(`<h1>New user</h1><label>First name <input id="a"></label><label>Last name <input id="b"></label><label>Password <input id="p" type="password"></label><button type="button" >Preview</button>`);
    await page.evaluate(([given, slow]) => {
      const w = window as never as Site & { webdive: { assistFirst: boolean } };
      w.webdive.assistFirst = true;
      w.webdive.assist = async (request: { text: string }) => {
        w.asked.push(request);
        await new Promise((go) => setTimeout(go, (slow as Record<string, number>)[request.text] ?? 5));
        const answer = (given as Record<string, unknown>)[request.text];
        if (!answer) throw new Error("busy");
        return answer;
      };
    }, [answers, waits] as const);
    const say = (text: string) => page.evaluate(async (t) => {
      const w = window as never as Site;
      await w.webdive.run(t).later;
      await new Promise((done) => setTimeout(done, 20));
      const { understood, did } = w.webdive.log.at(-1)!;
      return { type: understood.type, text: (understood as { text?: string }).text, ...did };
    }, text);
    return { page, say, value: (id: string) => page.locator(`#${id}`).inputValue() };
  };

  it("never types an instruction, and knows what voice wrote before", async () => {
    const { page, say, value } = await first({ "and and Tejas": { steps: [{ do: "fill", field: "First name", value: "and and Tejas" }] }, "removed and and": { heard: "remove and and", steps: [{ do: "replace", field: "First name", from: "and and", to: "" }] } });
    await say("first name");
    await say("and and Tejas");
    expect(await say("removed and and")).toMatchObject({ type: "assist", text: "remove and and" });
    expect(await value("a")).toBe("Tejas");
    const requests = (await asked(page)) as never as { current: object }[];
    expect(requests.map((r) => r.current)).toEqual([{ field: "First name", waiting: true }, { field: "First name", value: "and and Tejas" }]);
  });

  it("does simple commands at once, and keeps passwords to itself", async () => {
    const { page, say, value } = await first({});
    await say("scroll down");
    expect(await say("preview")).toMatchObject({ type: "element" });
    await say("password");
    await say("hunter two");
    expect(await asked(page)).toEqual([]);
    expect(await value("p")).toBe("");
    expect(JSON.stringify(await page.evaluate(() => (window as never as Site).webdive.log))).not.toContain("hunter");
  });

  it("does not send what was typed by hand", async () => {
    const { page, say } = await first({});
    await page.locator("#a").fill("Typed By Hand");
    await say("first name");
    await say("change it to something else");
    expect((await asked(page)).length).toBe(1);
    expect(JSON.stringify(await asked(page))).not.toContain("Typed By Hand");
  });

  it("uses the rules when the model fails, without asking again or typing the command", async () => {
    const { page, say, value } = await first({});
    await say("first name");
    expect(await say("removed and and Tejas")).toMatchObject({ status: "none" });
    expect(await value("a")).toBe("");
    await say("first name T E J A S");
    expect(await value("a")).toBe("Tejas");
    expect((await asked(page)).length).toBe(2);
  });

  it("does sentences in the order they were said", async () => {
    const fill = (field: string, value: string) => ({ steps: [{ do: "fill", field, value }] });
    const { page, value } = await first({ "first name Ann": fill("First name", "Ann"), "last name Lee": fill("Last name", "Lee"), "change it to Li": fill("Last name", "Li") }, { "first name Ann": 250 });
    await page.evaluate(() => Promise.all(["first name Ann", "last name Lee", "change it to Li"].map((t) => (window as never as Site).webdive.run(t).later)));
    expect([await value("a"), await value("b")]).toEqual(["Ann", "Li"]);
    expect(await page.evaluate(() => (window as never as Site).webdive.log.map((e) => (e.understood as never as { text: string }).text))).toEqual(["first name Ann", "last name Lee", "change it to Li"]);
  });
});

describe("spelled letters", () => {
  it.each([["T E J A S", "Tejas"], ["t e j a s.", "Tejas"], ["T.E.J.A.S.", "Tejas"], ["T for tiger E J A S", "Tejas"], ["t as in tango e j a s", "Tejas"], ["tango echo juliett alfa sierra", "Tejas"], ["A double N E", "Anne"], ["Mike", undefined], ["a b", undefined], ["Tejas", undefined], ["Oscar Romeo", undefined], ["a big house", undefined]])("%s", (said, word) => expect(spelled(said)).toBe(word));
});

describe("what may leave the page", () => {
  it.each([["please open that thing", true], ["projects wala page kholo", true], ["yaar lunch pe chalte hain", false], ["hello", false], ["set my password to hunter two", false], ["my otp is 1 2 3 4", false], ["type 4111 1111 1111 1111 here", false]])("%s: %s", (said, want) => expect(mayAsk(said, ["Projects", "Users"], false)).toBe(want));
  it("keeps only known steps", () => {
    expect(readAnswer({ steps: [{ do: "run", code: "x" }, { do: "open", path: "/a" }, null, { do: "fill", field: "A" }], say: 5 })).toEqual({ steps: [{ do: "open", path: "/a", label: "/a" }], choices: [] });
    expect(readAnswer("nonsense")).toEqual({ steps: [], choices: [] });
  });
});
