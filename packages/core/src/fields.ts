// Finds and changes form fields the way a person would, so the site's own code notices.
import { all, around, belongs, closeList, isOpen, isVisible, nameOf, once, press, reachable, textOf, usable } from "./dom.js";
import { named } from "./named.js";
import { optionsBehind, remember, severalBehind } from "./peek.js";

export type Editable = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLElement;

export interface Field {
  element: Editable;
  label: string;
  names: string[];
  /** Voice must not fill this in. */
  blocked: boolean;
}

/** Without the invisible characters some sites use to hold a place. */
const clean = (text: string | null | undefined) => (text ?? "").replace(/[\s\u200b\u2060]+/g, " ").trim();
const NOT_TYPED = ["hidden", "submit", "button", "reset", "image", "checkbox", "radio", "file"];
const FIELDS = `input:not(${NOT_TYPED.map((t) => `[type=${t}]`).join(", ")}), textarea, select, [contenteditable=""], [contenteditable=true], [contenteditable=plaintext-only], [role=textbox], [role=combobox], [aria-haspopup=listbox], [role=group], [role=radiogroup]`;
/** Dropdowns that sites draw themselves. */
export const isCombo = (e: Element) => !(e instanceof HTMLSelectElement) && e.matches("[role=combobox], [aria-haspopup=listbox]");
/** Date fields made of a separate month, day and year. */
const dateParts = (e: Element) => (e.matches("[role=group]") ? [...e.querySelectorAll<HTMLElement>("[role=spinbutton]")] : []);
export const isDateGroup = (e: Element) => dateParts(e).length === 3 && dateParts(e).some((part) => part.ariaValueMax === "31");
/** A few buttons or radio buttons to choose one from, such as Yes and No. */
export const choicesIn = (e: Element): HTMLElement[] => (e.matches("[role=group], [role=radiogroup]") ? [...e.querySelectorAll<HTMLElement>("button, [role=radio], input[type=radio]")].filter((b) => usable(b) && nameOf(b)) : []);
export const isChoice = (e: Element) => { const { length } = choicesIn(e); return length > 1 && length < 9 && !e.querySelector("input:not([type=radio]), select, textarea"); };
/** Not a field of its own: a part of another one, or a group of something else. */
const isPart = (e: Element) => (e.matches("[role=group], [role=radiogroup]") && !isDateGroup(e) && !isChoice(e)) || (e.matches("[role=spinbutton]") && e.closest("[role=group]") !== null) ||
  (isCombo(e) && !(e instanceof HTMLInputElement) && e.querySelector("input:not([aria-hidden=true])") !== null);
export const SECRET = /pass ?(word|code|phrase)|\bpwd\b|\botp\b|one.?time|verification code|\bcvv\b|\bcvc\b|\bcsc\b|security code|(credit|debit|payment)? ?card ?(number|no\b|num)|card ?expir|\biban\b|(bank|account) (account )?number|routing number|sort code|\bifsc\b|\bssn\b|social security|aadhaa?r|\bpan (number|card)|passport n/i;
/** A PIN is secret, but in India a "PIN code" is part of an address. */
const PIN = /\bpin\b/i;
const POSTAL = /\bpin ?code\b|\bpostal|\bpostcode|\bzip\b/i;
export const OFF = "[data-voice-off]";

/** "firstName" and "first_name" are both "first name". */
const spaced = (text: string) => clean(text.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_[\].]+/g, " "));

/** A label's own words, without those of a field inside it. */
export function labelText(label: Element): string {
  const copy = label.cloneNode(true) as Element;
  for (const inner of copy.querySelectorAll("select, textarea, input, button, a, [role=button], [contenteditable], script, style")) inner.remove();
  return clean(copy.textContent).replace(/\s*[*:]+$/, "");
}

/**
 * What people see as the field. A dropdown to type in is often a tiny input inside a drawn box, next to the chosen value
 * or "Select…". Those words are not its name, and the input itself can be see-through.
 */
export function boxOf(element: Element): Element {
  if (!(element instanceof HTMLInputElement) || !isCombo(element)) return element;
  let box: Element = element;
  for (let at = element.parentElement, up = 0; at && up < 6; at = at.parentElement, up++) {
    if ([...at.querySelectorAll(FIELDS)].some((other) => other !== element && !isPart(other) && !other.contains(element))) break;
    const { borderTopWidth, borderBottomWidth, borderTopStyle } = getComputedStyle(at);
    if (/(?:^|[-_ ])control/i.test(at.getAttribute("class") ?? "") || (parseFloat(borderTopWidth) > 0 && parseFloat(borderBottomWidth) > 0 && borderTopStyle !== "none")) { box = at; break; }
    // Without a border: the last box that is no higher than one line of a form.
    if (at.getBoundingClientRect().height <= 60 && element.id.startsWith("react-select-")) box = at;
  }
  return box;
}

