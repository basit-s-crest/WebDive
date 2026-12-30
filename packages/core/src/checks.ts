// Checkboxes, switches and other things that are on or off, by the words people see next to them.
import { all, around, isVisible, nameOf, once, openDropdown, reachable, usable } from "./dom.js";
import { OFF } from "./fields.js";
import { named } from "./named.js";

export interface Check {
  element: HTMLElement;
  label: string;
  names: string[];
  /** The box at the top of a list, which stands for everything in it. */
  whole: boolean;
  /** In a row of a table. */
  row: boolean;
  /** Its name comes from the row or the card it is in, which can be a person or a project. */
  borrowed: boolean;
}

const BOXES = "input[type=checkbox], [role=checkbox], [role=switch], [role=menuitemcheckbox]";
const ROW = "tr, [role=row]";
/** Names that say what the box does, not what it is for. */
const NAMELESS = /^(?:(?:un|de)?select|toggle|check|choose)?\s*(?:this\s+)?(?:row|item|record|checkbox)?s?$/i;
const WHOLE = /^(?:(?:un|de)?select |toggle |check |choose )?all\b/i;

export const isOn = (e: HTMLElement) => (e instanceof HTMLInputElement ? e.checked : e.getAttribute("aria-checked") === "true" || e.getAttribute("aria-pressed") === "true" || (e.matches("[role=option]") && e.ariaSelected === "true"));
export const isPartly = (e: HTMLElement) => (e instanceof HTMLInputElement && e.indeterminate) || e.getAttribute("aria-checked") === "mixed" || e.dataset["indeterminate"] === "true";

/** Designs often draw their own box over a see-through real one. */
export const seenBox = (e: HTMLElement): HTMLElement | undefined => {
  if (usable(e)) return e;
  const box = e instanceof HTMLInputElement ? e.parentElement : null;
  return box && e.checkVisibility({ visibilityProperty: true }) && isVisible(box) && box.getBoundingClientRect().width > 0 ? box : undefined;
};

const clean = (text: string) => text.replace(/[\s\u200b\u2060]+/g, " ").trim();
const linesOf = (e: HTMLElement) => e.innerText.split(/[\n\t]+/).map(clean).filter((line) => /\p{L}{2}|\d/u.test(line) && line.length <= 80);

/** The words around a box without a label of its own: its row, or the smallest part of the page that is only about this box. */
function wordsAround(element: HTMLElement): { label: string; names: string[]; whole: boolean } {
  const row = element.closest<HTMLElement>(ROW);
  if (row) {
    const head = row.closest("thead") !== null || (row.querySelector("th, [role=columnheader]") !== null && !row.querySelector("td, [role=cell], [role=gridcell]"));
    const names = head ? [] : [...new Set(linesOf(row))].slice(0, 12);
    return { label: head ? "Select all" : names[0] ?? "", names, whole: head };
  }
  let label = "";
  const names: string[] = [];
  for (let at = element.parentElement, up = 0; at && up < 7; at = at.parentElement, up++) {
    if ([...at.querySelectorAll(`${BOXES}, input:not([type=hidden]), textarea, select, [role=combobox]`)].some((other) => other !== element && !element.contains(other))) break;
    if ((at.textContent ?? "").length > 300) break;
    for (const line of linesOf(at)) if (!names.includes(line)) names.push(line);
    label ||= names[0] ?? "";
  }
  return { label, names: names.slice(0, 8), whole: false };
}

/** Everything on the page that can be ticked. In an open list, that is what the list has. */
export const pageChecks = (own: Element | undefined): Check[] => once("checks", () => {
  const list = openDropdown();
  const options = list ? all<HTMLElement>("[role=listbox][aria-multiselectable=true] [role=option]").filter(isVisible) : [];
  const buttons = all<HTMLElement>("[role=group] button[aria-pressed]").filter((b) => b.closest("[role=group]")!.querySelectorAll("button[aria-pressed]").length > 1);
  const boxes = [...all<HTMLElement>(BOXES), ...buttons]
    .filter((e) => !own?.contains(e) && !e.closest("[role=option]") && !around(e, OFF) && !e.matches(":disabled") && !around(e, "[aria-disabled=true]") && seenBox(e) && reachable(seenBox(e)!));
  const checks = boxes.map((element): Check => {
    const name = nameOf(element);
    const row = element.closest(ROW) !== null;
    if (name && !NAMELESS.test(name)) return { element, label: name, names: [name], whole: WHOLE.test(name), row, borrowed: false };
    return { element, ...wordsAround(element), row, borrowed: true };
  });
  // Cards often have the same small word next to the box, such as "Active". Then their title tells them apart.
  const counts = new Map<string, number>();
  for (const { label } of checks) counts.set(label, (counts.get(label) ?? 0) + 1);
  for (const check of checks) {
    if (!check.whole && counts.get(check.label)! > 1) {
      const around = check.borrowed ? check.names : wordsAround(check.element).names;
      const own = around.find((name) => !counts.has(name) && checks.filter((c) => c.names.includes(name)).length <= 1);
      if (own) Object.assign(check, { label: own, names: [...new Set([...check.names, ...around])], borrowed: true });
    }
  }
  return [...options.map((element): Check => ({ element, label: nameOf(element), names: [nameOf(element)], whole: WHOLE.test(nameOf(element)), row: false, borrowed: true })), ...checks].filter((c) => c.label);
});

