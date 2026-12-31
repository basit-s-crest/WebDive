import type { Manifest, Route } from "@webdive/manifest";
import { isDestructiveLabel, isUnsafePath } from "@webdive/manifest/safety";
import { clickableText, findLink, findSearchBox, flash, hold, ignore, isVisible, onScreenFirst, problems, settled, whereabouts, pageCards, pageElements, press, submitSearch, trimPath, type PageElement, closeList, openDropdown } from "./dom.js";
import { match, normalize, targetOf, type Candidate, type Command, type NumberedPage, type Reasoning, similarity, words } from "./match.js";
import { Forms, type FormStep } from "./forms.js";
import { listOf, searchWords } from "./phrases.js";
import { Memory } from "./memory.js";
import { planFor } from "./plan.js";
import { FINISHES, inWords, mayAsk, readAnswer, type Ear, type Assist, type AssistAnswer, type AssistRequest, type AssistStep } from "./assist.js";
import { fieldOf } from "./fields.js";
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
  /** It takes a moment, such as opening a dropdown. This is how it ended. */
  later?: Promise<Result>;
  /** The visitor has to do something by hand, so the message must be seen. */
  notice?: boolean;
  /** The site's server worked this out, for the log. */
  assisted?: boolean;
  /** What was done, for the memory. */
  did?: string;
  /** What it heard, which can be better than the browser's text. */
  heard?: string;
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
  /** Asks the site's server about sentences the rules do not understand. Can also be set later. */
  assist?: Assist | undefined;
  /** Ask it about every sentence, except simple ones such as "scroll down" or the exact name of a button. The rules are the backup. */
  assistFirst?: boolean | undefined;
  /** Lets it hear the sentence too. */
  ear?: Ear | undefined;
  /** The engine's own UI, which it must not click. */
  own?: Element | undefined;
}

/** What a sentence means here, and how to do it. Nothing happens until `run`. */
interface Decision {
  text: string;
  understood: Omit<LogEntry["understood"], "text">;
  run: () => Result;
  /** Clear enough to do without asking the server. */
  sure?: boolean;
  /** Do it now, and let the server correct the spelling afterwards. */
  verify?: boolean;
}

const LOG_SIZE = 50;
/** Longer than this and the visitor has moved on. */
const ASSIST_TIME = 10_000;
const NAME_TIME = 3000;
/** "Create a user called Ann" takes a page, a form and a button. Much more than that is a model going round in circles. */
const MOST_ROUNDS = 6;
/** Certain without help, and too common to wait for. */
const INSTANT = new Set(["yes", "no", "chosen", "command", "blocked", "undo", "field"]);
const RESUME = "webdive:listening";
const ORDER = ["first|1st|1|one", "second|2nd|2|two", "third|3rd|3|three", "fourth|4th|4|four"]
  .map((words) => new RegExp(`^(?:(?:the|option|number) )*(?:${words})(?: (?:one|option))?$`));
