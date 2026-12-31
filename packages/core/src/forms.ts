// Carries out form and key commands on the page.
import { isDestructiveLabel } from "@webdive/manifest/safety";
import { all, around, closeList, findSearchBox, pageElements, flash as outline, isVisible, nameOf, press as pressMouse, reachable, submitSearch, usable, openDropdown } from "./dom.js";
import type { Result } from "./engine.js";
import { findChecks, inParts, isOn, isPartly, pageChecks, seenBox, type Check } from "./checks.js";
import { boxOf, choicesIn, fieldOf, isChoice, isCombo, isDateGroup, isField, isRecord, knownOptions, isMultiline, OFF, openList, optionsOf, pageFields, pickFrom, read, takesSeveral, TOGGLES, typeOf, write, writeDate, type Editable, type Field, type Option, type Toggle } from "./fields.js";
import { named } from "./named.js";
import { optionsBehind } from "./peek.js";
import { missing, spot, withoutName, type Part } from "./phrases.js";
import type { AssistRequest } from "./assist.js";
import { ORDERS, RESPELL, spelled } from "./spelling.js";
import { literal, parseCheck, parseInput, parseList, plainly, toFieldValue, type Input, type Key } from "./input.js";
import { normalize, words } from "./match.js";

export interface FormStep {
  type: "fill" | "choose" | "check" | "field" | "key" | "submit" | "undo" | "blocked" | "choices" | "search" | "none";
  target?: string;
  run: () => Result;
  /** Ask this first. */
  ask?: string;
  /** Clear enough to do without asking the server. */
  sure?: boolean;
  /** Done at once, but it is a name, which is easily misheard: the server may correct the spelling. */
  verify?: boolean;
}

const done = (message: string, effect: Result["effect"] = "fill"): Result => ({ status: "done", message, effect });
const none = (message: string): Result => ({ status: "none", message });
/** Shows where something happens. A list that is open for another field closes first. */
const flash = (element: HTMLElement) => { closeList(element); outline(element); };
/** Short lists are shown by the logo when a page cannot open them by script. */
const SHORT = 8;
/** The page draws a new state a moment later, and the next press must see it. */
const drawn = (result: Result): Promise<Result> => new Promise((go) => setTimeout(() => go(result), 60));
/** How long after naming a field the next words are for that field. */
const WAIT = 20_000;

export class Forms {
  /** The field in use. Clicking our mic takes the focus away from it, so remember it. */
  #current: Editable | undefined;
  #undo: { element: Editable; label: string; before: string; after: string } | undefined;

  /** A field that was named without a value: "first name", and then "John". */
  /** What voice wrote in each field. */
  readonly #written = new WeakMap<Element, string>();
  #waiting: { field: Field; until: number } | undefined;

  constructor(private readonly own: Element | undefined) {
    document.addEventListener("focusin", (event) => {
      const [target] = event.composedPath();
      if (target !== own && !own?.contains(event.target as Node)) this.#current = isField(target ?? null) ? (target as Editable) : undefined;
    });
    if (isField(document.activeElement)) this.#current = document.activeElement;
  }

  get current(): Editable | undefined {
    return this.#current?.isConnected && isVisible(boxOf(this.#current)) ? this.#current : undefined;
  }

  /** Name of the first field voice can fill, for the examples. */
  get first(): string | undefined {
    return pageFields(this.own).find((f) => !f.blocked && !isChoice(f.element))?.label;
  }

  /** Undefined when this is not a form command, so it can be matched to pages and buttons instead. */
  understand(text: string): FormStep | undefined {
    const step = this.#understand(text);
    return step && this.#certain(step, text);
  }

