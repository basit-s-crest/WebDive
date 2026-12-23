// Carries out form and key commands on the page.
import { isDestructiveLabel } from "@webdive/manifest/safety";
import { all, around, flash, isVisible, nameOf, press as pressMouse, reachable } from "./dom.js";
import type { Result } from "./engine.js";
import { fieldOf, isField, isMultiline, isOn, named, OFF, optionsOf, pageFields, read, TOGGLES, typeOf, write, type Editable, type Field, type Option, type Toggle } from "./fields.js";
import { parseInput, toFieldValue, type Input, type Key } from "./input.js";

export interface FormStep {
  type: "fill" | "choose" | "check" | "field" | "key" | "submit" | "undo" | "blocked" | "choices" | "none";
  target?: string;
  run: () => Result;
  /** Ask this first. */
  ask?: string;
}

const done = (message: string, effect: Result["effect"] = "fill"): Result => ({ status: "done", message, effect });
const none = (message: string): Result => ({ status: "none", message });

export class Forms {
  /** The field in use. Clicking our mic takes the focus away from it, so remember it. */
  #current: Editable | undefined;
  #undo: { element: Editable; label: string; before: string; after: string } | undefined;

  constructor(private readonly own: Element | undefined) {
    document.addEventListener("focusin", (event) => {
      const [target] = event.composedPath();
      if (target !== own && !own?.contains(event.target as Node)) this.#current = isField(target ?? null) ? (target as Editable) : undefined;
    });
    if (isField(document.activeElement)) this.#current = document.activeElement;
  }

  get current(): Editable | undefined {
    return this.#current?.isConnected && isVisible(this.#current) ? this.#current : undefined;
  }

  /** Name of the first field voice can fill, for the examples. */
  get first(): string | undefined {
    return pageFields(this.own).find((f) => !f.blocked)?.label;
  }

  /** Undefined when this is not a form command, so it can be matched to pages and buttons instead. */
  understand(text: string): FormStep | undefined {
    const input = parseInput(text);
    if (!input) return undefined;
    switch (input.kind) {
      case "fill": return this.#fill(input);
      case "choose": return this.#choose(input);
      case "check": return this.#check(input);
      case "clear": {
        const found = input.field === undefined ? this.#currentField() : this.#find(input.field);
        if (Array.isArray(found)) return this.#which(found, (field) => this.#set(field, ""));
        if (!found) return input.field === undefined ? this.#noField() : undefined;
        return this.#set(found, "");
      }
      case "focus": {
        const found = this.#find(input.field);
        if (Array.isArray(found)) return this.#which(found, (field) => this.#focus(field));
        return found ? this.#focus(found) : undefined;
      }
      case "move": return this.#move(input.by);
      case "key": return this.#key(input.key);
      case "submit": return this.#submit();
      case "undo": return this.#undoLast();
    }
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
    if (whole && current && !/ (?:field|box|input)$/i.test(whole)) return this.#set(current, whole, true);
    if (!sure) return undefined;
    const name = pairs.at(-1)?.field;
    return name && !current ? { type: "none", run: () => none(`I can't find a field called "${name}"`) } : this.#noField();
  }

  #set(field: Field, spoken: string, add = false): FormStep {
    const { element, label } = field;
    if (field.blocked) return this.#blocked(field);
    if (element instanceof HTMLSelectElement) return spoken ? this.#pick(optionsOf(element), spoken, label) : { type: "none", target: label, run: () => none(`Say what to choose for ${label}`) };
    const type = typeOf(element);
    // Only words can be added to. Adding to an email address or a date would break it.
    const before = read(element);
    const adding = add && before.trim() !== "" && ["text", "search", "textarea"].includes(type);
    // Many sites use a plain text field for an email address.
    const email = type === "text" && /\be-?mail\b/i.test(field.names.join(" ")) ? toFieldValue("email", spoken) : undefined;
    const value = spoken === "" ? "" : email ?? toFieldValue(type, spoken);
    return {
      type: "fill", target: label,
      run: () => {
        if (value === undefined) return none(`"${spoken}" does not fit ${label}`);
        const next = adding ? `${before.replace(/\s+$/, "")} ${value}` : value;
        flash(element);
        const accepted = write(element, next);
        this.#current = element;
        this.#undo = { element, label, before, after: read(element) };
        if (!accepted) return none(`${label} did not accept "${spoken}"`);
        return done(value === "" ? `Cleared ${label}` : `${label}: ${read(element)}`.slice(0, 120));
      },
    };
  }

  #blocked({ element, label }: Field): FormStep {
    return {
      type: "blocked", target: label,
      run: () => {
        flash(element);
        element.focus();
        return { ...none(`For your safety, fill in ${label} by hand`), notice: true };
      },
    };
  }

  #choose({ pairs, value }: Extract<Input, { kind: "choose" }>): FormStep | undefined {
    const selects = pageFields(this.own).filter((f) => f.element instanceof HTMLSelectElement);
    for (const pair of pairs) {
      const { items } = named(selects, pair.field);
      if (items.length > 1) return this.#which(items, (field) => this.#set(field, pair.value));
      if (items[0]) return this.#set(items[0], pair.value);
    }
    // "Choose India" without naming the field: only when exactly one dropdown offers it.
    const { items } = named(selects.filter((f) => !f.blocked).flatMap((f) => optionsOf(f.element as HTMLSelectElement)), value, 0.9);
    return items.length === 1 ? this.#select(items[0]!) : undefined;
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

  #check({ on, name }: Extract<Input, { kind: "check" }>): FormStep | undefined {
    const toggles = all<HTMLElement>(TOGGLES)
      .filter((e) => !this.own?.contains(e) && !around(e, OFF) && !e.matches(":disabled, [aria-disabled=true]") && usable(e) && reachable(e))
      .map((element): Toggle => ({ element, label: nameOf(element), names: [nameOf(element)] })).filter((t) => t.label);
    const { items } = named(toggles, name);
    const step = ({ element, label }: Toggle): FormStep => ({
      type: "check", target: label,
      run: () => {
        const short = label.length > 50 ? `${label.slice(0, 47)}…` : label;
        if (isOn(element) === on) return done(`${short} is already ${on ? "on" : "off"}`);
        flash(element);
        pressMouse(element);
        return done(`${on ? "Turned on" : "Turned off"}: ${short}`);
      },
    });
    if (items.length > 1) return { type: "choices", run: () => ({ status: "choices", message: "Which one?", choices: items.slice(0, 4).map((t) => ({ label: t.label, run: () => step(t).run() })) }) };
    return items[0] && step(items[0]);
  }

  #focus({ element, label }: Field): FormStep {
    return { type: "field", target: label, run: () => { flash(element); element.focus(); this.#current = element; return done(label); } };
  }

  #move(by: 1 | -1): FormStep {
    const fields = pageFields(this.own);
    const at = fields.findIndex((f) => f.element === this.current);
    const next = fields[at < 0 ? (by > 0 ? 0 : fields.length - 1) : at + by];
    return next ? this.#focus(next) : { type: "none", run: () => none(fields.length ? "There are no more fields" : "There are no fields here") };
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

/** Designers often hide the real checkbox and draw their own, so its label being visible is enough. */
const usable = (e: HTMLElement) => isVisible(e) || (e instanceof HTMLInputElement && [...(e.labels ?? [])].some(isVisible));
