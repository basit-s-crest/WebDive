import { setTimeout } from "node:timers/promises";
import { chromium, type Browser, type Page, type Request } from "playwright-core";
import { USER_AGENT, type Loader } from "./crawl.js";

/** Requests that never end, or say nothing about the page. */
const IGNORED = new Set(["image", "media", "font", "websocket", "eventsource", "ping"]);
/** A page is ready when it has asked for nothing for this long. */
const QUIET = 250;
/** Pages that poll never go quiet, so stop waiting after a while. */
const LONGEST = 3_000;

/** Resolves when everything the page asked for has arrived and been drawn. Call it before opening the page. */
function watch(page: Page): () => Promise<void> {
  const open = new Set<Request>();
  let changed = Date.now();
  page.on("request", (request) => {
    if (IGNORED.has(request.resourceType())) return;
    open.add(request);
    changed = Date.now();
  });
  const ended = (request: Request) => { if (open.delete(request)) changed = Date.now(); };
  page.on("requestfinished", ended);
  page.on("requestfailed", ended);
  return async () => {
    const end = Date.now() + LONGEST;
    while (Date.now() < end) {
      if (!open.size && Date.now() - changed >= QUIET) {
        // A busy page may still be drawing what arrived. That can ask for more, so look again.
        const before = changed;
        await page.evaluate("new Promise((done) => requestIdleCallback(done, { timeout: 1000 }))").catch(() => {});
        if (changed === before) return;
      }
      await setTimeout(25);
    }
  };
}

/** Loads pages in a browser already on this computer, for sites that render with JavaScript. */
export async function browserLoader(): Promise<Loader> {
  let browser: Browser | undefined;
  for (const channel of ["chrome", "msedge", undefined]) {
    try {
      browser = await chromium.launch({ ...(channel && { channel }), args: ["--blink-settings=imagesEnabled=false"] });
      break;
    } catch {
      // Not installed: try the next one.
    }
  }
  if (!browser) throw new Error("--render needs Chrome or Edge installed.");
  const context = await browser.newContext({ userAgent: USER_AGENT, serviceWorkers: "block" });
  return {
    async load(url) {
      const page = await context.newPage();
      const ready = watch(page);
      try {
        const response = await page.goto(url, { waitUntil: "load", timeout: 15_000 });
        await ready();
        const isHtml = /html/.test(response?.headers()["content-type"] ?? "text/html");
        return { status: response?.status() ?? 200, url: page.url(), ...(isHtml && { html: await page.content() }) };
      } finally {
        await page.close();
      }
    },
    close: () => browser.close(),
  };
}