const PLACE = [/first|1st|one|1/, /second|2nd|two|2/, /third|3rd|three|3/, /fourth|4th|four|4/, /fifth|5th|five|5/, /sixth|6th|six|6/];
const THING = "(?:option|card|choice|tile|box)";
/** "Select the second option", "option two", "the last one". */
const NTH = new RegExp(`^(?:(?:the|this|that) )*(?:(\\w+) (?:${THING}|one)|${THING} (?:number )?(\\w+))$`);
const NAMED = new RegExp(`^(?:(?:the|this|that) )*(.+?) ${THING}$`);
const CHOOSING = /^(?:(?:please|ok|okay|now|can you|i want(?: to)?|i would like(?: to)?|let's|go with|select|choose|pick|click(?: on)?|press|tap|open|use|take) )*/;
const YES = /^(yes|yeah|yep|yup|sure|ok|okay|confirm|do it|go ahead|yes please)$/;
/** "Set the name to" and "show me the" have more to come. */
const MORE_TO_COME = /(?:^| )(?:to|the|a|an|in|into|for|with|and|or|my|your|of|on|at|from|as|go|open|show|show me|set|type|write|enter|add|fill|is|click|press|select|choose|search|find)$/;
const NO = /^(no|nope|cancel|stop|never mind|nevermind|don't|do not|no thanks)$/;

export class Engine {
  readonly #options: EngineOptions;
  readonly #speech: Listener;
  readonly #forms: Forms;
  /** The latest commands on this page. They stay in memory and are not sent anywhere. */
  readonly log: LogEntry[] = [];
  readonly #listeners = new Map<keyof EngineEvents, Set<(value: never) => void>>();
  /** What was said and done lately, also on the pages before this one. */
  readonly memory = new Memory();
  #pending: { label: string; run: () => Result } | undefined;
  /** The choices on offer, so "the second one" has a meaning. */
  #offered: Choice[] = [];

  assist: Assist | undefined;
  assistFirst: boolean;
  /** Answers are followed in the order of the sentences, so "first name Ann", "last name Lee" can be said in one go. */
  #queue: Promise<unknown> = Promise.resolve();
  /** Changes when what is still being worked out must not happen any more. */
  #epoch = 0;
  #waiting: string[] = [];
  /** Names that are in their field already, while the server looks at the spelling. */
  #verifying = 0;
  #spokeAt = 0;
  #alone = false;
  /** Counts commands, so an answer that comes after the next command is dropped. */
  #turn = 0;
  #versions: string[] = [];
  #actedAt = -Infinity;

  constructor(options: EngineOptions = {}) {
    this.#options = options;
    this.assist = options.assist;
    this.assistFirst = options.assistFirst ?? false;
    if (options.own) ignore(options.own);
    this.#forms = new Forms(options.own);
    const listen: ListenerFactory = options.speech ?? ((o) => new Speech(o));
    this.#speech = listen({
      lang: options.lang || document.documentElement.lang || navigator.language,
      hints: () => this.#hints(),
      onPartial: (text) => {
        this.#spokeAt ||= performance.now();
        this.#emit("transcript", { text, final: false });
      },
      onFinal: (versions) => this.#hear(versions),
      sense: (versions) => this.#sense(versions),
      onLost: () => this.#emit("lost", "I didn't catch that. Say it again"),
      onStop: (problem) => {
        options.ear?.close();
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
    if (this.assistFirst) this.#options.ear?.open();
    this.#emit("listening", true);
  }

  stop(): void {
    this.#turn++;
    this.#epoch++;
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
    this.#versions = versions;
    // The first words are heard a moment after they are said.
    const long = this.#spokeAt ? started - this.#spokeAt + 1500 : 4000;
    this.#spokeAt = 0;
    this.#act(versions, this.#first(this.#choose(versions), versions, long), started);
    this.#versions = [];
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
    if (type === "fill" || type === "field" || type === "search" || type === "choices" || type === "blocked") return MORE_TO_COME.test(normalize(text)) ? "part" : "unsure";
    return "whole";
  }

  #handle(heard: string[], text: string): Result {
    const started = performance.now();
    return this.#act(heard, this.#first(hold(() => this.#decide(text)), [text]), started);
  }

  /** With `assistFirst`, the server decides and the rules only stand by. */
  #first(decision: Decision, versions: string[], long = 0): Decision {
    const { understood: { type, target, considered }, run, sure, verify } = decision;
    if (!this.assist || !this.assistFirst || this.#pending) return decision;
    const text = versions[0] ?? decision.text;
    if (this.#waiting.length && NO.test(normalize(text))) {
      const stopped = this.#waiting.length;
      return { text, understood: { type: "no", target: "what was being done" }, run: () => { this.#epoch++; return { status: "done", message: stopped > 1 ? "Okay, stopped all of it" : "Okay, stopped" }; } };
    }
    const exact = (type === "page" || type === "element") && (considered?.[0]?.score ?? 0) >= 0.97;
    // "Press enter" must not send the form before what was said earlier is in it.
    const sends = type === "submit" || (type === "key" && target === "Enter");
    const early = this.#waiting.length > 0 || (sends && this.#verifying > 0);
    if (sure && early) return this.#inOrder(decision);
    if (verify) return { ...decision, run: () => this.#verified(decision, text, long) };
    if (INSTANT.has(type) || exact || sure) {
      // "Cancel" and leaving the page end what is still being worked out.
      if (type === "no" || type === "undo" || exact || target === "back") this.#epoch++;
      return decision;
    }
    const request = this.#describe(text);
    if (this.#forms.inUse()) request.current = this.#forms.inUse()!;
    if (!mayAsk(text, [...request.fields.map((f) => f.name), ...request.buttons, ...request.pages], performance.now() - this.#actedAt < 20_000, request.current?.waiting, Object.values(request.pagesAbout ?? {}))) return sends && early ? this.#inOrder(decision) : decision;
    request.before.push(...this.#waiting.map((said) => ({ said, did: "being done now" })));
    const epoch = this.#epoch;
    return {
      ...decision, text,
      run: () => {
        this.#waiting.push(text);
        const sound = long ? this.#options.ear?.take(Math.min(long, 15_000)) : undefined;
        const asked = Promise.resolve(sound).catch(() => undefined).then((audio) => this.#asked(audio ? { ...request, audio } : request, ASSIST_TIME)).catch((): AssistAnswer => ({ steps: [], choices: [], failed: true }));
        const later = this.#queue.then(async (): Promise<Result> => {
          const answer = await asked;
          if (epoch !== this.#epoch) return { status: "none", message: "Okay, leaving that" };
          if (answer.failed) {
            // The rules are on their own now: do not ask again.
            this.#alone = true;
            try { return run(); } finally { this.#alone = false; }
          }
          // The server is not told the names in rows, so it can miss a box that the rules did find.
          if (type === "check" && !answer.steps.length && !answer.choices.length && !answer.say) return run();
          const nothing: Result = { status: "none", message: `I can't find "${answer.heard ?? text}" here`, assisted: true };
          return { ...(await this.#follow(answer, answer.heard ?? text, () => epoch === this.#epoch, nothing)), ...(answer.heard && { heard: answer.heard }) };
        }).finally(() => this.#waiting.splice(this.#waiting.indexOf(text), 1));
        this.#queue = later.catch(() => undefined);
        return { status: "done", message: "Thinking", effect: "fill", later };
      },
    };
  }

  /** Waits for what was said before it, and then looks at the page again. */
  #inOrder(decision: Decision): Decision {
    const { text } = decision;
    const epoch = this.#epoch;
    return {
      ...decision,
      run: () => {
        this.#waiting.push(text);
        const later = this.#queue.then((): Result | Promise<Result> => {
          if (epoch !== this.#epoch) return { status: "none", message: "Okay, leaving that" };
          this.#alone = true;
          try {
            const result = hold(() => this.#decide(text)).run();
            return result.later ?? result;
          } finally { this.#alone = false; }
        }).finally(() => this.#waiting.splice(this.#waiting.indexOf(text), 1));
        this.#queue = later.catch(() => undefined);
        return { status: "done", message: "Thinking", effect: "fill", later };
      },
    };
  }

  /** Fills in a name at once. When the server knows a better spelling, that replaces it a moment later. */
  #verified({ understood, run }: Decision, text: string, long: number): Result {
    const request = this.#describe(text);
    const result = run();
    if (result.status !== "done") return result;
    const correct = this.#forms.corrector();
    const epoch = this.#epoch;
    this.#verifying++;
    const sound = long ? this.#options.ear?.take(Math.min(long, 15_000)) : undefined;
    const asked = Promise.resolve(sound).catch(() => undefined).then((audio) => this.#asked(audio ? { ...request, audio } : request, ASSIST_TIME));
    const checked = asked.then(({ steps: [step, ...more], failed }) => {
      if (failed || epoch !== this.#epoch || step?.do !== "fill" || more.length) return;
      const corrected = correct(step.field, step.value);
      // Choices or a question that came up since then stay on screen.
      if (corrected && !this.#pending && !this.#offered.length) this.#perform([], { text, ...understood, type: "assist" }, () => corrected, 0, true);
    }).catch(() => undefined).finally(() => { this.#verifying--; });
    this.#queue = Promise.all([this.#queue, checked]);
    return result;
  }

  #act(heard: string[], { text, understood, run }: Decision, started: number): Result {
    const milliseconds = performance.now() - started;
    this.#turn++;
    this.#emit("transcript", { text, final: true });
    // Someone may have just said a password, so keep it out of the log.
    if (understood.type === "blocked") return this.#perform(["(hidden)"], { text: "(hidden)", ...understood }, run, milliseconds);
    return this.#perform(heard, { text, ...understood }, run, milliseconds);
  }

  #perform(heard: string[], understood: LogEntry["understood"], run: () => Result, milliseconds: number, ended = false): Result {
    const page = location.pathname;
    if (understood.type !== "none" && !ended) this.#forms.forget(); // Naming a field sets it again.
    const result = run();
    if (result.heard) understood = { ...understood, text: result.heard };
    if (result.assisted) understood = { ...understood, type: "assist" };
    if (understood.type !== "none" && result.status !== "none") this.#actedAt = performance.now();
    if (result.later) {
      const failed = (): Result => ({ status: "none", message: "That did not work" });
      void result.later.catch(failed).then((end) => this.#perform(heard, understood, () => end, milliseconds, true));
      return this.#report(result); // Logged once, when it has ended.
    }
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
    this.#remember(entry, result);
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
    const card = this.#card(text);
    if (card) return card;
    const form = this.#forms.understand(text) ?? this.#forms.guess(text, true);
    if (form) return this.#step(form, text);
    const { candidates, numbered } = this.#candidates();
    const canSearch = findSearchBox() !== undefined;
    let found = match(text, candidates, numbered, canSearch);
    if (found.type !== "command" && (found.type !== "one" || (found.considered[0]?.score ?? 0) < 0.97)) {
      const list = this.#forms.maybeList(text);
      if (list) return this.#step(list, text);
    }
    if (found.type === "none" || found.type === "choices") {
      // No button or page fits well, so it may be about a field. Then look at rows and cards too: reading all text is slower.
      const field = this.#forms.guess(text);
      if (field) return this.#step(field, text);
      const more = clickableText(found.words.split(" "), this.#options.own);
      if (more.length) found = match(text, [...candidates, ...this.#toCandidates(more, "text")], numbered, canSearch);
      const answer = found.type === "none" ? this.#forms.answer(text) : undefined;
      if (answer) return this.#step(answer, text);
    }
    const why = { words: found.words, considered: found.considered };
    switch (found.type) {
      case "command": return { understood: { type: "command", target: found.command }, run: () => this.#command(found.command) };
      case "search": {
        const box = findSearchBox();
        // "Search bar" and a pause: the next words are what to look for.
        if (box && isVisible(box) && /^(?:the )?(?:bar|box|field)$/.test(found.query)) return { understood: { type: "field", target: "search" }, run: () => this.#forms.expect(box) };
        const query = searchWords(found.query, box ? fieldOf(box).names : [], [location.pathname, document.querySelector("h1")?.textContent ?? ""]);
        return { understood: { type: "search", target: query }, run: () => this.#searchName(query) };
      }
      case "one": return { understood: { type: found.candidate.kind === "route" ? "page" : "element", target: targetOf(found.candidate), ...why }, run: found.candidate.kind === "route" ? (found.candidate.value as () => Result) : this.#pressing(found.candidate.label, text, found.candidate.value as () => Result) };
      case "choices": {
        const { candidates: near, considered } = found;
        const choose = (): Result => ({
          status: "choices", message: "Did you mean",
          choices: near.map((c) => ({
            label: c.label, target: targetOf(c), run: c.value as () => Result,
          })),
        });
        // "Open project Riverside" is only a little like the page called Projects.
        return { understood: { type: "choices", ...why }, run: () => (considered[0]!.score < 0.8 ? this.#help(text, choose()) : choose()) };
      }
      case "none": return { understood: { type: "none", ...why }, run: () => this.#help(text, { status: "none", message: `I can't find "${text}" here` }) };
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

  /** One of the cards on the page, by its place or its title: "the second option", "the new project option". */
  #card(text: string): Omit<Decision, "text"> | undefined {
    const said = normalize(text).replace(CHOOSING, "").replace(/ please$/, "");
    const nth = NTH.exec(said);
    const named = NAMED.exec(said);
    if (!nth && !named) return undefined;
    const cards = this.#toCandidates(pageCards(this.#options.own), "card");
    if (cards.length < 2) return undefined;
    const place = nth?.[1] ?? nth?.[2] ?? "";
    let found = place === "last" ? cards.at(-1) : cards[PLACE.findIndex((words) => new RegExp(`^(?:${words.source})$`).test(place))];
    if (!found && named) {
      const [best, next] = cards.map((c) => ({ c, score: similarity(words(named[1]!), words(c.names[0]!)) })).sort((a, b) => b.score - a.score);
      if (best!.score >= 0.7 && best!.score - next!.score >= 0.1) found = best!.c;
    }
    return found && { understood: { type: "chosen", target: found.label }, run: found.value as () => Result };
  }

  #step({ type, target, run, ask, sure, verify }: FormStep, text: string): Omit<Decision, "text"> {
    return {
      ...(sure && { sure }),
      ...(verify && { verify }),
      understood: { type, ...(target && { target }) },
      run: () => {
        const result = this.#ask(ask ?? "", ask !== undefined, run);
        // A notice already tells the visitor what to do.
        return type === "none" && result.status === "none" && !result.notice ? this.#help(text, result) : result;
      },
    };
  }

  /** Words that were not for us are not kept, and what was typed by hand is not either. */
  #remember({ understood: { text, type, target }, did: { status } }: LogEntry, result: Result): void {
    if (type === "blocked" || text === "(hidden)" || (type === "none" && !mayAsk(text, [], false))) return;
    const done = result.did ?? [type, target].filter(Boolean).join(" ");
    const end = status === "done" ? "" : status === "confirm" ? " (waiting for yes or no)" : status === "choices" ? " (several fit, waiting for a choice)" : " (did not work)";
    this.memory.add(text, done + end);
  }

  /** What the server needs to know about this page: names only, never what is filled in. */
  #describe(text: string): AssistRequest {
    return hold(() => {
      // Rows can hold people's names, so only send what repeats, such as "Edit".
      const elements = onScreenFirst(pageElements(this.#options.own));
      const counts = new Map<string, number>();
      // The options of an open list can be people, and what may be told is already with its field.
      const listed = openDropdown() !== undefined;
      const fields = this.#forms.describe(this.assistFirst);
      const boxes = new Set(fields.filter((f) => f.kind === "checkbox").map((f) => f.name));
      for (const { label } of elements) counts.set(label, (counts.get(label) ?? 0) + 1);
      const buttons = elements.filter((e) => !(listed && e.element.closest("[role=listbox]"))).filter((e) => !e.element.closest("tr, [role=row], [role=listitem], li") || counts.get(e.label)! > 1 || e.element.closest("nav, [role=menu], [role=tablist]")).filter((e) => !boxes.has(e.label)).map((e) => e.label.slice(0, 80));
      const now = Date.now();
      const cards = pageCards(this.#options.own);
      const wrong = problems(this.#options.own);
      const turns = this.memory.turns;
      const { about, fits, pagesAbout, pages, alike } = planFor(this.#options.manifest?.routes ?? [], this.#here(), text, turns.map((t) => this.#here(t.page)), [...new Set(buttons)].slice(0, 80));
      return {
        text, alsoHeard: this.#versions.filter((v) => v !== text).slice(0, 2),
        page: { path: location.pathname, title: (document.querySelector("h1")?.textContent ?? document.title).trim().slice(0, 80), ...(about && { about }), ...(fits && { fits }), ...whereabouts(this.#options.own), ...(wrong.length && { problems: wrong }) },
        fields, buttons: [...new Set(buttons)].slice(0, 80),
        // Long lists of cards are records, not choices.
        ...(cards.length > 1 && cards.length <= 8 && { cards: cards.map((c) => ({ name: c.label, about: c.about! })) }),
        pages,
        ...(Object.keys(pagesAbout).length && { pagesAbout }),
        ...(alike && { alike }),
        before: turns.map(({ said, did, page, time }) => ({ said, did, ...(page !== location.pathname && { page }), secondsAgo: Math.round((now - time) / 1000) })),
      };
    });
  }

  /** Asks the site's server. Without one, or when it does not know, the answer is `otherwise`. */
  #help(text: string, otherwise: Result): Result {
    if (!this.assist || this.#alone) return otherwise;
    const request = this.#describe(text);
    if (!mayAsk(text, [...request.fields.map((f) => f.name), ...request.buttons, ...request.pages], performance.now() - this.#actedAt < 20_000)) return otherwise;
    const turn = this.#turn;
    const later = this.#asked(request, ASSIST_TIME).then((answer) => this.#follow(answer, text, () => turn === this.#turn, otherwise), () => otherwise);
    return { status: "done", message: "Thinking", effect: "fill", later };
  }

  #asked(request: AssistRequest, time: number) {
    const late = new Promise<never>((_, fail) => setTimeout(() => fail(new Error("too late")), time));
    return Promise.race([Promise.resolve().then(() => this.assist!(request)), late]).then(readAnswer);
  }

  /**
   * Does what the server answered. With `more`, it looks at the page again and asks what is next, until the sentence is done:
   * one plan made in advance would have to guess what the next page looks like.
   */
  async #follow(first: AssistAnswer, text: string, wanted: () => boolean, otherwise: Result): Promise<Result> {
    const done: string[] = [];
    const messages: string[] = [];
    let answer = first;
    for (let round = 1; ; round++) {
      const before = problems(this.#options.own);
      const result = await this.#carryOut(answer, text, wanted, round === 1 ? otherwise : { status: "done", message: "", assisted: true });
      // Nothing left to do is how a task ends.
      if (round > 1 && !answer.steps.length && !answer.choices.length && !answer.say) return this.#soFar(messages, done);
      const part = { ...result, did: [...done, ...(result.did ? [result.did] : [])].join(", ") };
      if (result.status !== "done" || !answer.steps.length) return part;
      done.push(...answer.steps.map(inWords));
      messages.push(result.message);
      const final = answer.steps.at(-1)!;
      const pressed = final.do === "click";
      if (!answer.more && !pressed) return this.#soFar(messages, done);
      const opened = answer.steps.findLast((s) => s.do === "open");
      await settled(opened && "path" in opened ? this.#base + opened.path : undefined, wanted);
      if (!wanted()) return { status: "none", message: "Okay, leaving that" };
      if (!answer.more) {
        // The button was pressed, but did the page accept it?
        const wrong = this.#refused(before, pressed ? final.name : "");
        return wrong.length ? { status: "none", message: wrong[0]!, notice: true, assisted: true, did: `${done.join(", ")}, but the page says: ${wrong.join(", ")}` } : this.#soFar(messages, done);
      }
      if (round === MOST_ROUNDS) return { ...this.#soFar(messages, done), status: "none", message: "That took too many steps. I stopped", notice: true };
      const request = { ...this.#describe(text), alsoHeard: [], task: { done: [...done], round } };
      const next = await this.#asked(request, ASSIST_TIME).catch((): AssistAnswer => ({ steps: [], choices: [], failed: true }));
      if (!wanted()) return { status: "none", message: "Okay, leaving that" };
      if (next.failed) return { ...this.#soFar(messages, done), status: "none", message: "I got part of the way. Say what is next", notice: true };
      const same = JSON.stringify(next.steps) === JSON.stringify(answer.steps) && next.steps.length > 0;
      if (same) return { ...this.#soFar(messages, done), status: "none", message: "That did not get further. I stopped", notice: true };
      answer = next;
    }
  }

  /** What the page says is wrong after a button was pressed. A field that was wrong before and still is counts when the button finishes something. */
  #refused(before: string[], button: string): string[] {
    const fields = FINISHES.test(button) ? problems(this.#options.own, true) : [];
    return problems(this.#options.own).filter((p) => !before.includes(p) || fields.includes(p));
  }

  /** "Save" is pressed at once, so whether the page accepted it is only known a moment later. */
  #pressing(label: string, text: string, press: () => Result): () => Result {
    if (!FINISHES.test(label)) return press;
    return () => {
      const before = problems(this.#options.own);
      const path = location.pathname;
      const turn = this.#turn;
      const result = press();
      const still = () => turn === this.#turn && path === location.pathname;
      if (result.status === "done") void settled(undefined, still).then(() => {
        const wrong = still() ? this.#refused(before, label) : [];
        if (wrong.length) this.#perform([], { text, type: "element", target: label }, () => ({ status: "none", message: wrong[0]!, notice: true, did: `click ${label}, but the page says: ${wrong.join(", ")}` }), 0);
      });
      return result;
    };
  }

  #soFar(messages: string[], done: string[]): Result {
    return { status: "done", message: messages.filter(Boolean).join(", ").slice(0, 200), assisted: true, did: done.join(", ") };
  }

  async #carryOut({ steps, choices, say }: AssistAnswer, text: string, wanted: () => boolean, otherwise: Result): Promise<Result> {
    const dropped: Result = { status: "none", message: "Okay, leaving that" };
    if (!wanted()) return dropped;
    if (choices.length) {
      return { status: "choices", message: "Did you mean", assisted: true, choices: choices.map(({ label, path }) => ({ label, target: path, run: () => this.#ask(label, isUnsafePath(path), () => this.#go(path, label)) })) };
    }
    if (!steps.length) return say ? { status: "none", message: say, notice: true, assisted: true } : otherwise;
    const messages: string[] = [];
    let last: Result | undefined;
    const did = steps.map(inWords).join(", ");
    for (const step of steps) {
      // An earlier step may still be opening a page or a pop-up.
      let run = this.#plan(step, text);
      for (const end = performance.now() + (last ? 2500 : 0); !run && performance.now() < end;) {
        await new Promise((go) => setTimeout(go, 80));
        if (!wanted()) return dropped;
        run = this.#plan(step, text);
      }
      if (!run) return last ? { status: "none", message: `${messages.join(", ")}. I can't find "${"field" in step ? step.field : "name" in step ? step.name : ""}"`, notice: true, assisted: true, did } : otherwise;
      const result = run();
      last = result.later ? await result.later : result;
      // The next step must see what this one changed.
      if (!result.later && step !== steps.at(-1)) await new Promise((go) => setTimeout(go, 30));
      if (!wanted()) return dropped;
      if (last.status !== "done") return { ...last, assisted: true, did };
      messages.push(last.message);
    }
    return { ...last!, message: messages.join(", ").slice(0, 200), assisted: true, did };
  }

  /** How to do one step here. Undefined when the page does not have it. */
  #plan(step: AssistStep, text: string): (() => Result) | undefined {
    return hold(() => {
      switch (step.do) {
        case "fill": return this.#forms.fill(step.field, step.value)?.run;
        case "replace": return this.#forms.replace(step.field, step.from, step.to)?.run;
        case "clear": return this.#forms.clear(step.field)?.run;
        case "search": return findSearchBox() && (() => this.#search(step.value));
        case "open": {
          if ("path" in step) return () => this.#ask(step.label, isUnsafePath(step.path), () => this.#go(step.path, step.label));
          const found = match(`open ${step.name}`, this.#candidates().candidates);
          return found.type === "one" ? (found.candidate.value as () => Result) : undefined;
        }
        case "click": {
          const buttons = pageElements(this.#options.own);
          const known = new Set(buttons.map((b) => b.element));
          // A dropdown that is named without a choice: show what it has.
          const box = this.#forms.box(step.name, text);
          if (box) return box.run;
          const list = buttons.some((b) => b.label === step.name && !b.element.matches("[role=combobox], [aria-haspopup=listbox]")) ? undefined : this.#forms.list(step.name);
          if (list) return list.run;
          const found = match(`click ${step.name}`, this.#toCandidates([...buttons, ...pageCards(this.#options.own).filter((c) => !known.has(c.element))], "element"));
          if (found.type !== "one") return undefined;
          const { label, value } = found.candidate;
          const finishes = FINISHES.exec(label)?.[0];
          const unasked = finishes !== undefined && !new RegExp(`\\b${finishes}`, "i").test(text) && !isDestructiveLabel(label);
          return () => this.#ask(label, unasked, value as () => Result);
        }
      }
    });
  }

  /** Search at once. If the server knows a project or person that sounds the same, search again with the right spelling. */
  #searchName(query: string): Result {
    const result = this.#search(query);
    const kind = listOf([location.pathname]);
    const box = findSearchBox();
    if (!this.assist || this.#alone || !kind || !box || result.status !== "done" || !mayAsk(`search ${query}`, [], true)) return result;
    const turn = this.#turn;
    const request: AssistRequest = { text: query, alsoHeard: [], search: { query, kind }, page: { path: location.pathname, title: "" }, fields: [], buttons: [], pages: [], before: [] };
    const later = this.#asked(request, NAME_TIME).then(({ steps: [step] }) =>
      step?.do === "search" && turn === this.#turn && box.isConnected && box.value === query && normalize(step.value) !== normalize(query) ? { ...this.#search(step.value), assisted: true } : result, () => result);
    return { ...result, later };
  }

  #candidates(): { candidates: Candidate[]; numbered: NumberedPage[] } {
    const routes = this.#options.manifest?.routes ?? [];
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

    candidates.push(...this.#toCandidates(pageElements(this.#options.own), "element"));
    return { candidates, numbered };
  }

  #toCandidates(elements: PageElement[], kind: string): Candidate[] {
    const actions = new Map((this.#options.manifest?.actions ?? []).map((a) => [a.label, a]));
    const base = this.#base;
    const counts = new Map<string, number>();
    for (const e of elements) counts.set(e.label, (counts.get(e.label) ?? 0) + 1);
    return elements.map((e, index): Candidate => {
      const known = actions.get(e.label);
      const full = (counts.get(e.label) ?? 0) > 1 && e.context && e.context !== e.label ? `${e.label}, ${e.context}` : e.label;
      const risky = (known?.destructive && e.path === undefined) || e.element.hasAttribute("data-voice-destructive") || (isDestructiveLabel(e.label, e.path !== undefined) && !justCloses(e)) || (e.path !== undefined && isUnsafePath(e.path));
      const path = e.path === undefined ? undefined : base && (e.path === base || e.path.startsWith(`${base}/`)) ? e.path.slice(base.length) || "/" : e.path;
      return {
        key: path ?? `${kind} ${index}`, kind: "element", label: full,
        names: [e.label, ...e.synonyms, ...(known?.synonyms ?? [])], ...(e.context && { within: e.context }),
        value: () => this.#ask(full, Boolean(risky), () => this.#click(e, full)),
      };
    });
  }

  /** An address as the site map writes it. */
  #here(path = location.pathname): string {
    const base = this.#base;
    return trimPath(base && path.startsWith(`${base}/`) ? path.slice(base.length) : path);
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
    closeList();
    const address = this.#base + path;
    if (trimPath(address) === trimPath(location.pathname)) return { status: "done", message: `You're already on ${label}` };
    if (this.#options.navigate) this.#options.navigate(path);
    // A site can change page with its own router: listen for this and call preventDefault().
    else if (!dispatchEvent(new CustomEvent("webdive:navigate", { detail: { path: address }, cancelable: true }))) { /* The site did it. */ }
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
    closeList(element);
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

/** "Cancel" in a pop-up only closes it. Anywhere else it could cancel an order. */
const justCloses = ({ element, label }: PageElement) => /^cancel$/i.test(label) && element.closest("dialog, [role=dialog], [aria-modal=true]") !== null;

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