  /** Marks what needs no interpretation, so that nobody waits for the server's opinion on it. */
  #certain(step: FormStep, text: string): FormStep {
    if (step.sure || (step.type !== "fill" && step.type !== "choose")) return step;
    const fields = pageFields(this.own);
    const fitting = plainly(text).flatMap((plain) => {
      const { items } = named(fields, plain.field, 0.97);
      return items.length ? [{ plain, items }] : [];
    });
    const [{ plain, items: [field, twin] } = { plain: undefined, items: [] }, other] = fitting;
    if (!plain || !field || twin || other || field.label !== step.target && step.type === "fill") return step;
    const { element } = field;
    if (field.blocked || element === findSearchBox()) return step;
    // "Smith in last name and 5 in floor": another field in the value means there is more to it.
    const value = ` ${words(plain.value).join(" ")} `;
    if (fields.some((f) => f !== field && f.names.some((name) => name.length > 2 && value.includes(` ${words(name).join(" ")} `)))) return step;
    const options = element instanceof HTMLSelectElement ? optionsOf(element).map((o) => o.label) : isChoice(element) ? choicesIn(element).map(nameOf) : isCombo(element) ? knownOptions(field) : undefined;
    const record = isRecord(field);
    if (options) return !record && options.filter((o) => normalize(o) === normalize(plain.value)).length === 1 ? { ...this.#set(field, plain.value), sure: true } : step;
    const type = isDateGroup(element) ? "date" : typeOf(element);
    const called = field.names.join(" ");
    const really = type !== "text" ? type : /\be-?mail\b/i.test(called) ? "email" : /\b(?:phone|mobile|contact) (?:number|no)\b/i.test(called) ? "tel" : type;
    const asText = really === "text" || really === "textarea";
    // A date or a time in a plain text field has a form that only the site knows.
    if (asText && !isMultiline(element) && /\b(?:date|time|dob|birth)\b/i.test(called)) return step;
    if (record && isMultiline(element)) return step;
    if (!literal(plain, asText && !spelled(plain.value)) || toFieldValue(really, plain.value) === undefined) return step;
    const sure = this.#set(field, plain.value, !plain.replace && isMultiline(element));
    return sure.type === "fill" ? { ...sure, sure: true, ...(record && asText && { verify: true }) } : step;
  }

