import { mkdirSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { MANIFEST_FILE, parseManifest, serializeManifest, type Manifest } from "@webdive/manifest";
import { scan, type ScanOptions } from "@webdive/scanner";

const HELP = `webdive - map a website's pages and actions for voice navigation

Usage
  webdive scan      Create or update the site map
  webdive check     Exit 1 if the site map is out of date
  webdive inspect   Print the site map

What to read (default: --src .)
  --src <folder>       A project's source code. Needs CodeGraph installed.
  --url <address>      The running site. Add it to --src for better names, or use it alone.
  --dir <folder>       A folder of built HTML

Options
  --file <path>        Site map file (default: ${MANIFEST_FILE})
  --exclude <pattern>  Leave pages out, such as "/admin/**". Can be repeated.
  --checkpoints <dir>  Save what each step found, to see why a page is missing or misnamed
  --render             Open pages in Chrome or Edge, for sites that render with JavaScript
  --max-pages <n>      Most pages to read (default: 500)
  --concurrency <n>    Pages to read at once (default: 5)
  --ignore-robots      Read pages robots.txt blocks. Only for sites you own.
`;

/** Runs a command and returns its exit code: 0 success, 1 failure, 2 wrong usage. */
export async function main(argv: string[]): Promise<number> {
  let command: string | undefined;
  let file: string;
  let options: ScanOptions;
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        src: { type: "string" }, checkpoints: { type: "string" }, exclude: { type: "string", multiple: true }, url: { type: "string" }, dir: { type: "string" }, file: { type: "string", default: MANIFEST_FILE },
        render: { type: "boolean" }, "ignore-robots": { type: "boolean" }, help: { type: "boolean", short: "h" },
        "max-pages": { type: "string" }, concurrency: { type: "string" },
      },
    });
    command = positionals[0];
    if (values.help || !command) {
      console.log(HELP);
      return values.help ? 0 : 2;
    }
    if (!["scan", "check", "inspect"].includes(command) || positionals.length > 1) throw new Error(`Unknown command: ${positionals.join(" ")}`);
    if (command !== "inspect" && values.url && values.dir) throw new Error("Give --url or --dir, not both.");
    if (values.url && !/^https?:$/.test(URL.parse(values.url)?.protocol ?? "")) throw new Error("--url must be a full address, such as http://localhost:3000");
    file = resolve(values.file);
    const src = values.src ?? (values.url || values.dir ? undefined : ".");
    options = {
      checkpoint: values.checkpoints ? saveTo(resolve(values.checkpoints)) : undefined, src: src && resolve(src), exclude: values.exclude, url: values.url, dir: values.dir && resolve(values.dir), render: values.render, ignoreRobots: values["ignore-robots"],
      maxPages: count("--max-pages", values["max-pages"]), concurrency: count("--concurrency", values.concurrency),
    };
  } catch (error) {
    console.error(`${(error as Error).message}\n\n${HELP}`);
    return 2;
  }

  try {
    const existing = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    const current = existing === undefined ? undefined : parseManifest(existing);
    if (!current && command !== "scan") throw new Error(`No site map at ${file}. Run "webdive scan" first.`);
    if (command === "inspect") {
      print(current!);
      return 0;
    }

    const result = await scan({ ...options, current });
    for (const warning of result.warnings) console.warn(`Warning: ${warning}`);
    const changes = current ? describeChanges(current, result.manifest) : [];

    if (command === "check") {
      if (changes.length) {
        console.error(`The site map is out of date:\n${changes.join("\n")}\nRun "webdive scan" to update it.`);
        return 1;
      }
      if (!result.complete) {
        console.error("The scan was incomplete, so the site map could not be fully checked.");
        return 1;
      }
      console.log("The site map is up to date.");
      return 0;
    }

    const text = serializeManifest(result.manifest);
    if (text !== existing) await writeFile(file, text);
    console.log(`Site map has ${result.manifest.routes.length} routes, ${result.manifest.actions.length} actions.`);
    if (current) console.log(changes.length ? changes.join("\n") : "No changes.");
    console.log(`Site map: ${file}`);
    return 0;
  } catch (error) {
    console.error(`Error: ${(error as Error).message}`);
    return 1;
  }
}

function saveTo(folder: string) {
  return (name: string, data: unknown) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${name}.json`), JSON.stringify(data, null, 2) + "\n");
  };
}

function count(name: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^[1-9]\d*$/.test(value)) throw new Error(`${name} must be a whole number above 0.`);
  return Number(value);
}

function describeChanges(before: Manifest, after: Manifest): string[] {
  const entries = (m: Manifest) => {
    const sorted = JSON.parse(serializeManifest(m)) as Manifest;
    return new Map([
      ...sorted.routes.map((r) => [`route  ${r.path}`, JSON.stringify(r)] as const),
      ...sorted.actions.map((a) => [`action ${a.id}`, JSON.stringify(a)] as const),
    ]);
  };
  const old = entries(before);
  const now = entries(after);
  return [
    ...[...now.keys()].filter((k) => !old.has(k)).map((k) => `  + ${k}`),
    ...[...old.keys()].filter((k) => !now.has(k)).map((k) => `  - ${k}`),
    ...[...now].filter(([k, v]) => old.has(k) && old.get(k) !== v).map(([k]) => `  ~ ${k}`),
  ];
}

function print(manifest: Manifest) {
  const also = (synonyms: string[]) => (synonyms.length ? `  (also: ${synonyms.join(", ")})` : "");
  console.log(`Routes (${manifest.routes.length})`);
  for (const r of manifest.routes) console.log(`  ${r.path.padEnd(28)} ${r.title}${also(r.synonyms)}`);
  console.log(`\nActions (${manifest.actions.length})`);
  for (const a of manifest.actions) {
    console.log(`  ${a.label.padEnd(28)} ${a.kind}, ${a.routes[0] === "*" ? "every page" : a.routes.join(" ")}${a.destructive ? ", asks first" : ""}${also(a.synonyms)}`);
  }
}
