import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeSpeech, launch } from "../support/browser.ts";
import { startCollector } from "../support/collector.ts";
import { close, serveCopy } from "../support/sites.ts";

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

describe.concurrent("listening", () => {
  it("uses a later version of the sentence when the first means nothing", async () => {
    const page = await open("html-shop");
    await mic(page).click();
    await speak(page, "open crisis", "open rising", "open pricing");
    await page.waitForURL("**/pricing");
    await page.context().close();
  });

  it("restarts when recognition ends, and explains a blocked microphone", async () => {
    const page = await open("html-shop");
    await mic(page).click();
    await page.evaluate(() => (window as never as { fake: { current: { onend(): void } } }).fake.current.onend());
    await page.waitForFunction(() => (window as never as { fake: { starts: number } }).fake.starts === 2);
    await page.evaluate(() => (window as never as { fake: { current: { onerror(e: object): void } } }).fake.current.onerror({ error: "not-allowed" }));
    expect(await answer(page).textContent()).toMatch(/Allow the microphone/);
    expect(await mic(page).getAttribute("aria-pressed")).toBe("false");
    await page.reload();
    await page.waitForFunction(() => "webdive" in window);
    expect(await page.evaluate(() => (window as never as { fake: { starts: number } }).fake.starts)).toBe(0);
    await page.context().close();
  });

  it("works by typing when the browser has no speech recognition", async () => {
    const page = await open("html-shop", "/", "none");
    await mic(page).click();
    await page.getByLabel("Type a command").fill("open pricing");
    await page.keyboard.press("Enter");
    await page.waitForURL("**/pricing");
    await page.context().close();
  });

  it("sends checkpoints only when the site asks for it", async () => {
    const folder = await mkdtemp(join(tmpdir(), "webdive-live-"));
    const collector = await startCollector(folder, 0);
    const address = `http://localhost:${(collector.address() as AddressInfo).port}/shop`;
    const context = await browser.newContext();
    const sent: string[] = [];
    context.on("request", (r) => { if (r.method() === "POST") sent.push(r.url()); });
    const visit = async (url: string) => {
      const page = await context.newPage();
      await page.goto(`${url}/pricing`);
      await page.waitForFunction(() => "webdive" in window);
      await page.evaluate(() => (window as never as { webdive: { run(t: string): void } }).webdive.run("click yearly"));
      await page.waitForTimeout(300);
    };
    await visit(sites["html-shop"]!);
    expect(sent).toEqual([]);
    const copy = await serveCopy("html-shop", address);
    await visit(copy.url);
    copy.stop();
    const saved = await vi.waitFor(async () => {
      const text = await readFile(join(folder, "shop.jsonl"), "utf8");
      expect(text.trim().split("\n")).toHaveLength(2);
      return text;
    }, 5_000);
    const lines = saved.trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toMatchObject([{ loaded: { speech: expect.any(Boolean) } }, { page: "/pricing", heard: ["click yearly"], understood: { type: "element", target: "Yearly" }, did: { status: "done" } }]);
    close(collector);
    await context.close();
    await rm(folder, { recursive: true });
  });
});