  /** For the field that was just filled: puts a better spelling there, unless it was changed since. */
  corrector(): (name: string, value: string) => Result | undefined {
    const filled = this.#undo;
    return (name, value) => {
      if (!filled?.element.isConnected || read(filled.element) !== filled.after || value.trim() === filled.after.trim()) return undefined;
      if (!named([fieldOf(filled.element)], name, 0.97).items.length) return undefined;
      outline(filled.element);
      write(filled.element, value.trim(), false);
      const after = read(filled.element);
      this.#written.set(filled.element, after);
      if (this.#undo === filled) this.#undo = { ...filled, after };
      return done(`${filled.label}: ${after}`.slice(0, 120));
    };
  }

  #understand(text: string): FormStep | undefined {
    const letters = spelled(RESPELL.exec(text.trim())?.[1] ?? "");
    const emptied = /^(?:please )?(?:make|set|leave) (?:the |my )?(.+?) (?:to )?(?:empty|blank)[.!]?$/i.exec(text.trim())?.[1];
    const field = emptied && this.clear(emptied);
    if (field) return field;
    if (letters && this.current) return this.#put(fieldOf(this.current), letters);
    const list = parseList(text);
    const shown = list?.sure ? this.list(list.field, 0.8) : undefined;
    if (shown) return shown;
    const input = parseInput(text);
    // "Select Ann Lee" is about the box in front of her name, not the link to her page.
    const picked = parseCheck(text);
    const open = openDropdown();
    if (picked && !picked.sure && picked.on !== undefined && (!open || takesSeveral(open))) {
      const step = this.#check(picked.name, true, 0.93);
      if (step) return step;
    }
    if (!input) return undefined;
    switch (input.kind) {
      case "fill": return this.#fill(input);
      case "choose": return this.#choose(input);
      case "check": return this.#check(input.name, input.on, 0.75) ?? (input.on ? this.#choose({ kind: "choose", pairs: [], value: input.name }) : input.on === false ? this.#unpick(input.name) : undefined);
      case "clear": {
        const found = input.field === undefined ? this.#currentField() : this.#find(input.field);
        if (Array.isArray(found)) return this.#which(found, (field) => this.#set(field, ""));
        if (!found) return input.field === undefined ? this.#noField() : undefined;
        const { element } = found;
        const typed = "value" in element && !(element instanceof HTMLSelectElement) && !isCombo(element) && element !== findSearchBox();
        // A button can be called "Clear notes" too.
        const exact = typed && input.field !== undefined && !found.blocked && named([found], input.field, 0.97).items.length > 0 && !pageElements(this.own).some((e) => normalize(e.label) === normalize(text));
        return { ...this.#set(found, ""), ...(exact && { sure: true }) };
      }
      case "focus": {
        const found = this.#find(input.field);
        if (Array.isArray(found)) return this.#which(found, (field) => this.#focus(field));
        return found ? this.#focus(found) : undefined;
      }
      case "show": return undefined;
      case "close": return openDropdown() && { type: "key", target: "Escape", run: () => { closeList(); return done("Closed the list", "press"); } };
      case "move": return this.#move(input.by);
      case "key": {
        const step = this.#key(input.key);
        return step && { ...step, sure: true };
      }
      case "submit": return this.#submit();
      case "undo": return this.#undoLast();
    }
  }

  /** "Open country" when there is a dropdown called that. A page or a button can have the same name. */
  maybeList(text: string): FormStep | undefined {
    const asked = parseList(text);
    return asked && this.list(asked.field, 0.97);
  }

  /** Opens the dropdown with this name. */
  list(name: string, least = 0.97): FormStep | undefined {
    const { items } = named(pageFields(this.own).filter((f) => !f.blocked && (f.element instanceof HTMLSelectElement || isCombo(f.element))), name, least);
    return items.length > 1 ? this.#which(items, (field) => this.#focus(field)) : items[0] && this.#focus(items[0]);
  }

  /**
   * Looks for the names of fields anywhere in the sentence. Undefined when there are none.
   * With `sure`, only when it cannot be about a page or a button.
   */
  guess(text: string, sure = false): FormStep | undefined {
    const box = findSearchBox();
    const fields = pageFields(this.own).map((f) => (f.element === box ? { ...f, names: [...f.names, "search bar", "search"] } : f));
    const spotted = spot(text, fields, (f) => f.element instanceof HTMLTextAreaElement || f.element.isContentEditable);
    if (spotted && (spotted.sure || !sure)) {
      const steps = spotted.parts.map((part) => this.#part(part));
      return steps.find((s) => s.type === "blocked") ?? (steps.length > 1 ? this.#several(steps) : steps[0] && this.#certain(steps[0], text));
    }
    if (sure) return undefined;
    const name = missing(text);
    return name === undefined ? undefined : { type: "none", run: () => none(`I can't find a field called "${name}"`) };
  }

  /** Undefined when the page has no such field. */
  fill(name: string, value: string): FormStep | undefined {
    const { items } = named(pageFields(this.own), name, 0.85);
    if (/^(?:on|off)$/i.test(value)) {
      const box = findChecks(name, this.own, 0.9);
      if (box?.checks.length === 1 && (!items.length || box.score >= 0.97)) return this.#check(name, /on/i.test(value), 0.9);
    }
    const dropped = /^remove (.+)$/i.exec(value)?.[1];
    if (dropped && items[0] && !items[0].blocked && !read(items[0].element).toLowerCase().includes(dropped.toLowerCase())) {
      return { type: "none", run: () => none(`I can't find "${dropped}" in ${items[0]!.label}`) };
    }
    return items.length ? this.#part({ fields: items, value }) : undefined;
  }

  /** Changes part of a field. */
  replace(name: string, from: string, to: string): FormStep | undefined {
    const { items: [field] } = named(pageFields(this.own), name, 0.85);
    if (!field) return undefined;
    if (field.blocked) return this.#blocked(field);
    const before = read(field.element);
    const at = before.toLowerCase().lastIndexOf(from.toLowerCase().trim());
    if (at < 0 || !("value" in field.element)) return { type: "none", target: field.label, run: () => ({ ...none(`I can't find "${from}" in ${field.label}`), notice: true }) };
    const next = `${before.slice(0, at)}${to}${before.slice(at + from.trim().length)}`.replace(/ {2,}/g, " ").trim();
    return this.#set(field, next, false, true);
  }

  clear(name: string): FormStep | undefined {
    const { items: [field] } = named(pageFields(this.own), name, 0.85);
    const list = field?.element;
    if (field && list instanceof HTMLSelectElement && !field.blocked && [...list.options].some((o) => o.value === "" && !o.disabled)) {
      return { type: "fill", target: field.label, run: () => {
        flash(list);
        list.value = "";
        for (const type of ["input", "change"]) list.dispatchEvent(new Event(type, { bubbles: true }));
        return done(`Cleared ${field.label}`);
      } };
    }
    return field && this.#set(field, "");
  }

  #mine(element: Editable): { value?: string } {
    const value = read(element);
    return value.trim() !== "" && this.#written.get(element) === value ? { value: value.slice(0, 500) } : {};
  }

  /** The field in use. What is in it is only given when voice wrote it, never what was typed by hand. */
  inUse(): { field: string; value?: string; waiting?: boolean } | undefined {
    const waiting = this.#awaited();
    const field = waiting ?? this.#currentField();
    if (!field || field.blocked) return undefined;
    return { field: field.label.slice(0, 80), ...this.#mine(field.element), ...(waiting && { waiting: true }) };
  }

  /** The boxes with a name of their own. Names from a row or a card can be people, so those stay here. */
  #boxes(): AssistRequest["fields"] {
    return pageChecks(this.own).filter((c) => !c.borrowed && !c.row && !c.element.matches("button")).map((c) => ({ name: c.label.slice(0, 80), kind: "checkbox" }));
  }

  /** The fields voice can fill, without what is in them. */
  describe(values = false): AssistRequest["fields"] {
    return [...this.#describeFields(values), ...this.#boxes()].slice(0, 60);
  }

  #describeFields(values: boolean): AssistRequest["fields"] {
    return pageFields(this.own).filter((f) => !f.blocked).slice(0, 60).map((field) => {
      const { element, label } = field;
      const options = element instanceof HTMLSelectElement ? optionsOf(element).map((o) => o.label) : isChoice(element) ? choicesIn(element).map(nameOf) : knownOptions(field);
      const kind = options.length || isCombo(element) ? "choice" : isDateGroup(element) ? "date" : typeOf(element) === "textarea" ? "text" : typeOf(element);
      return { name: label.slice(0, 80), kind, ...(options.length && { options: options.slice(0, 20).map((o) => o.slice(0, 100)) }), ...(values && this.#mine(element)) };
    });
  }

  /** The field that was named a moment ago gets these words. */
  answer(text: string): FormStep | undefined {
    const field = this.#awaited();
    if (!field || /^(?:please|ok|okay|um|uh)[.?!]?$/i.test(text.trim())) return undefined;
    // In a message, "remove the old tiles" can be the text itself.
    if (ORDERS.test(text.trim()) && !isMultiline(field.element)) return undefined;
    return this.#put(field, text.trim().replace(/[.?!,]+$/, ""));
  }

  /** Someone looking through an open list can take longer. */
  #awaited(): Field | undefined {
    if (!this.#waiting?.field.element.isConnected) return undefined;
    const { field, until } = this.#waiting;
    return performance.now() < until || openDropdown() === field.element ? field : undefined;
  }

  /** The next words are for this field. */
  expect(element: Editable): Result {
    return this.#focus(fieldOf(element)).run();
  }

  /** Any other command ends the wait. */
  forget(): void {
    this.#waiting = undefined;
  }

  #part({ fields, value }: Part<Field>): FormStep {
    const step = (field: Field) => (value ? this.#put(field, value) : field.blocked ? this.#blocked(field) : this.#focus(field));
    // Never offer a choice that would show or keep a spoken password.
    return fields.length > 1 ? (fields.some((f) => f.blocked) ? this.#blocked(fields.find((f) => f.blocked)!) : this.#which(fields, step)) : step(fields[0]!);
  }

  #put(field: Field, value: string): FormStep {
    const { element, label, blocked } = field;
    if (blocked) return this.#blocked(field);
    const dropped = /^(?:remove|delete|erase) (?:the )?(?:word )?(.+)$/i.exec(value)?.[1];
    const at = dropped && "value" in element ? read(element).toLowerCase().indexOf(dropped.toLowerCase()) : -1;
    if (dropped && at >= 0) return this.#put(field, `${read(element).slice(0, at)}${read(element).slice(at + dropped.length)}`.replace(/\s+/g, " ").trim() || " ");
    if (element instanceof HTMLInputElement && element === findSearchBox()) {
      return { type: "search", target: value.trim(), run: () => { flash(element); this.#current = element; submitSearch(element, value.trim()); return done(`Searching for ${value}`); } };
    }
    return this.#set(field, value, isMultiline(element));
  }

  /** One sentence for several fields. Dropdowns take a moment, so go one by one. */
  #several(steps: FormStep[]): FormStep {
    return {
      type: "fill", target: steps.map((s) => s.target).filter(Boolean).join(", "),
      run: () => {
        const later = (async (): Promise<Result> => {
          const ends: Result[] = [];
          for (const step of steps) {
            const result = step.run();
            ends.push(result.later ? await result.later : result);
          }
          const problem = ends.find((r) => r.status === "choices") ?? ends.find((r) => r.status !== "done");
          return problem ? { ...problem, notice: true } : done(ends.map((r) => r.message).join(", ").slice(0, 200));
        })();
        return { ...done(`Filling in ${steps.length} fields`), later };
      },
    };
  }

  #currentField(): Field | undefined {
    return this.current && fieldOf(this.current);
  }

  #find(name: string): Field | Field[] | undefined {
    const { items } = named(pageFields(this.own), name);
    return items.length > 1 ? items : items[0];
  }

  #noField(): FormStep {
    return { type: "none", run: () => none("Say which field, such as: type hello in message") };
  }

  #which(fields: Field[], step: (field: Field) => FormStep): FormStep {
    return {
      type: "choices",
      run: () => ({
        status: "choices", message: "Which one?",
        // The last name includes the group, as in "Billing City".
        choices: fields.slice(0, 4).map((field) => ({ label: field.names.at(-1)!.length > 40 ? field.label : (field.names.find((n) => n !== field.label && n.endsWith(` ${field.label}`)) ?? field.label), run: () => step(field).run() })),
      }),
    };
  }

  #fill({ pairs, loose, replace, whole, sure }: Extract<Input, { kind: "fill" }>): FormStep | undefined {
    const fields = pageFields(this.own);
    const current = this.#currentField();
    let best: { fields: Field[]; value: string; score: number } | undefined;
    const search = (list: { value: string; field: string }[]) => {
      for (const { value, field } of list) {
        const { items, score } = named(fields, field);
        if (items.length && score > (best?.score ?? 0)) best = { fields: items, value, score };
      }
    };
    search(pairs);
    if (!best && !current && loose) search(loose);
    if (best) {
      const { value } = best;
      const step = (field: Field) => this.#set(field, value, !replace && isMultiline(field.element));
      return best.fields.length > 1 ? this.#which(best.fields, step) : step(best.fields[0]!);
    }
    // "Type first name John" names a field. In a message, only a clear name counts, since any word can be text.
    const guessed = whole || replace ? this.guess(`${replace ? "set" : "type"} ${whole ?? pairs[0]?.field ?? ""}`, true) : undefined;
    if (guessed && whole && !(current && isMultiline(current.element))) return guessed;
    if (whole && current && !/ (?:field|box|input)$/i.test(whole)) return this.#set(current, whole, true);
    if (!sure) return undefined;
    // "Type hello" needs no name when there is only one place to type.
    const places = fields.filter((f) => !(f.element instanceof HTMLSelectElement) && !isDateGroup(f.element) && !isChoice(f.element) && (!isCombo(f.element) || f.element instanceof HTMLInputElement));
    if (whole && !pairs.length && places.length === 1) return this.#set(places[0]!, whole, true);
    const name = pairs.at(-1)?.field;
    return name && !current ? { type: "none", run: () => none(`I can't find a field called "${name}"`) } : this.#noField();
  }