/** Words drawn next to a field that are not linked to it: a label or a short text before it. */
function nearby(field: Element): string {
  const element = boxOf(field);
  let skipped = false;
  for (let at = element, up = 0; at.parentElement && up < 5; at = at.parentElement, up++) {
    for (let before = at.previousElementSibling; before; before = before.previousElementSibling) {
      if (before.matches("[aria-live]")) continue; // What a dropdown tells screen readers.
      // A label can share its row with small buttons, such as a unit to switch.
      const text = before.matches("button, a, [role=button], script, style") || !isVisible(before) ? "" : labelText(before);
      if (!text) continue;
      // An explanation can stand between a label and its field.
      if (text.length > 40 && !skipped && !before.querySelector(FIELDS)) {
        skipped = true;
        continue;
      }
      return text.length <= 40 && ![...before.querySelectorAll(FIELDS)].some((f) => !isPart(f) && !isChoice(f)) ? text : "";
    }
    // Further out, the words could belong to another field.
    if ([...at.parentElement.querySelectorAll(FIELDS)].some((other) => !at.contains(other) && !other.contains(at) && !isPart(other) && !isChoice(other) && isVisible(other))) return "";
  }
  return "";
}

/** Other words people use for the same thing. */
const alsoCalled = (names: string[]) => [
  ...(names.some((n) => /^date of birth$|^dob$|^birth ?da(?:y|te)$/i.test(n)) ? ["birthday", "birth date", "date of birth", "dob"] : []),
  ...(names.some((n) => /^(?:last name|surname|family name)$/i.test(n)) ? ["surname", "last name"] : []),
  ...(names.some((n) => /^(?:contact|mobile|phone|cell|telephone)(?: phone)? ?(?:number|no\.?)?$/i.test(n)) ? ["phone number", "mobile number", "contact number"] : []),
];

/** The name of a dropdown, or what it shows when it has none. */
export const comboName = (element: HTMLElement) => toField(element).label;

