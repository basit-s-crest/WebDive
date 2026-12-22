import { chromium, type Browser } from "playwright-core";
import { USER_AGENT, type Loader } from "./crawl.js";

/** Loads pages in a browser already on this computer, for sites that render with JavaScript. */
export async function browserLoader(): Promise<Loader> {
  let browser: Browser | undefined;
  for (const channel of ["chrome", "msedge", undefined]) {
    try {
      browser = await chromium.launch(channel ? { channel } : {});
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
      try {
        const response = await page.goto(url, { waitUntil: "load", timeout: 15_000 });
        // Pages that poll never go idle, so stop waiting after a while.
        await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
        const isHtml = /html/.test(response?.headers()["content-type"] ?? "text/html");
        return { status: response?.status() ?? 200, url: page.url(), ...(isHtml && { html: await page.content() }) };
      } finally {
        await page.close();
      }
    },
    close: () => browser.close(),
  };
}
