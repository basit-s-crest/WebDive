import type { Action, Manifest, Route } from "@webdive/manifest";
import { routePattern, uniqueId } from "./build.js";

const actionKey = (a: Action) => a.selector ?? `${a.kind}:${a.label.toLowerCase()}`;

/**
 * Refresh the current manifest with a new scan. Ids, locked fields and manual entries survive.
 * Entries the scan did not find are removed only when the scan was complete.
 */
export function mergeManifest(current: Manifest | undefined, scanned: Manifest, complete: boolean): Manifest {
  if (!current) return scanned;
  // A route such as /blog/:slug, written by hand or found by an earlier full scan, covers its single pages.
  const covering = current.routes
    .filter((r) => r.params.length && (r.source === "manual" || !complete))
    .map((r) => ({ path: r.path, pattern: routePattern(r) }));
  const known = new Set(current.routes.map((r) => r.path));
  const routes = scanned.routes.filter((r) => known.has(r.path) || !covering.some((c) => c.pattern.test(r.path)));
  return {
    version: scanned.version,
    routes: mergeList<Route>(current.routes, routes, (r) => r.path, complete),
    actions: mergeList<Action>(current.actions, scanned.actions, actionKey, complete),
  };
}

function mergeList<T extends Route | Action>(current: T[], scanned: T[], keyOf: (item: T) => string, complete: boolean): T[] {
  const fresh = new Map<string, T[]>();
  for (const item of scanned) fresh.set(keyOf(item), [...(fresh.get(keyOf(item)) ?? []), item]);

  const kept: T[] = [];
  for (const old of current) {
    const match = fresh.get(keyOf(old))?.shift();
    if (old.source === "manual") kept.push(old);
    else if (match) {
      const locked = Object.fromEntries((old.locked as (keyof T)[]).map((field) => [field, old[field]]));
      kept.push({ ...match, ...locked, id: old.id, locked: old.locked });
    } else if (!complete) kept.push(old);
  }
  const ids = new Set(kept.map((item) => item.id));
  const added = [...fresh.values()].flat().map((item) => ({ ...item, id: uniqueId(item.id, ids) }));
  return [...kept, ...added];
}
