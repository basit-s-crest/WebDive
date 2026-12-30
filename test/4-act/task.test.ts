// One sentence that takes several pages: act, look again, ask what is next.
import { readFileSync } from "node:fs";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launch } from "../support/browser.ts";

const script = readFileSync(new URL("../../packages/core/dist/webdive.js", import.meta.url), "utf8");
let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(() => browser?.close());

/** A small app that changes page by itself, a moment later, like most apps do. */
const APP = `<main id="app"></main><script>
const pages = {
  "/": '<h1>Home</h1><button type="button">Help</button>',
  "/users": '<h1>Users</h1><button type="button" onclick="go(\\'/users/new\\')">New user</button>',
  "/users/new": '<h1>New user</h1><label>First name <input id="a" aria-describedby="why"></label><p id="why"></p><button type="button" onclick="save()">Save</button>' };
function go(path) { history.pushState({}, "", path); app.innerHTML = '<div aria-busy="true">Loading</div>'; setTimeout(() => { app.innerHTML = pages[path]; }, 350); }
function save() { if (a.value.length > 3) document.title = "saved " + a.value; else { a.setAttribute("aria-invalid", "true"); why.textContent = "Must be longer"; } }
app.innerHTML = pages[location.pathname]; addEventListener("webdive:navigate", (e) => { e.preventDefault(); go(e.detail.path); });
</script>`;
const SMALL = { version: 1, routes: [{ path: "/users", title: "Users", description: "People who can sign in", synonyms: [], params: [] }], actions: [] };

async function open(answers: object[], path = "/", wait = 5, map: object = SMALL) {
  const page = await (await browser.newContext()).newPage();
  await page.route("http://site.test/**", (route) => { const url = route.request().url(); return route.fulfill(url.endsWith(".js") ? { contentType: "text/javascript", body: script } : url.endsWith("/map") ? { json: map } : { contentType: "text/html", body: `<!doctype html><html lang="en"><body>${APP}<script src="/webdive.js" data-manifest="/map"></script></body></html>` }); });
  await page.goto(`http://site.test${path}`);
  await page.waitForFunction(() => "webdive" in window);
  await page.evaluate(([given, ms]) => {
    const w = window as any;
    w.asked = [];
    w.webdive.assistFirst = true;
    w.webdive.assist = async (request: any) => { w.asked.push(request); await new Promise((go) => setTimeout(go, ms as number)); const answer = (given as any[])[Math.min(w.asked.length, (given as any[]).length) - 1]; if (answer.down) throw new Error("down"); return answer; };
  }, [answers, wait] as const);
  const say = (text: string) => page.evaluate(async (t) => { const w = window as any; await w.webdive.run(t).later; await new Promise((go) => setTimeout(go, 20)); return { ...w.webdive.log.at(-1).did, memory: w.webdive.memory.turns.at(-1)?.did }; }, text);
  return { page, say, asked: () => page.evaluate(() => (window as any).asked) };
}
const users = { steps: [{ do: "open", path: "/users", label: "Users" }], more: true };
const add = { steps: [{ do: "click", name: "New user" }], more: true };
const fill = (value: string) => ({ steps: [{ do: "fill", field: "First name", value }, { do: "click", name: "Save" }] });

