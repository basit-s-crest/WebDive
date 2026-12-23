// npm run screens: take pictures of the logo in each phase, on real test websites, into docs/ui/.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Page } from "playwright-core";
import { fakeSpeech, launch } from "./browser.ts";
import { loadSites, prepareSite, serveCopy } from "./sites.ts";

const OUT = fileURLToPath(new URL("../../docs/ui/", import.meta.url));
mkdirSync(OUT, { recursive: true });
const browser: Browser = await launch();

async function open(url: string, dark = false): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1000, height: 560 }, deviceScaleFactor: 2, colorScheme: dark ? "dark" : "light" });
  await context.addInitScript(fakeSpeech);
  const page = await context.newPage();
  await page.goto(url);
  await page.waitForFunction(() => "webdive" in window);
  if (dark) await page.addStyleTag({ content: "html { background: #15161a; color: #eee }" });
  return page;
}
const click = (page: Page) => page.getByRole("button", { name: "Voice control" }).click();
const speak = (page: Page, text: string, final = true) => page.evaluate(([t, f]) => {
  (window as any).fake.current.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: t }], { isFinal: f })] });
}, [text, final] as const);
/** The logo and the space around it. */
const close = async (page: Page, height = 130) => (await page.screenshot({ clip: { x: 410, y: 0, width: 180, height } })).toString("base64");

const shop = await serveCopy("html-shop");
const PHASES: [string, string, (page: Page) => Promise<unknown>, number][] = [
  ["Ready", "/account/orders", async () => {}, 300],
  ["Listening", "/account/orders", click, 1_900],
  ["Hearing words", "/account/orders", async (p) => { await click(p); await speak(p, "open", false); }, 650],
  ["Going to a page", "/account/orders", async (p) => { await p.evaluate(() => document.querySelector("main")!.insertAdjacentHTML("beforeend", "<a href='#plans'>See plans</a>")); await click(p); await speak(p, "click see plans"); }, 620],
  ["Filling in", "/contact", async (p) => { await click(p); await p.evaluate(() => document.querySelector("main")!.insertAdjacentHTML("beforeend", "<label>City <input></label>")); await speak(p, "set city to Pune"); }, 550],
  ["Clicking", "/account/orders", async (p) => { await click(p); await speak(p, "scroll down"); }, 480],
  ["Asking first", "/account/orders", async (p) => { await click(p); await speak(p, "cancel order"); }, 500],
];
try {
  const shots = await Promise.all([false, true].map(async (dark) => {
    const row: { image: string }[] = [];
    for (const [, path, act, wait] of PHASES) { // One at a time, so each picture is taken at the right moment.
    const page = await open(shop.url + path, dark);
    await page.evaluate(() => { for (const e of document.querySelectorAll<HTMLElement>("header, main")) { e.style.width = "380px"; } });
    await act(page);
    await page.waitForTimeout(wait);
    const image = await close(page, 200);
    await page.context().close();
    row.push({ image });
    }
    return row;
  }));
  const sheet = await browser.newPage({ viewport: { width: 1330, height: 500 }, deviceScaleFactor: 1.5 });
  await sheet.setContent(`<style>body{margin:0;padding:20px;font:600 15px system-ui;display:grid;grid-template-columns:repeat(${PHASES.length},180px);gap:5px;width:max-content;background:#fff}img{width:180px;display:block}p{text-align:center;margin:0 0 4px}</style>
    ${PHASES.map(([name]) => `<p>${name}</p>`).join("")}${shots.flat().map((s) => `<img src="data:image/png;base64,${s.image}">`).join("")}`);
  await sheet.locator("body").screenshot({ path: join(OUT, "phases.png") });

  const page = await open(`${shop.url}/account/orders`);
  await click(page);
  await page.waitForTimeout(1_900);
  await page.screenshot({ path: join(OUT, "listening.png") });
  await speak(page, "cancel order");
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, "asking.png") });

  const site = loadSites().find((s) => s.name === "react-signup")!;
  const signup = await prepareSite(site, () => {});
  try {
    const form = await open(`${signup.url}/join`);
    await click(form);
    await speak(form, "set full name to Asha Patel");
    await speak(form, "choose India as the country");
    await form.waitForTimeout(1_000);
    await form.screenshot({ path: join(OUT, "filling.png") });
  } finally {
    signup.stop();
  }
} finally {
  await browser.close();
  shop.stop();
}
