import type { Manifest, Route } from "@webdive/manifest";
import { isDestructiveLabel, isUnsafePath } from "@webdive/manifest/safety";
import { findLink, findSearchBox, flash, hold, ignore, pageElements, press, submitSearch, trimPath, type PageElement } from "./dom.js";
import { match, normalize, targetOf, type Candidate, type Command, type NumberedPage, type Reasoning } from "./match.js";
import { Forms } from "./forms.js";
import { Speech, type Listener, type ListenerFactory, type Sense } from "./speech.js";

export interface Choice {
  label: string;
  /** Where it leads, for the log. */
  target?: string;
  run(): Result;
}

export interface Result {
  status: "done" | "confirm" | "choices" | "none";
  /** A short sentence to show the visitor. */
  message: string;
  choices?: Choice[];
  /** What it did to the page, for the UI: went somewhere, filled something in, or pressed or moved something. */
  effect?: "go" | "fill" | "press";
  /** The visitor has to do something by hand, so the message must be seen. */
  notice?: boolean;
}

/** One command from start to finish. Read it top to bottom to see where it went wrong. */
export interface LogEntry {
  time: string;
  page: string;
  /** Every version the browser heard, most likely first. */
  heard: string[];
  understood: { text: string; type: string; target?: string } & Partial<Reasoning>;
  did: { status: Result["status"]; message: string; choices?: string[] };
  /** Time to understand, without speech recognition or loading a page. */
  milliseconds: number;
}

export interface EngineEvents {
  log: LogEntry;
  listening: boolean;
  /** Words as they are heard. `final` once the sentence is complete. */
  transcript: { text: string; final: boolean };
  result: Result;
  /** Something was said, but the speech service did not answer. */
  lost: string;
  problem: string;
}

export interface EngineOptions {
  manifest?: Manifest | undefined;
  /** Change page with the site's own router. Without it, the engine clicks the page's link or loads the address. */
  navigate?: ((path: string) => void) | undefined;
  /** Where the site lives when it is not at the root, such as "/shop". */
  base?: string | undefined;
  lang?: string | undefined;
  /** Use a speech service instead of the browser's own recognition. */
  speech?: ListenerFactory | undefined;
  /** The engine's own UI, which it must not click. */
  own?: Element | undefined;
}

/** What a sentence means here, and how to do it. Nothing happens until `run`. */
interface Decision {
  text: string;
  understood: Omit<LogEntry["understood"], "text">;
  run: () => Result;
}

const LOG_SIZE = 50;
const RESUME = "webdive:listening";
const ORDER = ["first|1st|1|one", "second|2nd|2|two", "third|3rd|3|three", "fourth|4th|4|four"]
  .map((words) => new RegExp(`^(?:(?:the|option|number) )*(?:${words})(?: (?:one|option))?$`));
