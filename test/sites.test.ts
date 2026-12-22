// Takes every website in artifacts/ through all four phases, and saves a checkpoint for each.
import { join } from "node:path";
import type { Browser, Page } from "playwright-core";
import type { LogEntry } from "../packages/core/src/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeSpeech, launch } from "./support/browser.ts";
import { PHASES, save, startRun, summary, type Report } from "./support/checkpoints.ts";
import { isInstalled, loadSites, prepareSite, type Command, type Site } from "./support/sites.ts";

const sites = loadSites();
const reports = new Map<string, Promise<Report>>();
const run = startRun();
let browser: Browser;

beforeAll(async () => {
  browser = await launch();
  for (const site of sites) reports.set(site.name, testSite(site));
});
afterAll(async () => {
  const done = await Promise.all(reports.values());
  save(join(run, "SUMMARY.md"), summary(done));
  await browser?.close();
  console.log(`\n${summary(done)}\nCheckpoints: ${run}`);
});

describe.each(sites)("$name", (site) => {
  for (const phase of site.run ? PHASES : PHASES.slice(0, 1)) {
    it.skipIf(!isInstalled(site))(phase, { timeout: 120_000 }, async () => {
      const report = await reports.get(site.name)!;
      expect(report.phases[phase], report.notes.join("\n")).toEqual([]);
    });
  }
});

async function testSite(site: Site): Promise<Report> {
  const report: Report = { site: site.name, phases: {}, notes: [] };
  if (!isInstalled(site)) {
    report.notes.push(`Skipped. Install it with: npm install --prefix artifacts/${site.name}`);
    return report;
  }
  let stop = () => {};
  try {
    const prepared = await prepareSite(site, (name, data) => save(join(run, site.name, "1-context", `${name}.json`), data));
    stop = prepared.stop;
    report.notes.push(...prepared.warnings);
    const found = prepared.manifest.routes.map((r) => r.path);
    report.phases["1-context"] = [
      ...site.expect.routes.filter((p) => !found.includes(p)).map((p) => `${p} is missing`),
      ...found.filter((p) => !site.expect.routes.includes(p)).map((p) => `${p} should not be listed`),
    ];
    if (prepared.url) await testCommands(site, prepared.url, report);
  } catch (error) {
    (report.phases["1-context"] ??= []).push((error as Error).message);
  } finally {
    stop();
  }
  return report;
}

async function testCommands(site: Site, url: string, report: Report): Promise<void> {
  const problems = { listen: [] as string[], understand: [] as string[], act: [] as string[] };
  Object.assign(report.phases, { "2-listen": problems.listen, "3-understand": problems.understand, "4-act": problems.act });
  const saved = { listen: [] as object[], understand: [] as object[], act: [] as object[] };
  const context = await browser.newContext({ baseURL: url });
  await context.addInitScript(fakeSpeech);

  for (const [index, command] of (site.commands ?? []).entries()) {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const { say } = command;
    try {
      const entry = await speak(page, command);
      saved.listen.push({ say, heard: entry?.heard ?? null });
      if (entry?.heard[0] !== (command.heard ?? say)) {
        problems.listen.push(`"${say}" was not heard`);
        continue; // The later phases never got their input.
      }
      const target = entry.understood.target ?? null;
      saved.understand.push({ ...entry.understood, expected: command.understand, milliseconds: entry.milliseconds });
      if (target !== command.understand) problems.understand.push(`"${say}" was taken as ${target ?? entry.understood.type}, not ${command.understand ?? "unclear"}`);

      const wrong = await outcome(page, command, entry);
      saved.act.push({ say, ...entry.did, expected: command.then, endedAt: new URL(page.url()).pathname, problems: wrong, errors });
      problems.act.push(...wrong.map((text) => `"${say}": ${text}`));
      if (wrong.length) await page.screenshot({ path: join(run, site.name, `4-act-failed-${index + 1}.png`) });
    } catch (error) {
      problems.listen.push(`"${say}": ${(error as Error).message.split("\n")[0]}`);
    } finally {
      await page.close();
    }
  }
  save(join(run, site.name, "2-listen.json"), saved.listen);
  save(join(run, site.name, "3-understand.json"), saved.understand);
  save(join(run, site.name, "4-act.json"), saved.act);
  await context.close();
}

/** Open the page, click the mic and speak. Gives the engine's own log entry. */
async function speak(page: Page, { from, say, before = [] }: Command): Promise<LogEntry | undefined> {
  const entries: LogEntry[] = [];
  await page.exposeFunction("keep", (entry: LogEntry) => void entries.push(entry));
  await page.goto(from, { timeout: 60_000 });
  await page.waitForFunction(() => "webdive" in window);
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {}); // Let the site's own scripts take over the page.
  await page.evaluate(() => {
    const w = window as any;
    w.sameDocument = true;
    w.webdive.on("log", w.keep);
  });
  await page.getByRole("button", { name: "Voice control" }).click();
  const all = [...before, say];
  for (const [index, words] of all.entries()) {
    await page.evaluate((text) => (window as any).speak(text), words).catch(() => {}); // Fails when the page changes at once.
    for (let i = 0; i < 40 && entries.length <= index; i++) await new Promise((done) => setTimeout(done, 50));
  }
  return entries[all.length - 1];
}

async function outcome(page: Page, { then }: Command, entry: LogEntry): Promise<string[]> {
  const wrong: string[] = [];
  const wanted = then.status ?? "done";
  if (entry.did.status !== wanted) wrong.push(`the result was ${entry.did.status}, not ${wanted}`);
  if (then.path) {
    await page.waitForURL((url) => url.pathname === then.path, { timeout: 15_000 }).catch(() => wrong.push(`ended at ${new URL(page.url()).pathname}, not ${then.path}`));
  }
  if (then.text) {
    await page.waitForFunction((text) => document.body.innerText.includes(text), then.text, { timeout: 10_000 }).catch(() => wrong.push(`the page does not show "${then.text}"`));
  }
  if (then.noReload && !(await page.evaluate(() => (window as any).sameDocument === true))) wrong.push("the whole page reloaded");
  return wrong;
}