function toField(element: Editable): Field {
  const labels = "labels" in element ? [...((element as HTMLInputElement).labels ?? [])].map(labelText).filter(Boolean) : [];
  // A dropdown is often labelled by its label and by itself, which would add the value to its name.
  const labelledBy = (element.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter((id) => id && id !== element.id).join(" ");
  const linked = [clean(element.dataset["voice"]), textOf(element, labelledBy), clean(element.getAttribute("aria-label")), ...labels].filter(Boolean);
  if (!linked.length) linked.push(...[nearby(element)].filter(Boolean));
  // What a dropdown shows is its value, so it is only a name when there is no other.
  const shown = !linked.length && isCombo(element) && !(element instanceof HTMLInputElement) ? clean(element.textContent) : "";
  const given = [...linked,
    clean(element.getAttribute("placeholder")), clean(element.getAttribute("aria-placeholder")), clean(element.dataset["placeholder"]), shown, clean(element.title), spaced(element.getAttribute("name") ?? ""), spaced(element.id)].filter(Boolean);
  const group = clean(element.closest("fieldset, [role=group]")?.querySelector("legend")?.textContent);
  const synonyms = (element.dataset["voiceSynonyms"] ?? "").split(",").map(clean).filter(Boolean);
  // "Rent ($/SF)" is just "rent" to people.
  const names = [...new Set([...given, ...given.map((name) => clean(name.replace(/\(.*?\)/g, ""))).filter(Boolean), ...synonyms, ...alsoCalled(given)])];
  const autocomplete = element.getAttribute("autocomplete") ?? "";
  return {
    element, label: given[0] ?? "this field",
    names: [...names, ...(group ? names.map((name) => `${group} ${name}`) : [])],
    blocked: (element as HTMLInputElement).type === "password" || /\bcc-|one-time-code|password/.test(autocomplete) || given.some((name) => SECRET.test(name)) ||
      (given.some((name) => PIN.test(name)) && !given.some((name) => POSTAL.test(name))) || around(element, OFF) !== null,
  };
}

export const isField = (target: EventTarget | null): target is Editable => target instanceof HTMLElement && target.matches(FIELDS) && !isPart(target);
export const fieldOf = (element: Editable): Field => toField(element);

export const pageFields = (own: Element | undefined): Field[] => once("fields", () => {
  const fields = allFields(own);
  // Buttons for a field's unit carry the name of that field, and groups without a name cannot be asked for.
  const typed = new Set(fields.filter((f) => !isChoice(f.element)).map((f) => f.label));
  return apart(fields.filter((f) => !isChoice(f.element) || (f.label !== "this field" && !typed.has(f.label))));
});

/** Two fields called "Status" are "Seller Status" and "Buyer Status": by the title of the part of the page or the row they are in. */
function apart(fields: Field[]): Field[] {
  const same = new Map<string, Field[]>();
  for (const field of fields) same.set(field.label.toLowerCase(), [...(same.get(field.label.toLowerCase()) ?? []), field]);
  const named = new Map<Field, Field>();
  for (const list of same.values()) {
    if (list.length < 2 || list.length > 200) continue;
    const titles = list.map((field, i) => titleAround(field, [list[i - 1], list[i + 1]]));
    list.forEach((field, i) => {
      const title = titles[i]!;
      if (title && titles.filter((t) => t === title).length === 1) named.set(field, { ...field, label: `${title} ${field.label}`, names: [...new Set([...field.names, ...field.names.filter((name) => !name.startsWith(`${title} `)).map((name) => `${title} ${name}`)])] });
    });
  }
  return fields.map((field) => named.get(field) ?? field);
}

function titleAround({ element, label }: Field, others: (Field | undefined)[]): string {
  const short = (e: Element | null | undefined) => { const text = e ? labelText(e) : ""; return text.length <= 40 && text.toLowerCase() !== label.toLowerCase() ? text : ""; };
  const TITLE = "legend, h1, h2, h3, h4, h5, h6, [role=heading]";
  let block: Element = element;
  while (block.parentElement && !others.some((o) => o && block.parentElement!.contains(o.element))) block = block.parentElement;
  const inside = short(block.querySelector(TITLE)) || (block.matches("tr, [role=row], li") ? short([...block.children].find((cell) => !cell.contains(element) && labelText(cell))) : "");
  if (inside) return inside;
  // A title can also stand before the part it belongs to.
  for (let before = block.previousElementSibling; before; before = before.previousElementSibling) {
    if (others.some((o) => o && before!.contains(o.element))) return "";
    if (before.matches(TITLE)) return short(before);
  }
  return "";
}
const allFields = (own: Element | undefined): Field[] => all<Editable>(FIELDS)
  .filter((e) => !own?.contains(e) && !isPart(e) && isVisible(boxOf(e)) && !e.matches(":disabled, [aria-disabled=true]") && (!(e as HTMLInputElement).readOnly || isCombo(e)) && reachable(boxOf(e)))
  .map(toField);

export const isMultiline = (e: Editable) => !(e instanceof HTMLInputElement) && !(e instanceof HTMLSelectElement);
export const typeOf = (e: Editable) => (e instanceof HTMLInputElement ? e.type : "textarea");
export const read = (e: Editable) => ("value" in e ? String(e.value) : e.innerText);

/** The hidden box behind a date made of parts takes the whole date, in the order the parts are shown. */
export function writeDate(group: Editable, iso: string): boolean {
  const parts = dateParts(group);
  const box = group.querySelector<HTMLInputElement>("input[aria-hidden=true]");
  const [year, month, day] = iso.split("-") as [string, string, string];
  const between = /[^\p{L}\p{N}\s\p{C}]/u.exec(parts[0]!.parentElement?.textContent ?? "")?.[0] ?? "/";
  if (!box || parts.some((part) => part.inputMode === "text")) return false;
  return write(box, parts.map((part) => (part.ariaValueMax === "12" ? month : part.ariaValueMax === "31" ? day : year)).join(between));
}

const pause = (ms: number) => new Promise((go) => setTimeout(go, ms));
async function until<T>(test: () => T | undefined, ms: number): Promise<T | undefined> {
  for (const end = performance.now() + ms; ; await pause(40)) {
    const found = test();
    if (found !== undefined || performance.now() > end) return found;
  }
}

/** Whether a list is still being loaded. */
const loading = (box: Element) => [...box.querySelectorAll("[role=progressbar], [aria-busy=true]")].some(isVisible) ||
  all<HTMLElement>("[role=listbox], [role=presentation], [class*=loading i], [class*=menu i]").some((e) => isVisible(e) && /^(?:loading|searching)\b.{0,12}$/i.test(clean(e.textContent)));

/** Lists of people, projects and the like are for finding one, and their names stay on this device. */
const RECORDS = /\bsearch\b|\b(?:people|persons?|contacts?|owners?|projects?|propert(?:y|ies)|clients?|users?|organi[sz]ations?|compan(?:y|ies)|tenants?|brokers?|producers?|assignees?|deals?|participants?|vendors?|recipients?|members?|agents?|customers?|patients?|employees?|names?)$/i;
/** Whether this field is for the name of a person, a project and the like. */
export const isRecord = ({ names }: Field) => names.some((name) => RECORDS.test(clean(name.replace(/\(.*?\)|[.…*:]+$/g, ""))));
/** The options of a drawn dropdown that can be told to the server. */
export function knownOptions(field: Field): string[] {
  const options = isCombo(field.element) && !isRecord(field) ? optionsBehind(field.element) : [];
  return options.length <= 20 ? options : [];
}

const arrowDown = (element: HTMLElement) => {
  element.focus();
  for (const type of ["keydown", "keyup"]) element.dispatchEvent(new KeyboardEvent(type, { key: "ArrowDown", code: "ArrowDown", bubbles: true, cancelable: true }));
};

/** Open a drawn dropdown and leave it open, so that people can see what there is to choose. */
export function openList(element: HTMLElement): void {
  if (isOpen(element)) return; // Another click would close it.
  const before = new Set(all("[role=listbox]").filter(isVisible));
  press(element);
  const list = () => all<HTMLElement>("[role=listbox]").filter((l) => isVisible(l) && !before.has(l)).at(-1);
  void until(() => (isOpen(element) || list() ? true : undefined), 250).then(async (open) => {
    if (!open && element.isConnected) arrowDown(element);
    const shown = await until(() => list()?.querySelector("[role=option]") ?? undefined, 1500);
    belongs(list(), element);
    if (shown) remember(element, [...list()!.querySelectorAll<HTMLElement>("[role=option]")].map(nameOf).filter(Boolean));
  });
}

/** Whether more than one can be chosen from this drawn dropdown. */
export const takesSeveral = (element: Element): boolean =>
  severalBehind(element) || (isOpen(element) && all("[role=listbox][aria-multiselectable=true]").some(isVisible));

/** Open a drawn dropdown and pick what was said, or take it out again. Lists can load late, so this takes a moment. */
export async function pickFrom(element: HTMLElement, spoken: string, on = true): Promise<{ picked?: string; offered: string[]; free?: boolean }> {
  const typed = element instanceof HTMLInputElement && !element.readOnly && element.inputMode !== "none";
  const lists = () => all<HTMLElement>("[role=listbox]").filter(isVisible);
  // The list of the dropdown before this one can still be closing.
  const others = new Set(isOpen(element) ? [] : lists());
  const options = () => {
    const ids = (element.getAttribute("aria-controls") ?? element.getAttribute("aria-owns"))?.split(/\s+/) ?? [];
    const own = ids.map((id) => (element.getRootNode() as Document).getElementById?.(id)).find((e) => e?.isConnected);
    const list = own ?? lists().filter((l) => !others.has(l)).at(-1);
    const found = [...(list?.querySelectorAll<HTMLElement>("[role=option]") ?? [])].filter((o) => isVisible(o) && !o.matches("[aria-disabled=true]"))
      .map((o) => ({ element: o, label: nameOf(o), names: [nameOf(o)] })).filter((o) => o.label);
    return found.length ? found : undefined;
  };
  const fitting = () => {
    const { items } = named(options() ?? [], spoken);
    return items.length ? items : undefined;
  };
  const wasOpen = options() !== undefined;
  // Some lists open when a click gives them the focus, so do not give it before.
  if (typed) write(element, spoken);
  else if (!options()) press(element);
  const box = boxOf(element);
  /** A list that comes from a server gets more time, as long as it says that it is loading. */
  const wait = async (ms: number) => {
    let found = await until(fitting, ms);
    for (const end = performance.now() + 6000; !found && performance.now() < end && loading(box);) found = await until(fitting, 300);
    return found;
  };
  let fits = await wait(typed ? 1500 : 600);
  if (!typed && !options()) {
    arrowDown(element);
    fits = await wait(600);
  }
  if (!fits && typed) {
    write(element, ""); // The word may be misheard, so look through the whole list.
    if (!options()) press(element);
    fits = await wait(600);
    if (!fits && !options()) {
      write(element, spoken); // There is no list: any text is fine here.
      return { offered: [], free: true };
    }
  }
  const labels = (fits ?? options() ?? []).map((o) => o.label);
  if (!typed || !fits) remember(element, (options() ?? []).map((o) => o.label));
  // Without one clear choice the list stays open, to choose from.
  if (fits?.length !== 1) {
    belongs(options()?.[0]?.element.closest("[role=listbox]"), element);
    return { offered: labels };
  }
  const [option] = fits;
  const several = option!.element.closest("[aria-multiselectable=true]") !== null;
  if (!several || (option!.element.ariaSelected === "true") !== on) press(option!.element);
  if (several && !typed && !wasOpen) closeList();
  return { picked: option!.label, offered: [] };
}

/** Returns false when the field did not accept the value. */
/** Without `focus`, the visitor stays where they are now. */
export function write(element: Editable, value: string, focus = true): boolean {
  if (focus) element.focus();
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

export const TOGGLES = "input[type=checkbox], [role=checkbox], [role=switch]";
