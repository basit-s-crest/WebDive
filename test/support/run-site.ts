// npm run site <name>: start a test website, and save what happens while you use it.
import { join } from "node:path";
import { startCollector } from "./collector.ts";
import { save } from "./checkpoints.ts";
import { createServer } from "node:http";
import { nodeHandler, type Provider } from "@webdive/server";
import { CHECKPOINTS, isInstalled, loadSites, prepareSite, serveCopy } from "./sites.ts";

const sites = loadSites().filter((s) => s.run);
const site = sites.find((s) => s.name === process.argv[2]);
if (!site) {
  console.log(`Usage: npm run site <name>\n\n${sites.map((s) => `  ${s.name.padEnd(20)} ${s.about}`).join("\n")}`);
  process.exit(process.argv[2] ? 1 : 0);
}
if (!isInstalled(site)) {
  console.log(`Install it first: npm install --prefix artifacts/${site.name}`);
  process.exit(1);
}
const folder = join(CHECKPOINTS, "live");
await startCollector(folder, undefined, (e) => {
  if (e.loaded) console.log(`\nloaded      ${e.page}, ${e.loaded.pages} pages in the site map${e.loaded.speech ? "" : ", no speech recognition"}`);
  else if (e.problem) console.log(`listen      PROBLEM: ${e.problem}`);
  else {
    console.log(`listen      ${e.heard.length ? e.heard.map((h: string) => `"${h}"`).join(" or ") : "(button)"}`);
    console.log(`understand  ${e.understood.type}${e.understood.target ? `: ${e.understood.target}` : ""}${e.understood.considered?.length ? `   scores: ${e.understood.considered.slice(0, 3).map((c: any) => `${c.label} ${c.score}`).join(", ")}` : ""}`);
    console.log(`act         ${e.did.status}: ${e.did.message}`);
  }
}).catch(() => { console.log("Another website is already running with npm run site. Stop it first."); process.exit(1); });
// With WEBDIVE_STT set, listen through that service. Only the plain websites, whose pages can be changed on the way.
const { WEBDIVE_STT: provider, WEBDIVE_STT_KEY: key, WEBDIVE_STT_MODEL: model, WEBDIVE_STT_URL: service } = process.env;
if (provider) {
  if (site.run!.command) {
    console.log("WEBDIVE_STT works with: html-shop, tasks-spa");
    process.exit(1);
  }
  const port = site.run!.port;
  createServer(nodeHandler({ provider: provider as Provider, key, model, url: service, origins: [`http://localhost:${port}`] })).listen(4198, "localhost");
  const copy = await serveCopy(site.name, `http://localhost:4199/${site.name}`, "http://localhost:4198/voice", port);
  console.log(`listening   with ${provider}\n\nOpen ${copy.url} and click the logo at the top. Press Ctrl+C to stop.\nSaving to test/checkpoints/live/${site.name}.jsonl`);
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => { copy.stop(); process.exit(0); });
  await new Promise(() => {});
}
const { url, manifest, warnings, stop } = await prepareSite(site, (name, data) => save(join(folder, `${site.name}-context`, `${name}.json`), data));
for (const warning of warnings) console.log(`Warning: ${warning}`);
console.log(`context     ${manifest.routes.length} pages, ${manifest.actions.length} actions\n\nOpen ${url} and click the logo at the top. Press Ctrl+C to stop.\nSaving to test/checkpoints/live/${site.name}.jsonl`);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => { stop(); process.exit(0); });
