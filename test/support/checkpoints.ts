// Writes what happened in every phase, so a failure can be understood later.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CHECKPOINTS } from "./sites.ts";

const KEEP_RUNS = 10;
const RUN_NAME = /^run-\d{4}-\d{2}-\d{2}T[\d-]+$/;

export function startRun(): string {
  mkdirSync(CHECKPOINTS, { recursive: true });
  const runs = readdirSync(CHECKPOINTS).filter((name) => RUN_NAME.test(name)).sort();
  for (const old of runs.slice(0, Math.max(0, runs.length - KEEP_RUNS + 1))) rmSync(join(CHECKPOINTS, old), { recursive: true });
  const folder = join(CHECKPOINTS, `run-${new Date().toISOString().slice(0, 19).replaceAll(":", "-")}`);
  mkdirSync(folder, { recursive: true });
  return folder;
}

export function save(file: string, data: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data, null, 2) + "\n");
}

export const PHASES = ["1-context", "2-listen", "3-understand", "4-act"] as const;
export type Phase = (typeof PHASES)[number];

export interface Report {
  site: string;
  /** Problems found per phase. A phase that did not run is missing. */
  phases: Partial<Record<Phase, string[]>>;
  notes: string[];
}

export function summary(reports: Report[]): string {
  const cell = (problems: string[] | undefined) => (!problems ? "not run" : problems.length ? `**${problems.length} failed**` : "passed");
  const rows = reports.map((r) => `| ${r.site} | ${PHASES.map((p) => cell(r.phases[p])).join(" | ")} |`);
  const failures = reports.flatMap((r) => PHASES.flatMap((p) => (r.phases[p] ?? []).map((text) => `- **${r.site}**, ${p}: ${text}`)));
  const notes = reports.flatMap((r) => r.notes.map((text) => `- ${r.site}: ${text}`));
  return [
    "# Test run", "", `| Website | ${PHASES.join(" | ")} |`, `|---|${"---|".repeat(PHASES.length)}`, ...rows, "",
    "## Failures", "", ...(failures.length ? failures : ["None."]), "",
    ...(notes.length ? ["## Notes", "", ...notes, ""] : []),
  ].join("\n");
}
