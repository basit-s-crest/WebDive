// What a visitor can do on a page, read from the code of the page and of the components it uses:
// the names of its buttons, tabs and menu items. Works on any markup with tags, so on JSX, Vue, Svelte, Blade and plain HTML.

import type { Route } from "@webdive/manifest";

/** Tags whose text or label is something to press. */
const PRESSED = /^(?:button|summary)$|(?:Button|MenuItem|Tab|Fab|SpeedDialAction|ToggleButton|Action|DropdownItem|Link)$/;
/** Tags that name what is inside them. Many icon buttons only have their name here. */
const NAMING = /^(?:.*Tooltip)$/;
/** A label given to a component by another name, such as buttonText="Add Person". */
const LABELS = /^(?:button|action|submit|cta|add|create|primary|secondary)\w*(?:Text|Label|Title)$/;
/** Buttons nearly every page has. They say nothing about what a page is for. */
const COMMON = /^(?:ok|okay|yes|no|save|saving|cancel|close|back|go back|next|previous|prev|continue|done|submit|confirm|apply|clear|clear all|reset|retry|try again|edit|view|view all|delete|remove|add|open|more|more actions|actions|menu|show more|show less|see more|see all|search|filter|filters|select|select all|all|copy|expand|collapse|undo|redo|dismiss|refresh|reload|zoom in|zoom out|play|pause|home|details|view details|options|info|help|yes,? .*|loading.*|clear\b.*|deselect\b.*|apply filters|copied|on|off|none|other|update|create)$/i;
const NAME = /^[\p{L}\d][\p{L}\p{M}\d &'’/+(),.-]{1,48}$/u;

const DEEP = 3;
const MOST = 60;

interface Tag { name: string; attributes: Map<string, string>; end: number; closed: boolean }

/** Reads `<Name a="x" b={y => z}>`. Braces and quotes can hold ">", so a pattern alone cannot do it. */
function readTag(code: string, start: number): Tag | undefined {
  const name = /^<([A-Za-z][\w.-]*)/.exec(code.slice(start, start + 60))?.[1];
  if (!name) return undefined;
  const attributes = new Map<string, string>();
  let at = start + 1 + name.length;
  const limit = Math.min(code.length, at + 6000);
  while (at < limit) {
    const char = code[at]!;
    if (char === ">") return { name, attributes, end: at + 1, closed: code[at - 1] === "/" };
    const key = /^[@:\w-]+/.exec(code.slice(at, at + 60))?.[0];
    if (!key) {
      at = char === "{" ? skip(code, at, limit) : at + 1;
      continue;
    }
    at += key.length;
    if (code[at] !== "=") continue;
    const from = ++at;
    const quote = code[at]!;
    if (quote === "{") at = skip(code, at, limit);
    else if (quote === '"' || quote === "'") at = code.indexOf(quote, at + 1) + 1 || limit;
    else at += /^[^\s>]*/.exec(code.slice(at, at + 200))![0].length;
    attributes.set(key, code.slice(from, at));
  }
  return undefined;
}

/** The place after the bracket that closes the one at `at`. */
function skip(code: string, at: number, limit: number): number {
  let depth = 0;
  for (let i = at; i < limit; i++) {
    const char = code[i]!;
    if (char === "{") depth++;
    else if (char === "}" && --depth === 0) return i + 1;
    else if (char === '"' || char === "'" || char === "`") {
      const end = code.indexOf(char, i + 1);
      // An apostrophe in text is not the start of a string.
      if (end > 0 && end < limit && (char === "`" || !code.slice(i, end).includes("\n"))) i = end;
    }
  }
  return limit;
}

/** The fixed texts in `"Export"`, `{"Export"}` and `{busy ? "Exporting…" : "Export"}`. */
function texts(value: string): string[] {
  const inside = value.trim();
  if (/^["'][^"']*["']$/.test(inside)) return [inside.slice(1, -1)];
  if (!inside.startsWith("{")) return [inside];
  const code = inside.slice(1, -1).trim();
  if (/^(["'`])[^"'`$]*\1$/.test(code)) return [code.slice(1, -1)];
  return /^[^<>]*\?[^]*:[^]*$/.test(code) && !/=>|className|style=/.test(code) ? [...code.matchAll(/[?:]\s*(["'`])([^"'`$]*)\1/g)].map((m) => m[2]!) : [];
}

/** "Export" and "add tile" name something to do. "flex" and "text.primary" are styles, and "Back to projects" is a way out. */
const isName = (name: string) => NAME.test(name) && /\p{L}{2}/u.test(name) && !COMMON.test(name) && !/^back to\b|\p{Ll}\.\p{Ll}|^\d[\d.]*\p{L}*$/iu.test(name) &&
  (/^(?:\p{Lu}|\p{Lo})/u.test(name) || name.includes(" ")) && !/^\p{Ll}+\p{Lu}/u.test(name) && name.split(" ").length <= 6;

/** Names of what can be pressed in one file, in the order of the code. */
export function pressable(code: string): string[] {
  const found = new Map<string, string>();
  const add = (text: string | undefined) => {
    const name = (text ?? "").replace(/&amp;/g, "&").replace(/\s+/g, " ").replace(/^[+\s]+|[\s:…]+$/g, "").trim();
    // "Saving..." is a state, and "Are you sure you want to" a question.
    if (/(?:…|\.\.\.)\s*$/.test(text ?? "") || !isName(name)) return;
    if (!found.has(name.toLowerCase())) found.set(name.toLowerCase(), name);
  };
  for (const { index } of code.matchAll(/<[A-Za-z]/g)) {
    const tag = readTag(code, index);
    if (!tag) continue;
    for (const [key, value] of tag.attributes) if (LABELS.test(key)) texts(value).forEach(add);
    if (NAMING.test(tag.name) && /^[^]{0,400}?<\w*(?:[Bb]utton|Fab|Link)\b/.test(code.slice(tag.end, tag.end + 440))) texts(tag.attributes.get("title") ?? tag.attributes.get("content") ?? "").forEach(add);
    if (!PRESSED.test(tag.name) && tag.attributes.get("role") !== '"button"') continue;
    const named = ["aria-label", "label", "title", "tooltipTitle", "tooltip"].flatMap((key) => texts(tag.attributes.get(key) ?? ""));
    named.forEach(add);
    if (tag.closed) continue;
    const close = code.indexOf(`</${tag.name}`, tag.end);
    if (close < 0 || close - tag.end > 1500) continue;
    const body = code.slice(tag.end, close);
    // Text between tags, and texts chosen by a condition.
    for (const part of body.replace(/\{[^{}]*\}/g, (piece) => { texts(piece).forEach(add); return "\n"; }).replace(/<[^<>]*>/g, "\n").split("\n")) if (!/[{}<>=;()]/.test(part)) add(part);
  }
  // Menus written as data: { label: "Export", icon: …, onClick: … }.
  for (const [piece] of code.matchAll(/\{[^{}]{1,400}/g)) {
    if (/\b(?:onClick|action|handler)\b\s*[:(]/.test(piece)) add(/\b(?:label|title|text)\s*:\s*["'`]([^"'`$]+)["'`]/.exec(piece)?.[1]);
  }
  return [...found.values()];
}

export interface FeatureInput {
  /** The file of each page, by address. */
  pages: { path: string; file: string }[];
  /** Which file uses which. */
  uses: { source: string; target: string }[];
  read(file: string): Promise<string>;
}

/** What each page offers: its own buttons first, then those of its components. */
export async function readFeatures({ pages, uses, read }: FeatureInput): Promise<Map<string, string[]>> {
  const targets = new Map<string, string[]>();
  for (const { source, target } of uses) targets.set(source, [...(targets.get(source) ?? []), target]);
  const pageFiles = new Set(pages.map((p) => p.file));
  const names = new Map<string, Promise<string[]>>();
  const namesIn = (file: string) => {
    if (!names.has(file)) names.set(file, read(file).then(pressable, () => []));
    return names.get(file)!;
  };
  const found = new Map<string, string[]>();
  for (const { path, file } of pages) {
    const seen = new Set([file]);
    const labels = new Map<string, string>();
    for (let depth = 0, level = [file]; depth <= DEEP && level.length; depth++) {
      for (const own of await Promise.all(level.map(namesIn))) for (const name of own) if (!labels.has(name.toLowerCase())) labels.set(name.toLowerCase(), name);
      // Another page is only linked to, and what it offers is not here.
      level = [...new Set(level.flatMap((f) => targets.get(f) ?? []))].filter((f) => !seen.has(f) && !pageFiles.has(f) && /\.(?:[jt]sx|vue|svelte|astro|html?|php|erb|ejs|hbs|twig|jinja|njk|cshtml)$/.test(f));
      for (const f of level) seen.add(f);
    }
    found.set(path, [...labels.values()]);
  }
  return distinct(found);
}

/** Leaves out what says nothing about a page: common buttons, and what a third of the pages has, which belongs to the frame around them. */
export function distinct(found: Map<string, string[]>): Map<string, string[]> {
  const named = new Map([...found].map(([path, list]) => [path, [...new Map(list.filter(isName).map((name) => [name.toLowerCase(), name])).values()]]));
  const counts = new Map<string, number>();
  for (const name of [...named.values()].flat()) counts.set(name.toLowerCase(), (counts.get(name.toLowerCase()) ?? 0) + 1);
  const most = Math.max(4, named.size / 3);
  return new Map([...named].map(([path, list]) => [path, list.filter((name) => counts.get(name.toLowerCase())! <= most).slice(0, MOST)]));
}

/** A button "Users" that opens the page Users is that page's name, not something to do here. */
export function withoutPageNames(routes: Route[]): Route[] {
  const names = new Set(routes.flatMap((r) => [r.title, ...r.synonyms]).map((name) => name.toLowerCase()));
  return routes.map((r) => (r.source === "manual" || r.locked.includes("features") ? r : { ...r, features: r.features.filter((name) => !names.has(name.toLowerCase())) }));
}
