// What the visitor sees: the logo's effect for each phase, and the bubble when an answer is needed.
import type { Browser, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeSpeech, launch } from "../support/browser.ts";
import { serveCopy } from "../support/sites.ts";

let browser: Browser;
let shop: { url: string; stop(): void };
beforeAll(async () => {
  shop = await serveCopy("html-shop");
  browser = await launch();
});
afterAll(async () => {
  await browser?.close();
  shop?.stop();
});

async function open(path = "/", options: Parameters<Browser["newContext"]>[0] = {}): Promise<Page> {
  const context = await browser.newContext(options);
  await context.addInitScript(fakeSpeech);
  const page = await context.newPage();
  await page.goto(shop.url + path);
  await page.waitForFunction(() => "webdive" in window);
  return page;
}
const logo = (page: Page) => page.getByRole("button", { name: "Voice control" });
const phase = (page: Page) => logo(page).getAttribute("data-phase");
const until = (page: Page, wanted: string) => page.locator(`webdive-voice .logo[data-phase=${wanted}]`).waitFor();
const bubbles = (page: Page) => page.locator("webdive-voice .bubble:not(.quiet)").count();
/** Speak, and read the effect in the same moment. */
const speak = (page: Page, text: string) => page.evaluate((t) => {
  (window as any).speak(t);
  return document.querySelector("webdive-voice")!.shadowRoot!.querySelector<HTMLElement>(".logo")!.dataset["phase"];
}, text);
const middle = async (page: Page) => {
  const box = (await logo(page).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, top: box.y };
};

describe.concurrent("the logo", () => {
  it("starts at the top in the middle, on any screen", async () => {
    for (const width of [1280, 360]) {
      const page = await open("/", { viewport: { width, height: 700 } });
      const at = await middle(page);
      expect(Math.abs(at.x - width / 2)).toBeLessThan(10); // A scroll bar moves the middle a little.
      expect(at.top).toBe(16);
      await page.context().close();
    }
  });

  it("has an effect for each phase, then goes back to listening", async () => {
    const page = await open("/pricing");
    await page.evaluate(() => { document.querySelector("main")!.innerHTML = `<label>City <input></label><button type="button">Monthly</button><a href="#more">More</a>`; });
    expect(await phase(page)).toBe("idle");
    await logo(page).click();
    expect(await phase(page)).toBe("listen");
    await page.evaluate(() => (window as any).fake.current.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: "set ci" }], { isFinal: false })] }));
    expect(await phase(page)).toBe("hear");
    for (const [say, effect] of [["set city to Pune", "fill"], ["click monthly", "press"], ["click more", "go"], ["purple monkey", "miss"]] as const) {
      expect(await speak(page, say), say).toBe(effect);
      await until(page, "listen");
    }
    await logo(page).click();
    expect(await phase(page)).toBe("idle");
    await page.context().close();
  });

  it("never shows what was said, and opens the bubble only for an answer", async () => {
    const page = await open("/account/orders");
    await logo(page).click();
    expect(await bubbles(page)).toBe(0);
    await speak(page, "scroll down");
    await speak(page, "purple monkey");
    expect(await bubbles(page)).toBe(0);
    expect(await speak(page, "cancel order")).toBe("ask");
    expect(await bubbles(page)).toBe(1);
    await speak(page, "no");
    expect(await bubbles(page)).toBe(0);
    await page.context().close();
  });

  it("keeps working until the next page arrives", async () => {
    const page = await open("/pricing");
    await page.route("**/contact", async (route) => { await new Promise((done) => setTimeout(done, 2_500)); await route.continue(); });
    await logo(page).click();
    // The old page notes its last effect as it goes away.
    await page.evaluate(() => addEventListener("pagehide", () => sessionStorage.setItem("last", document.querySelector("webdive-voice")!.shadowRoot!.querySelector<HTMLElement>(".logo")!.dataset["phase"]!)));
    await speak(page, "open contact us");
    await page.waitForURL("**/contact");
    expect(await page.evaluate(() => sessionStorage.getItem("last"))).toBe("go");
    await until(page, "listen"); // It listens again on the new page.
    await page.context().close();
  });

  it("can be dragged, stays where it was put, and does not start listening", async () => {
    const page = await open("/", { viewport: { width: 1000, height: 700 } });
    const from = await middle(page);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(700, 400, { steps: 4 });
    await page.mouse.move(5000, 690, { steps: 4 }); // Past the edge: it stays on the screen.
    await page.mouse.up();
    expect(await phase(page)).toBe("idle");
    const there = await middle(page);
    expect(there.x).toBeGreaterThan(900);
    expect(there.x).toBeLessThan(1000);
    expect(there.y).toBeLessThan(700);
    await page.goto(`${shop.url}/account/orders`);
    await page.waitForFunction(() => "webdive" in window);
    expect(Math.abs((await middle(page)).y - there.y)).toBeLessThan(2);
    await logo(page).click();
    expect(await phase(page)).toBe("listen");
    await speak(page, "cancel order");
    const bubble = (await page.locator("webdive-voice .bubble").boundingBox())!;
    expect(bubble.x).toBeGreaterThanOrEqual(0);
    expect(bubble.x + bubble.width).toBeLessThanOrEqual(1000);
    expect(bubble.y + bubble.height).toBeLessThan(there.top); // Above the logo when it is low on the screen.
    await page.context().close();
  });

  it("does not move for visitors who ask for less motion", async () => {
    const page = await open("/", { reducedMotion: "reduce" });
    await logo(page).click();
    expect(await page.evaluate(() => document.querySelector("webdive-voice")!.shadowRoot!.getAnimations().filter((a) => a instanceof CSSAnimation).length)).toBe(0);
    await page.context().close();
  });
});