const PLACES = ["first|1st", "second|2nd", "third|3rd", "fourth|4th", "fifth|5th", "sixth|6th", "seventh|7th", "eighth|8th", "ninth|9th", "tenth|10th"];
const THING = "rows?|check ?box(?:es)?|box(?:es)?|items?|people|persons?|switch(?:es)?|ones?|records?|names?";
const PLACE = new RegExp(`^(?:the )?(${PLACES.join("|")}|last)(?: (one|two|three|four|five|\\d+))? (${THING})(?: (?:in|of|on|from) (?:the )?(?:table|list|page))?$`, "i");
const ALL = new RegExp(`^(?:all|everything|every one|everyone|all of (?:them|it)|(?:all|every)(?: of)?(?: the)? (?:${THING}|options|choices))(?: (?:in|of|on|from) (?:the )?(?:table|list|page))?$`, "i");
const COUNT = ["one", "two", "three", "four", "five"];

export interface Picked { checks: Check[]; /** Several fit one name equally well. */ unclear?: Check[]; score: number }

/** The boxes that were meant: by name, several names, place, or all of them. */
export function findChecks(said: string, own: Element | undefined, least: number): Picked | undefined {
  const checks = pageChecks(own);
  const isListed = (c: Check) => c.element.matches("[role=option]");
  // With a list open, that is what someone is looking at.
  return pickChecks(said, checks.filter(isListed), least) ?? pickChecks(said, checks.filter((c) => !isListed(c)), least);
}

function pickChecks(said: string, checks: Check[], least: number): Picked | undefined {
  if (!checks.length) return undefined;
  const single = checks.filter((c) => !c.whole);
  // "Everyone" can also be the name of one choice.
  const called = /^every/i.test(said) && all<HTMLElement>("input[type=radio], [role=radio], button, a[href], [role=option]").some((e) => nameOf(e).toLowerCase() === said.toLowerCase());
  if (ALL.test(said) && !called) {
    const heads = checks.filter((c) => c.whole);
    if (heads.length) return heads.length === 1 ? { checks: heads, score: 1 } : { checks: [], unclear: heads, score: 1 };
    // Without a box for all of them: each one, as long as it is clear which are meant.
    return single.length > 1 && single.length <= 20 && new Set(single.map((c) => c.row)).size === 1 ? { checks: single, score: 1 } : undefined;
  }
  const place = PLACE.exec(said);
  if (place) {
    const [, where, many, thing] = place as unknown as [string, string, string | undefined, string];
    const rows = single.filter((c) => c.row);
    const from = rows.length && (/^row|people|person|record|name/i.test(thing) || /table|list/i.test(said) || single.length === rows.length) ? rows : single;
    const count = many ? COUNT.indexOf(many.toLowerCase()) + 1 || Number(many) : 1;
    const at = PLACES.findIndex((words) => new RegExp(`^(?:${words})$`, "i").test(where));
    const found = at < 0 ? from.slice(-count) : from.slice(at, at + count);
    return found.length === count ? { checks: found, score: 1 } : undefined;
  }
  const whole = named(checks, said, least);
  if (whole.items.length) return whole.items.length === 1 ? { checks: whole.items, score: whole.score } : { checks: [], unclear: whole.items, score: whole.score };
  const parts = inParts(said);
  if (parts.length < 2) return undefined;
  const found = parts.map((part) => named(checks, part, Math.max(least, 0.8)));
  if (found.some((f) => f.items.length !== 1)) return undefined;
  return { checks: [...new Set(found.map((f) => f.items[0]!))], score: Math.min(...found.map((f) => f.score)) };
}

/** "Warehouse, hotel and land". */
export const inParts = (said: string): string[] => said.split(/\s*(?:,|\band\b|&|\bplus\b)\s*/i).map((part) => part.trim()).filter(Boolean);