const YES = /^(yes|yeah|yep|yup|sure|ok|okay|confirm|do it|go ahead|yes please)$/;
/** "Set the name to" and "show me the" have more to come. */
const MORE_TO_COME = /(?:^| )(?:to|the|a|an|in|into|for|with|and|or|my|your|of|on|at|from|as|go|open|show|show me|set|type|write|enter|click|press|select|choose|search|find)$/;
const NO = /^(no|nope|cancel|stop|never mind|nevermind|don't|do not|no thanks)$/;

export class Engine {
  readonly #options: EngineOptions;
  readonly #speech: Listener;
  readonly #forms: Forms;
  /** The latest commands on this page. They stay in memory and are not sent anywhere. */
  readonly log: LogEntry[] = [];
  readonly #listeners = new Map<keyof EngineEvents, Set<(value: never) => void>>();
  #pending: { label: string; run: () => Result } | undefined;
  /** The choices on offer, so "the second one" has a meaning. */
  #offered: Choice[] = [];

  constructor(options: EngineOptions = {}) {
    this.#options = options;
    if (options.own) ignore(options.own);
    this.#forms = new Forms(options.own);
    const listen: ListenerFactory = options.speech ?? ((o) => new Speech(o));
    this.#speech = listen({
      lang: options.lang || document.documentElement.lang || navigator.language,
      hints: () => this.#hints(),
      onPartial: (text) => this.#emit("transcript", { text, final: false }),
      onFinal: (versions) => this.#hear(versions),
      sense: (versions) => this.#sense(versions),
      onLost: () => this.#emit("lost", "I didn't catch that. Say it again"),
      onStop: (problem) => {
        remember(false);
        this.#emit("listening", false);
        if (problem) this.#emit("problem", problem);
      },
    });
    // A page load ends listening, so remember it and carry on where the browser allows that.
    if (this.canListen && remembered()) queueMicrotask(() => this.start());
  }

  get canListen(): boolean {
    return this.#options.speech !== undefined || Speech.supported;
  }

  get listening(): boolean {
    return this.#speech.listening;
  }

  start(): void {
    if (!this.canListen) return this.#emit("problem", "This browser has no voice support. Type instead");
    if (this.listening) return;
    this.#speech.start();
    if (!this.listening) return;
    remember(true);
    this.#emit("listening", true);
  }

  stop(): void {
    this.#pending = undefined;
    this.#speech.stop();
  }

  on<K extends keyof EngineEvents>(event: K, listener: (value: EngineEvents[K]) => void): () => void {
    const set = this.#listeners.get(event) ?? new Set();
    this.#listeners.set(event, set.add(listener));
    return () => void set.delete(listener);
  }

  /** Run a command given as text. */
  run(text: string): Result {
    return this.#handle([text], text);
  }

  /** Answer the question asked by a "confirm" result. */
  confirm(yes: boolean): Result {
    if (!this.#pending) return this.#report({ status: "none", message: "Nothing to confirm" });
    return this.#handle([], yes ? "yes" : "no");
  }

  /** Example phrases for this page. */
  suggestions(): string[] {
    const pages = (this.#options.manifest?.routes ?? []).filter((r) => !r.params.length && r.path !== trimPath(location.pathname)).slice(0, 3);
    return [...pages.map((r) => `Open ${r.title}`), ...(findSearchBox() ? ["Search for …"] : this.#forms.first ? [`Type … in ${this.#forms.first}`] : []), "Scroll down", "Go back"];
  }

  #hints(): string[] {
    const pages = (this.#options.manifest?.routes ?? []).flatMap((r) => [r.title, ...r.synonyms]);
    const names = [...pageElements(this.#options.own).map((e) => e.label), ...pages].filter((name) => name.length > 2 && name.length <= 40);
    return [...new Set(names)].slice(0, 50);
  }

  /** Recognition offers several versions of a sentence: use the first that means something here. */
  #hear(versions: string[]): void {
    const started = performance.now();
    this.#act(versions, this.#choose(versions), started);
  }

  #choose(versions: string[]): Decision {
    if (this.#pending) return this.#decide(versions[0]!);
    return hold(() => {
      let some: Decision | undefined;
      let first: Decision | undefined;
      for (const text of versions) {
        const decision = this.#decide(text);
        const { type } = decision.understood;
        if (type !== "none" && type !== "choices" && type !== "search") return decision;
        if (type !== "none") some ??= decision;
        first ??= decision;
      }
      return (some ?? first)!;
    });
  }

  /** Tells the listener whether to wait for more. Changes nothing. */
  #sense(versions: string[]): Sense {
    if (this.#pending) return YES.test(normalize(versions[0]!)) || NO.test(normalize(versions[0]!)) ? "whole" : "unsure";
    const { understood: { type }, text } = this.#choose(versions);
    if (type === "none") return "part";
    // What someone types or searches for can always go on.
    if (type === "fill" || type === "search" || type === "choices" || type === "blocked") return MORE_TO_COME.test(normalize(text)) ? "part" : "unsure";
    return "whole";
  }

  #handle(heard: string[], text: string): Result {
    const started = performance.now();
    return this.#act(heard, hold(() => this.#decide(text)), started);
  }

  #act(heard: string[], { text, understood, run }: Decision, started: number): Result {
    const milliseconds = performance.now() - started;
    this.#emit("transcript", { text, final: true });
    // Someone may have just said a password, so keep it out of the log.
    if (understood.type === "blocked") return this.#perform(["(hidden)"], { text: "(hidden)", ...understood }, run, milliseconds);
    return this.#perform(heard, { text, ...understood }, run, milliseconds);
  }

  #perform(heard: string[], understood: LogEntry["understood"], run: () => Result, milliseconds: number): Result {
    const page = location.pathname;
    const result = run();
    if (result.choices || understood.type !== "none") this.#offered = result.choices ?? [];
    if (result.choices) {
      result.choices = result.choices.map((c) => ({
        ...c, run: () => this.#perform([], { text: c.label, type: "chosen", ...(c.target && { target: c.target }) }, () => c.run(), 0),
      }));
    }
    const entry: LogEntry = {
      time: new Date().toISOString(), page, heard, understood,
      did: { status: result.status, message: result.message, ...(result.choices && { choices: result.choices.map((c) => c.label) }) },
      milliseconds: Math.round(milliseconds * 10) / 10,
    };
    this.log.push(entry);
    if (this.log.length > LOG_SIZE) this.log.shift();
    this.#emit("log", entry);
    return this.#report(result);
  }

  #emit<K extends keyof EngineEvents>(event: K, value: EngineEvents[K]): void {
    for (const listener of this.#listeners.get(event) ?? []) (listener as (value: EngineEvents[K]) => void)(value);
  }

  #report(result: Result): Result {
    this.#emit("result", result);
    return result;
  }

  #decide(text: string): Decision {
    return { text, ...this.#understand(text) };
  }

  #understand(text: string): Omit<Decision, "text"> {
    if (this.#pending) {
      const answer = normalize(text);
      if (YES.test(answer) || NO.test(answer)) {
        const { run, label } = this.#pending;
        this.#pending = undefined;
        const yes = YES.test(answer);
        return { understood: { type: yes ? "yes" : "no", target: label }, run: yes ? run : () => ({ status: "done", message: "Okay, cancelled" }) };
      }
      this.#pending = undefined; // Anything else is a new command.
    }
    const picked = this.#pick(normalize(text));
    if (picked) return { understood: { type: "chosen", target: picked.target ?? picked.label }, run: () => picked.run() };
    const form = this.#forms.understand(text);
    if (form) {
      const { type, target, run, ask } = form;
      return { understood: { type, ...(target && { target }) }, run: () => this.#ask(ask ?? "", ask !== undefined, run) };
    }
    const found = this.#match(text);
    const why = { words: found.words, considered: found.considered };
    switch (found.type) {
      case "command": return { understood: { type: "command", target: found.command }, run: () => this.#command(found.command) };
      case "search": return { understood: { type: "search", target: found.query }, run: () => this.#search(found.query) };
      case "one": return { understood: { type: found.candidate.kind === "route" ? "page" : "element", target: targetOf(found.candidate), ...why }, run: found.candidate.value as () => Result };
      case "choices": return {
        understood: { type: "choices", ...why },
        run: () => ({
          status: "choices", message: "Did you mean",
          choices: found.candidates.map((c) => ({
            label: c.label, target: targetOf(c), run: c.value as () => Result,
          })),
        }),
      };
      case "none": return { understood: { type: "none", ...why }, run: () => ({ status: "none", message: `I can't find "${text}" here` }) };
    }
  }

  /** "The second one", "the last one", or the name of a choice. */
  #pick(said: string): Choice | undefined {
    const offered = this.#offered;
    if (!offered.length) return undefined;
    if (/^(the )?last( one)?$/.test(said)) return offered.at(-1);
    if (offered.length === 1 && YES.test(said)) return offered[0];
    return offered[ORDER.findIndex((pattern) => pattern.test(said))] ?? offered.find((c) => normalize(c.label) === said);
  }

  #match(text: string) {
    const { candidates, numbered } = this.#candidates();
    return match(text, candidates, numbered, findSearchBox() !== undefined);
  }

  #candidates(): { candidates: Candidate[]; numbered: NumberedPage[] } {
    const routes = this.#options.manifest?.routes ?? [];
    const actions = new Map((this.#options.manifest?.actions ?? []).map((a) => [a.label, a]));
    const candidates: Candidate[] = [];
    const numbered: NumberedPage[] = [];
    const go = (path: string, label: string): Candidate => ({ key: path, kind: "route", label, names: [label], value: () => this.#ask(label, isUnsafePath(path) || isDestructiveLabel(label, true), () => this.#go(path, label)) });

    for (const route of routes) {
      if (!route.params.length) candidates.push({ ...go(route.path, route.title), names: [route.title, ...route.synonyms, ...(route.path === "/" ? ["home page", "main page"] : [])] });
      else if (takesNumber(route)) {
        const names = [route.title, ...route.synonyms, route.path.split("/").filter((s) => s && !s.startsWith(":")).at(-1) ?? ""].filter(Boolean);
        numbered.push({ names, toCandidate: (value) => go(route.path.replace(/:[^/]+$/, value), `${route.title} ${value}`) });
      }
    }

    const base = this.#base;
    const elements = pageElements(this.#options.own);
    const counts = new Map<string, number>();
    for (const e of elements) counts.set(e.label, (counts.get(e.label) ?? 0) + 1);
    elements.forEach((e, index) => {
      const known = actions.get(e.label);
      const full = (counts.get(e.label) ?? 0) > 1 && e.context && e.context !== e.label ? `${e.label}, ${e.context}` : e.label;
      const risky = (known?.destructive && e.path === undefined) || e.element.hasAttribute("data-voice-destructive") || isDestructiveLabel(e.label, e.path !== undefined) || (e.path !== undefined && isUnsafePath(e.path));
      const path = e.path === undefined ? undefined : base && (e.path === base || e.path.startsWith(`${base}/`)) ? e.path.slice(base.length) || "/" : e.path;
      candidates.push({
        key: path ?? `element ${index}`, kind: "element", label: full,
        names: [e.label, ...(e.context ? [`${e.label} ${e.context}`] : []), ...e.synonyms, ...(known?.synonyms ?? [])],
        value: () => this.#ask(full, Boolean(risky), () => this.#click(e, full)),
      });
    });
    return { candidates, numbered };
  }

  get #base(): string {
    return (this.#options.base ?? "").replace(/\/+$/, "");
  }

  #ask(label: string, risky: boolean, run: () => Result): Result {
    if (!risky) return run();
    this.#pending = { label, run };
    return { status: "confirm", message: `${label}?` };
  }

  #go(path: string, label: string): Result {
    const address = this.#base + path;
    if (trimPath(address) === trimPath(location.pathname)) return { status: "done", message: `You're already on ${label}` };
    if (this.#options.navigate) this.#options.navigate(path);
    else {
      // Clicking the site's own link lets its router change page without a reload.
      const link = findLink(trimPath(address));
      if (link) link.click();
      else location.assign(address);
    }
    return { status: "done", message: `Opening ${label}`, effect: "go" };
  }

  #click({ element }: PageElement, label: string): Result {
    if (!element.isConnected) return { status: "none", message: `${label} is no longer on the page` };
    flash(element);
    press(element);
    return element instanceof HTMLAnchorElement ? { status: "done", message: `Opening ${label}`, effect: "go" } : { status: "done", message: label, effect: "press" };
  }

  #search(query: string): Result {
    const box = findSearchBox();
    if (!box) return { status: "none", message: "There is no search box here" };
    flash(box);
    submitSearch(box, query);
    return { status: "done", message: `Searching for ${query}`, effect: "fill" };
  }

  #command(command: Command): Result {
    const done = (message: string, effect: Result["effect"] = "press"): Result => ({ status: "done", message, effect });
    const scroll = (top: number) => (scrollTarget().scrollBy({ top, behavior: "smooth" }));
    switch (command) {
      case "back": history.back(); return done("Going back", "go");
      case "forward": history.forward(); return done("Going forward", "go");
      case "reload": location.reload(); return done("Reloading", "go");
      case "down": scroll(innerHeight * 0.8); return done("Scrolling down");
      case "up": scroll(innerHeight * -0.8); return done("Scrolling up");
      case "top": scroll(-1e7); return done("Going to the top");
      case "bottom": scroll(1e7); return done("Going to the bottom");
      case "stop": this.stop(); return { status: "done", message: "Stopped listening" };
      case "help": return { status: "choices", message: "You can say", choices: this.suggestions().filter((s) => !s.includes("…")).map((label) => ({ label, run: () => this.#decide(label).run() })) };
    }
  }
}

/** Only pages found by number can be spoken. A slug such as "red-shoes" would be a guess. */
function takesNumber(route: Route): boolean {
  const [param] = route.params;
  return route.params.length === 1 && route.path.endsWith(`:${param!.name}`) &&
    (param!.type === "number" || (param!.type === "string" && /(id|no|num|number)$/i.test(param!.name)));
}

/** App layouts often scroll a panel instead of the page. */
function scrollTarget(): Element {
  const page = document.scrollingElement ?? document.documentElement;
  if (page.scrollHeight > page.clientHeight + 1) return page;
  for (let el = document.elementFromPoint(innerWidth / 2, innerHeight / 2); el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
  }
  return page;
}

function remembered(): boolean {
  try {
    return sessionStorage.getItem(RESUME) === "1";
  } catch {
    return false; // Storage can be blocked.
  }
}
function remember(on: boolean): void {
  try {
    if (on) sessionStorage.setItem(RESUME, "1");
    else sessionStorage.removeItem(RESUME);
  } catch {
    // Listening just will not resume after a page load.
  }
}