describe.concurrent("a task over several pages", () => {
  it("tells the server what pages are for, and asks when a question is about one", async () => {
    const { say, asked } = await open([{ steps: [{ do: "open", name: "Users" }] }]);
    await say("the people outside are loud");
    expect(await asked()).toHaveLength(0);
    await say("where are the people that can sign in");
    expect((await asked())[0]).toMatchObject({ pages: ["Users"], pagesAbout: { Users: "People who can sign in" } });
  });

  it("sends the pages that fit, what the open page has, and only the names of the rest", async () => {
    const route = (path: string, title: string, description: string, features: string[] = []) => ({ path, title, description, features, synonyms: [], params: [] });
    const { say, asked } = await open([{ steps: [], say: "Which one?" }], "/users", 5, { version: 1, actions: [], routes: [
      route("/users", "Users", "People who can sign in", ["Merge accounts"]), route("/a", "Deal labels", "Labels for deals", ["Create label"]), route("/b", "Person labels", "Labels for people", ["Create label"]),
      ...Array.from({ length: 12 }, (_, i) => route(`/x${i}`, `Other ${i}`, "Not about this")) ] });
    expect(await say("please create a label")).toMatchObject({ message: "Which one?" });
    const [request] = await asked();
    expect(request).toMatchObject({ page: { about: "People who can sign in. Has: Merge accounts" }, alike: ["Deal labels", "Person labels"], pagesAbout: { "Deal labels": "Labels for deals. Has: Create label", "Person labels": "Labels for people. Has: Create label" } });
    expect(request.pages).toHaveLength(15);
    expect(Object.keys(request.pagesAbout)).toHaveLength(2);
  });

  it("does each part on the page it belongs to", async () => {
    const { page, say, asked } = await open([users, add, fill("Annabel")]);
    const result = await say("please make and save a new user called Annabel");
    expect(result).toMatchObject({ status: "done", memory: "open Users, click New user, fill First name = Annabel, click Save" });
    expect(await page.title()).toBe("saved Annabel");
    const requests = await asked();
    expect(requests.map((r: any) => [r.page.path, r.page.title, r.task?.done.length ?? 0])).toEqual([["/", "Home", 0], ["/users", "Users", 1], ["/users/new", "New user", 2]]);
    expect(requests[2].fields.map((f: any) => f.name)).toEqual(["First name"]);
  });

  it("asks before the last button when the visitor did not say so", async () => {
    const { page, say } = await open([users, add, fill("Annabel")]);
    expect(await say("please make a user called Annabel")).toMatchObject({ status: "confirm", message: "Save?" });
    expect(await page.title()).toBe("");
    await say("yes");
    expect(await page.title()).toBe("saved Annabel");
  });

  it("tells what the page did not accept, and the server can see it next time", async () => {
    const { say, asked } = await open([fill("Al")], "/users/new");
    expect(await say("please save Al as the first name")).toMatchObject({ status: "none", message: "First name: Must be longer", memory: expect.stringContaining("the page says") });
    await say("please try it again");
    expect((await asked()).at(-1).page.problems).toEqual(["First name: Must be longer"]);
  });

  it("also tells when a button that was pressed at once is refused, each time", async () => {
    const { page, say, asked } = await open([{ steps: [] }], "/users/new");
    for (const _ of [1, 2]) {
      expect(await say("save")).toMatchObject({ status: "done" });
      await page.waitForFunction(() => (window as any).webdive.log.at(-1).did.message === "First name: Must be longer");
    }
    expect(await asked()).toHaveLength(0);
  });

  it("stops when it goes round in circles or gets too long", async () => {
    const same = await open([{ steps: [{ do: "click", name: "Help" }], more: true }]);
    expect(await same.say("please use this for me")).toMatchObject({ status: "none", message: expect.stringContaining("did not get further") });
    expect(await same.asked()).toHaveLength(2);
    const long = await open([users, add].flatMap((x) => [x, { steps: [{ do: "open", path: "/", label: "Home" }], more: true }]).concat([users, { steps: [{ do: "open", path: "/", label: "Home" }], more: true }, users]));
    expect(await long.say("please use this for me")).toMatchObject({ status: "none" });
    expect((await long.asked()).length).toBeLessThanOrEqual(6);
  });

  it("stops at once when told to", async () => {
    const { page, say } = await open([users, add, fill("Annabel")], "/", 900);
    const running = say("please make and save a new user called Annabel");
    await page.waitForFunction(() => (window as any).asked.length === 2);
    await page.evaluate(() => { (window as any).webdive.run("stop"); });
    await running;
    await page.waitForTimeout(1500);
    expect([await page.title(), new URL(page.url()).pathname]).toEqual(["", "/users"]);
  });

  it("says how far it got when the server fails half way", async () => {
    const { say } = await open([users, { down: true }]);
    expect(await say("please make a user")).toMatchObject({ status: "none", message: expect.stringContaining("part of the way") });
  });
});
