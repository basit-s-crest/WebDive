// Finds and changes form fields the way a person would, so the site's own code notices.
import { isVisible } from "./dom.js";
import { similarity, words } from "./match.js";

export type Editable = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLElement;

export interface Field {
  element: Editable;
  label: string;
  names: string[];
  /** Voice must not fill this in. */
  blocked: boolean;
}

const clean = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
const NOT_TYPED = ["hidden", "submit", "button", "reset", "image", "checkbox", "radio", "file"];
const FIELDS = `input:not(${NOT_TYPED.map((t) => `[type=${t}]`).join(", ")}), textarea, select, [contenteditable=""], [contenteditable=true], [contenteditable=plaintext-only], [role=textbox]`;
const SECRET = /pass ?(word|code|phrase)|\bpwd\b|\botp\b|one.?time|verification code|\bcvv\b|\bcvc\b|\bcsc\b|security code|(credit|debit|payment)? ?card ?(number|no\b|num)|card ?expir|\biban\b|(bank|account) (account )?number|routing number|sort code|\bifsc\b|\bssn\b|social security|aadhaa?r|\bpan (number|card)|passport n/i;
/** A PIN is secret, but in India a "PIN code" is part of an address. */
const PIN = /\bpin\b/i;
const POSTAL = /\bpin ?code\b|\bpostal|\bpostcode|\bzip\b/i;
export const OFF = "[data-voice-off]";

/** "firstName" and "first_name" are both "first name". */
const spaced = (text: string) => clean(text.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_[\].]+/g, " "));

/** A label's own words, without those of a field inside it. */
export function labelText(label: Element): string {
  const copy = label.cloneNode(true) as Element;
  for (const inner of copy.querySelectorAll("select, textarea, input, button, [contenteditable]")) inner.remove();
  return clean(copy.textContent).replace(/\s*[*:]+$/, "");
}

function toField(element: Editable): Field {
  const byId = (ids: string | null) => clean(ids?.split(/\s+/).map((id) => document.getElementById(id)?.textContent).join(" "));
  const labels = "labels" in element ? [...((element as HTMLInputElement).labels ?? [])].map(labelText).filter(Boolean) : [];
  const given = [clean(element.dataset["voice"]), byId(element.getAttribute("aria-labelledby")), clean(element.getAttribute("aria-label")), ...labels,
    clean(element.getAttribute("placeholder")), clean(element.title), spaced(element.getAttribute("name") ?? ""), spaced(element.id)].filter(Boolean);
  const group = clean(element.closest("fieldset, [role=group]")?.querySelector("legend")?.textContent);
  const synonyms = (element.dataset["voiceSynonyms"] ?? "").split(",").map(clean).filter(Boolean);
  const names = [...new Set([...given, ...synonyms])];
  const autocomplete = element.getAttribute("autocomplete") ?? "";
  return {
    element, label: given[0] ?? "this field",
    names: [...names, ...(group ? names.map((name) => `${group} ${name}`) : [])],
    blocked: (element as HTMLInputElement).type === "password" || /\bcc-|one-time-code|password/.test(autocomplete) || given.some((name) => SECRET.test(name)) ||
      (given.some((name) => PIN.test(name)) && !given.some((name) => POSTAL.test(name))) || element.closest(OFF) !== null,
  };
}

export const isField = (target: EventTarget | null): target is Editable => target instanceof HTMLElement && target.matches(FIELDS);
export const fieldOf = (element: Editable): Field => toField(element);

export function pageFields(own: Element | undefined): Field[] {
  return [...document.querySelectorAll<Editable>(FIELDS)]
    .filter((e) => !own?.contains(e) && isVisible(e) && !e.matches(":disabled, [aria-disabled=true]") && !(e as HTMLInputElement).readOnly)
    .map(toField);
}

/** Items whose name fits, best first. Several come back only when they fit equally well. */
export function named<T extends { names: string[] }>(items: T[], spoken: string, least = 0.75): { items: T[]; score: number } {
  const said = words(spoken);
  const scored = items.map((item) => ({
    item,
    score: Math.max(0, ...item.names.map((name) => {
      const parts = words(name);
      // "Agree" is enough for "I agree to the terms and conditions".
      const inside = said.join("").length > 2 && said.every((word) => parts.includes(word));
      return Math.max(similarity(said, parts), inside ? 0.8 : 0);
    })),
  })).filter((s) => s.score >= least).sort((a, b) => b.score - a.score);
  const best = scored[0]?.score ?? 0;
  return { items: scored.filter((s) => best - s.score < 0.02).map((s) => s.item), score: best };
}

export const isMultiline = (e: Editable) => !(e instanceof HTMLInputElement) && !(e instanceof HTMLSelectElement);
export const typeOf = (e: Editable) => (e instanceof HTMLInputElement ? e.type : "textarea");
export const read = (e: Editable) => ("value" in e ? String(e.value) : e.innerText);

/** Returns false when the field did not accept the value. */
export function write(element: Editable, value: string): boolean {
  element.focus();
  if (!("value" in element)) {
    // Rich text editors keep their own copy, so change them the way typing does.
    getSelection()?.selectAllChildren(element);
    if (value) document.execCommand("insertText", false, value);
    else document.execCommand("delete");
    return clean(element.innerText) === clean(value);
  }
  const field = element as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  const limit = "maxLength" in field && field.maxLength >= 0 ? field.maxLength : Infinity;
  const wanted = value.slice(0, limit);
  const prototype = field instanceof HTMLInputElement ? HTMLInputElement : field instanceof HTMLSelectElement ? HTMLSelectElement : HTMLTextAreaElement;
  // React and others replace `value` on the element, so use the original setter to make them notice.
  Object.getOwnPropertyDescriptor(prototype.prototype, "value")!.set!.call(field, wanted);
  field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: wanted }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
  return field.value === wanted || (wanted !== "" && field.value !== "");
}

export interface Option { names: string[]; label: string; option: HTMLOptionElement; select: HTMLSelectElement }

export const optionsOf = (select: HTMLSelectElement): Option[] =>
  [...select.options].filter((o) => !o.disabled && o.value !== "" && clean(o.label)).map((option) => ({ names: [clean(option.label)], label: clean(option.label), option, select }));

export interface Toggle { names: string[]; label: string; element: HTMLElement }

export const isOn = (e: HTMLElement) => (e instanceof HTMLInputElement ? e.checked : e.getAttribute("aria-checked") === "true" || e.getAttribute("aria-pressed") === "true");
export const TOGGLES = "input[type=checkbox], [role=checkbox], [role=switch]";