  #set(field: Field, said: string, add = false, part = false): FormStep {
    const { element, label } = field;
    if (field.blocked) return this.#blocked(field);
    const words = withoutName(said, field.names);
    const spoken = (typeOf(element) === "text" && spelled(words)) || words;
    if (/^(?:my|the) (?:first |last |full )?name$/i.test(spoken)) return { type: "none", target: label, run: () => ({ ...none(`Say the name too, such as: ${label.replace(/\W+$/, "").toLowerCase()} John`), notice: true }) };
    if (element instanceof HTMLSelectElement) return spoken ? this.#pick(optionsOf(element), spoken, label) : { type: "none", target: label, run: () => none(`Say what to choose for ${label}`) };
    const parts = inParts(spoken);
    if (isCombo(element) && spoken) {
      const options = optionsBehind(element).map((name) => ({ names: [name] }));
      if (parts.length > 1 && !named(options, spoken, 0.9).items.length && takesSeveral(element)) return this.#several(parts.map((part) => this.#pickDrawn(field, part)));
      return this.#pickDrawn(field, spoken);
    }
    if (isChoice(element)) {
      const options = choicesIn(element).map((e): Toggle => ({ element: e, label: nameOf(e), names: [nameOf(e)] }));
      const { items: [option] } = named(options, spoken);
      // Pressing one that is on already would take it off.
      const press = ({ element: button, label: name }: Toggle): Result => { flash(button); if (!isOn(button)) pressMouse(button); const result = done(`${label}: ${name}`); return { ...result, later: drawn(result) }; };
      const each = parts.map((part) => named(options, part).items[0]);
      if (!named(options, spoken, 0.9).items.length && parts.length > 1 && each.every((o) => o !== undefined) && !element.querySelector("[role=radio], input")) {
        return this.#several(each.map((o) => ({ type: "choose", target: o!.label, run: () => press(o!) })));
      }
      return { type: "choose", target: label, run: () => (option ? press(option) : { status: "choices", message: `Which ${label}?`, choices: options.slice(0, 4).map((o) => ({ label: o.label, run: () => press(o) })) }) };
    }
    if (isDateGroup(element)) {
      const date = toFieldValue("date", spoken);
      return { type: "fill", target: label, run: () => {
        flash(element);
        return date && writeDate(element, date) ? done(`${label}: ${date}`) : none(`"${spoken}" does not fit ${label}`);
      } };
    }
    const type = typeOf(element);
    // Only words can be added to. Adding to an email address or a date would break it.
    const before = read(element);
    const adding = add && before.trim() !== "" && ["text", "search", "textarea"].includes(type);
    // Many sites use a plain text field for an email address.
    const called = field.names.join(" ");
    const email = type === "text" && /\be-?mail\b/i.test(called) ? toFieldValue("email", spoken) : undefined;
    const phone = type === "text" && /\b(?:phone|mobile|contact) (?:number|no)\b/i.test(called) ? toFieldValue("tel", spoken) : undefined;
    // Speech services often write a name without its capitals.
    const person = type === "text" && /\b(?:first|last|middle|full) name\b/i.test(called) && spoken === spoken.toLowerCase() ? spoken.replace(/(?<![\p{L}\p{M}'])\p{L}/gu, (c) => c.toUpperCase()) : undefined;
    const birth = type === "date" && /birth|\bdob\b/i.test(called);
    // Without a year, a date means the next one coming, which is never someone's birthday.
    const value = spoken === "" ? "" : birth && !/\d{4}|\d{2} \d{2}$|\b(?:nineteen|twenty|thousand)\b/i.test(spoken) ? undefined : email ?? phone ?? person ?? toFieldValue(type, spoken);
    if (value === undefined) {
      const hint = type === "date" ? ". Say it like: 5 March 1990" : "";
      return { type: "none", target: label, run: () => { flash(element); return { ...none(`"${spoken}" does not fit ${label}${hint}`), notice: true }; } };
    }
    return {
      type: "fill", target: label,
      run: () => {
        const next = adding ? `${before.replace(/\s+$/, "")} ${value}` : value;
        flash(element);
        const accepted = write(element, next);
        this.#current = element;
        this.#undo = { element, label, before, after: read(element) };
        // Changing part of what someone typed does not make the rest ours.
        if (!adding && !part || before.trim() === "" || this.#written.get(element) === before) this.#written.set(element, read(element));
        if (!accepted) return none(`${label} did not accept "${spoken}"`);
        return done(value === "" ? `Cleared ${label}` : `${label}: ${read(element)}`.slice(0, 120));
      },
    };
  }

  /** A dropdown the site draws itself has to open first, so the outcome comes later. */
  #pickDrawn(field: Field, spoken: string, on = true): FormStep {
    const { element, label } = field;
    return {
      type: "choose", target: label,
      run: () => {
        flash(element);
        this.#current = element;
        const later = pickFrom(element, spoken, on).then(({ picked, offered, free }): Result => {
          if (picked !== undefined) return done(`${label}: ${on ? "" : "not "}${picked}`.slice(0, 120));
          if (free) return done(`${label}: ${spoken}`.slice(0, 120));
          if (!offered.length) return none(`${label} has no "${spoken}"`);
          this.#waiting = { field, until: performance.now() + WAIT };
          return { status: "choices", message: `Which ${label}?`, choices: offered.slice(0, 4).map((option) => ({ label: option, run: () => this.#pickDrawn(field, option, on).run() })) };
        });
        return { ...done(`Choosing ${spoken}`), later };
      },
    };
  }

  #blocked(field: Field): FormStep {
    const { element, label } = field;
    return {
      type: "blocked", target: label,
      run: () => {
        flash(element);
        element.focus();
        // Someone may still say it after a pause: that is refused too, and kept out of the log.
        this.#waiting = { field, until: performance.now() + WAIT };
        return { ...none(`For your safety, fill in ${label} by hand`), notice: true };
      },
    };
  }

  #choose({ pairs, value }: Extract<Input, { kind: "choose" }>): FormStep | undefined {
    const selects = pageFields(this.own).filter((f) => f.element instanceof HTMLSelectElement || isCombo(f.element) || isChoice(f.element));
    for (const pair of pairs) {
      const { items } = named(selects, pair.field);
      if (items.length > 1) return this.#which(items, (field) => this.#set(field, pair.value));
      if (items[0]) return this.#set(items[0], pair.value);
    }
    // "Choose India" without naming the field: only when exactly one dropdown offers it.
    const open = selects.filter((f) => !f.blocked);
    const drawn = open.flatMap((field) => knownOptions(field).map((label) => ({ field, label, names: [label] })));
    const { items } = named([...open.flatMap((f) => (f.element instanceof HTMLSelectElement ? optionsOf(f.element) : [])), ...drawn], value, 0.9);
    const [only] = items;
    return items.length !== 1 || !only ? undefined : "field" in only ? this.#pickDrawn(only.field, only.label) : this.#select(only);
  }

  /** "Uncheck hotel" while its list is closed. */
  #unpick(value: string): FormStep | undefined {
    const lists = pageFields(this.own).filter((f) => !f.blocked && isCombo(f.element) && takesSeveral(f.element));
    const { items: [only, ...more] } = named(lists.flatMap((field) => optionsBehind(field.element).map((label) => ({ field, label, names: [label] }))), value, 0.9);
    return only && !more.length ? this.#pickDrawn(only.field, only.label, false) : undefined;
  }

  #pick(options: Option[], spoken: string, label: string): FormStep {
    const { items } = named(options, spoken);
    if (items.length === 1) return this.#select(items[0]!, label);
    const near = items.length ? items : named(options, spoken, 0.4).items;
    if (!near.length) return { type: "none", target: label, run: () => none(`${label} has no "${spoken}"`) };
    return { type: "choices", target: label, run: () => ({ status: "choices", message: `Which ${label}?`, choices: near.slice(0, 4).map((o) => ({ label: o.label, run: () => this.#select(o, label).run() })) }) };
  }

  #select({ select, option, label }: Option, field = fieldOf(select).label): FormStep {
    return {
      type: "choose", target: label,
      run: () => {
        flash(select);
        if (select.multiple) {
          option.selected = true;
          for (const type of ["input", "change"]) select.dispatchEvent(new Event(type, { bubbles: true }));
        } else {
          this.#undo = { element: select, label: field, before: select.value, after: option.value };
          write(select, option.value);
        }
        this.#current = select;
        return done(`${field}: ${label}`);
      },
    };
  }

  /** A button of the server's answer that is really a box: "select" must not turn it off. */
  box(name: string, text: string): FormStep | undefined {
    const [check, ...more] = pageChecks(this.own).filter((c) => c.label === name);
    if (!check || more.length) return undefined;
    const off = /\b(?:un|de)[ -]?(?:select|tick|check)|\b(?:turn|switch) off|\b(?:disable|remove|unmark)\b/i.test(text);
    return this.#turn(check, off ? false : /\b(?:select|choose|pick|tick|check|mark|add|include|enable|set|turn on|switch on)\b/i.test(text) || !isOn(check.element));
  }

  /** Turns boxes on or off. Without `on`, it changes them. */
  #check(name: string, on: boolean | undefined, least: number): FormStep | undefined {
    const found = findChecks(name, this.own, least);
    if (!found) return undefined;
    const sure = found.score >= 0.9;
    const steps = (checks: Check[]) => checks.map((check) => this.#turn(check, on ?? !isOn(check.element)));
    if (found.unclear) return { type: "choices", sure, run: () => ({ status: "choices", message: "Which one?", choices: found.unclear!.slice(0, 4).map((c) => ({ label: c.names.length > 1 ? c.names.slice(0, 2).join(", ").slice(0, 80) : c.label, run: () => steps([c])[0]!.run() })) }) };
    const [only, ...more] = steps(found.checks);
    return more.length ? { ...this.#several([only!, ...more]), type: "check", sure } : only && { ...only, sure };
  }

  #turn({ element, label, whole }: Check, on: boolean): FormStep {
    const short = label.length > 50 ? `${label.slice(0, 47)}…` : label;
    return {
      type: "check", target: label,
      run: () => {
        if (isOn(element) === on && !isPartly(element)) return done(`${short} is already ${on ? "on" : "off"}`);
        closeList(element);
        outline(seenBox(element) ?? element);
        pressMouse(element);
        const result = done(`${on ? "Turned on" : "Turned off"}: ${short}`);
        // Some boxes for "all" first turn everything on.
        const later = drawn(result).then((): Result => {
          if (whole && element.isConnected && isOn(element) !== on) pressMouse(element);
          return result;
        });
        return { ...result, later };
      },
    };
  }

  /** The next words are for this field. A dropdown shows what there is to choose. */
  #focus({ element, label }: Field, open = true): FormStep {
    return {
      type: "field", target: label,
      run: () => {
        flash(element);
        const drawn = open && isCombo(element) && element !== findSearchBox();
        if (drawn) openList(element);
        else element.focus();
        this.#current = element;
        this.#waiting = { field: fieldOf(element), until: performance.now() + WAIT };
        const options = open && element instanceof HTMLSelectElement ? optionsOf(element) : [];
        // Browsers only let a real click open their own dropdowns.
        if (options.length && options.length <= SHORT) return { status: "choices", message: label, choices: options.map((o) => ({ label: o.label, run: () => this.#select(o, label).run() })) };
        return done(label);
      },
    };
  }

  #move(by: 1 | -1): FormStep {
    const fields = pageFields(this.own);
    const at = fields.findIndex((f) => f.element === this.current);
    const next = fields[at < 0 ? (by > 0 ? 0 : fields.length - 1) : at + by];
    return next ? this.#focus(next, false) : { type: "none", run: () => none(fields.length ? "There are no more fields" : "There are no fields here") };
  }

  #undoLast(): FormStep {
    const last = this.#undo;
    if (!last?.element.isConnected || read(last.element) !== last.after) return { type: "none", run: () => none("Nothing to undo") };
    return { type: "undo", target: last.label, run: () => { this.#undo = undefined; write(last.element, last.before); return done(`${last.label} is back to ${last.before.trim() ? `"${last.before.slice(0, 60)}"` : "empty"}`); } };
  }

  #submit(): FormStep | undefined {
    const inUse = this.current?.closest("form");
    const forms = all<HTMLFormElement>("form").filter((f) => !this.own?.contains(f) && isVisible(f) && reachable(f) && f.getAttribute("role") !== "search" && !f.closest("[role=search]"));
    const form = inUse ?? (forms.length === 1 ? forms[0] : undefined);
    if (!form || around(form, OFF)) return undefined;
    const button = [...form.elements].find((e): e is HTMLButtonElement => e.matches("button:not([type=button], [type=reset]), input[type=submit]"));
    if (button?.disabled) return { type: "none", run: () => none("The form is not ready to send yet") };
    const label = (button && nameOf(button)) || "Submit";
    return {
      type: "submit", target: label, ...((isDestructiveLabel(label) || button?.hasAttribute("data-voice-destructive")) && { ask: label }),
      run: () => {
        const wrong = [...form.elements].find((e) => "validity" in e && !form.noValidate && !(e as HTMLInputElement).validity.valid) as HTMLInputElement | undefined;
        if (wrong) {
          flash(wrong);
          wrong.focus();
          return { ...none(`${fieldOf(wrong).label}: ${wrong.validationMessage}`), notice: true };
        }
        form.requestSubmit(button);
        return done(label, "press");
      },
    };
  }

  #key(key: Key): FormStep | undefined {
    if (key === "Tab") return this.#move(1);
    const focused = document.activeElement instanceof HTMLElement && document.activeElement !== this.own ? document.activeElement : undefined;
    const target = this.current ?? focused ?? document.body;
    if (around(target, OFF)) return { type: "blocked", run: () => none("Voice is off for this part of the page") };
    const press = () => {
      const options = { key: key === "Space" ? " " : key, code: key, bubbles: true, cancelable: true, composed: true };
      const goAhead = target.dispatchEvent(new KeyboardEvent("keydown", options));
      target.dispatchEvent(new KeyboardEvent("keyup", options));
      return goAhead;
    };
    const step = (after: () => Result | void): FormStep => ({ type: "key", target: key, run: () => (press() && after()) || done(`Pressed ${key.replace("Arrow", "").toLowerCase()}`, "press") });
    // A scripted key press only informs the site's code, so do what the browser would have done.
    switch (key) {
      case "Enter": {
        const submit = target instanceof HTMLInputElement && target.form ? this.#submit() : undefined;
        const clickable = target.matches("button, a[href], summary, [role=button]");
        const risky = clickable && isDestructiveLabel(nameOf(target)) ? nameOf(target) : submit?.ask;
        return { ...step(() => (submit ? submit.run() : clickable ? void target.click() : isMultiline(target) && isField(target) ? void write(target, `${read(target)}\n`) : undefined)), ...(risky && { ask: risky }) };
      }
      case "Escape": return step(() => { const dialog = [...document.querySelectorAll("dialog[open]")].at(-1) as HTMLDialogElement | undefined; dialog?.dispatchEvent(new Event("cancel", { cancelable: true })) && dialog.close(); });
      case "Space": return { ...step(() => { if (target.matches(`button, ${TOGGLES}`)) target.click(); }), ...(target.matches("button") && isDestructiveLabel(nameOf(target)) && { ask: nameOf(target) }) };
      case "Backspace": return step(() => {
        const field = this.#currentField();
        if (field && !field.blocked && !(field.element instanceof HTMLSelectElement)) write(field.element, read(field.element).slice(0, -1));
      });
      default: return step(() => {
        if (!(target instanceof HTMLSelectElement) || !/Up|Down/.test(key) || fieldOf(target).blocked) return;
        const options = optionsOf(target);
        const next = options[options.findIndex((o) => o.option.selected) + (key === "ArrowDown" ? 1 : -1)];
        return next && this.#select(next).run();
      });
    }
  }
}
