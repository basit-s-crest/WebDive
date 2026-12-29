// Turns words into a decision. No DOM and no network here, so it is fast and easy to test.
import { soundOf } from "./sound.js";

export type Command = "back" | "forward" | "reload" | "up" | "down" | "top" | "bottom" | "stop" | "help";

export interface Candidate<T = unknown> {
  /** Where it is, such as the row of a table. It only counts together with its own name: "Riverside" is not "Edit Riverside". */
  within?: string;
  /** Candidates with the same key lead to the same place, so they never compete. */
  key: string;
  kind: "route" | "element";
  label: string;
  names: string[];
  value: T;
}

/** A page such as /products/:id that needs a number from the visitor. */
export interface NumberedPage {
  names: string[];
  toCandidate(value: string): Candidate;
}

/** How a decision was made, for the log. */
export interface Reasoning {
  /** The words left after removing politeness and the verb. */
  words: string;
  /** The best few options with their scores, from 0 to 1. */
  considered: { label: string; target: string; score: number }[];
}

export type Match =
  | { type: "command"; command: Command }
  | { type: "search"; query: string }
  | { type: "one"; candidate: Candidate }
  | { type: "choices"; candidates: Candidate[] }
  | { type: "none" };

const COMMANDS: [Command, RegExp][] = [
  ["back", /^(go |move )?back$|^(go to )?(the )?previous page$/],
  ["forward", /^(go |move )?forward$/],
  ["reload", /^(reload|refresh)( the| this)?( page)?$/],
  ["top", /^(scroll |go |back )?(up )?to (the )?(top|start)( of (the |this )?page)?$/],
  ["bottom", /^(scroll |go )?(down )?to (the )?(bottom|end)( of (the |this )?page)?$/],
  ["up", /^(scroll|page|move) up$/],
  ["down", /^(scroll|page|move)( down)?$/],
  ["stop", /^(stop|stop listening|be quiet|turn off|go to sleep)$/],
  ["help", /^(help|help me|what can (i|you) (say|do))$/],
];
const POLITE = /^(?:(?:ok|okay|hey|hi|please|now|just|only|and|so|um|uh|can you|could you|would you|will you|i want to|i would like to|i'd like to|i need to|let's|lets|let us) )+/;
const GO = /^(?:go (?:over |back )?(?:to|on)|open(?: up)?|navigate to|take me (?:back )?to|bring me to|bring up|show(?: me)?|visit|view|see|jump to|head to|switch to|get me to|where is|where are|i want|find|read) /;
const HOME = /^(?:go|take me|bring me|get me)(?: back)? home$/;
const PRESS = /^(?:click(?: on)?|press(?: on)?|tap(?: on)?|select|choose|hit|push|toggle) /;
const SEARCH = /^(?:search(?: for)?|look for|look up|find(?: me)?) (?:an? )?(.+)$/;
/** Words that nearly always mean a button. "Click close" must not open a page called "Calls". */
const BUTTON = /^(?:close|cancel|save|apply|done|next|previous|add|edit|delete|remove|send|submit|more|menu|filter|filters|clear|reset|continue|confirm)$/;
const FILLER = new Set(["the", "a", "an", "my", "your", "our", "this", "that", "to", "on", "of", "for", "page", "section", "screen", "tab", "button", "link", "number", "no", "us", "me"]);

const SMALL = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");

/** Drop "can you", "please" and the like around a command. */
export const withoutPoliteness = (text: string) =>
  text.replace(new RegExp(POLITE.source, "i"), "").replace(/ (?:please|now|for me|thanks|thank you)$/i, "").trim();

export function normalize(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, (mark) => (/[\u0300-\u036f]/.test(mark) ? "" : mark)).normalize("NFC")
    .toLowerCase().replace(/&/g, " and ").replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/[^\p{L}\p{M}\p{N}']+/gu, " ").trim();
}

/** Write number words as digits: "forty two" is 42, and "four five one" read out digit by digit is 451. */
export function digits(text: string): string {
  const out: string[] = [];
  let total = 0;
  let part = 0;
  let last: "" | "unit" | "ten" | "scale" = "";
  let spelled = "";
  const flush = () => {
    if (last) out.push(spelled.length > 1 ? spelled : String(total + part));
    total = part = 0;
    last = spelled = "";
  };
  for (const word of text.split(" ")) {
    const unit = SMALL.indexOf(word);
    const ten = TENS.indexOf(word);
    if (unit >= 0) {
      if (last === "unit" && spelled && unit < 10) spelled += unit;
      else {
        if (last === "unit" || (last === "ten" && (unit === 0 || unit > 9))) flush();
        spelled = last === "" && unit < 10 ? String(unit) : "";
        part += unit;
      }
      last = "unit";
    } else if (ten >= 0) {
      if (last === "unit" || last === "ten") flush();
      part += (ten + 2) * 10;
      last = "ten";
    } else if (word === "hundred" && last === "unit" && spelled.length < 2) {
      part *= 100;
      [last, spelled] = ["scale", ""];
    } else if (word === "thousand" && last && spelled.length < 2) {
      total += part * 1000;
      part = 0;
      [last, spelled] = ["scale", ""];
    } else if (!(word === "and" && last === "scale")) {
      flush();
      out.push(word);
    }
  }
  flush();
  return out.join(" ");
}

/** Names repeat with every command, so split each one only once. */
const known = new Map<string, string[]>();
export const words = (text: string) => {
  let result = known.get(text);
  if (!result) {
    if (known.size > 50_000) known.clear(); // A page can have thousands of names.
    known.set(text, (result = split(text)));
  }
  return result;
};
const split = (text: string) => {
  const all = digits(normalize(text).replace(/'/g, "")).split(" ").filter(Boolean);
  const useful = all.filter((w) => !FILLER.has(w));
  return useful.length ? useful : all;
};

const row = new Uint16Array(256);
/** How many letters differ. Gives up above `most`, since the exact number no longer matters. */
function editDistance(a: string, b: string, most: number): number {
  if (b.length >= row.length) return Infinity;
  for (let j = 0; j <= b.length; j++) row[j] = j;
  for (let i = 1; i <= a.length; i++) {
    let corner = row[0]!;
    let least = (row[0] = i);
    for (let j = 1; j <= b.length; j++) {
      const above = row[j]!;
      const here = Math.min(above + 1, row[j - 1]! + 1, corner + (a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1));
      row[j] = here;
      corner = above;
      if (here < least) least = here;
    }
    if (least > most) return Infinity;
  }
  return row[b.length]!;
}

/** The same few words are compared for every link on a page. */
const compared = new Map<string, Map<string, number>>();
function alike(a: string, b: string, least = 0.6): number {
  if (a === b) return 1;
  // Too different in length to score enough, whatever the letters.
  if (Math.min(a.length, b.length) < least * Math.max(a.length, b.length) && Math.abs(a.length - b.length) > 1) return 0;
  let scores = compared.get(a);
  if (!scores) {
    if (compared.size > 200) compared.clear();
    compared.set(a, (scores = new Map()));
  }
  let score = scores.get(b);
  if (score === undefined) {
    if (scores.size > 20_000) scores.clear();
    scores.set(b, (score = compare(a, b)));
  }
  return score >= least ? score : 0;
}

function compare(a: string, b: string): number {
  if (/\d/.test(a + b)) return 0; // 41 is not nearly 42.
  if (a + "s" === b || b + "s" === a) return 0.97;
  const size = Math.max(a.length, b.length);
  const letters = 1 - editDistance(a, b, size * 0.6) / size;
  return Math.max(0, letters, letters >= 0.4 ? soundsLike(soundOf(a), soundOf(b)) : 0);
}

/** Same sound: enough to act on after "open", but not when someone may just be talking. */
const SAME_SOUND = 0.87;
/** Nearly the same sound: only enough to offer it as a choice. */
const NEAR_SOUND = 0.72;

function soundsLike(a: string, b: string): number {
  // Short codes fit too many words: "cat", "code" and "god" are nearly one sound.
  if (Math.min(a.length, b.length) < 3) return 0;
  if (a === b) return SAME_SOUND;
  return 1 - editDistance(a, b, Infinity) / Math.max(a.length, b.length) >= 0.7 ? NEAR_SOUND : 0;
}

/** 0 to 1: how well the spoken words and the name cover each other, in any order. */
export function similarity(spoken: string[], name: string[]): number {
  if (!spoken.length || !name.length) return 0;
  const joined = alike(spoken.join(""), name.join(""), 0.8); // "check out" and "checkout"
  const left = [...name];
  let sum = 0;
  let size = 0;
  for (const word of spoken) {
    let best = 0;
    let at = -1;
    left.forEach((other, i) => {
      const score = alike(word, other);
      if (score > best) [best, at] = [score, i];
    });
    if (at >= 0) left.splice(at, 1);
    sum += best * word.length * 2;
    size += word.length;
  }
  for (const word of name) size += word.length;
  return Math.max(joined, Math.min(1, sum / size));
}

/** "f a q" is "faq", and "prior spelled p r y o r" is "pryor". */
const joinSpelled = (text: string) =>
  text.replace(/(?:[^ ]+ (?:spelled|spelt)(?: as| out)? )?(?<![^ ])[a-z](?: [a-z]){2,}(?![^ ])/g, (run) => run.replace(/^.* (?:spelled|spelt)(?: as| out)? /, "").replace(/ /g, ""));
/** Numbers that are often heard as another word: "product to". */
const HEARD_AS: Record<string, string> = { to: "2", too: "2", for: "4", ate: "8", won: "1" };

const SURE = 0.8;
/** Without a verb such as "open", people may just be talking, so ask for more. */
const SURE_WITHOUT_VERB = 0.88;
const MAYBE = 0.55;
const CLEAR_LEAD = 0.06;

/** What an option leads to: an address, or the name of something on the page. */
export const targetOf = (candidate: Candidate) => (candidate.key.startsWith("/") ? candidate.key : candidate.label);

export function match(text: string, candidates: Candidate[], numbered: NumberedPage[] = [], canSearch = true): Match & Reasoning {
  const reasoning: Reasoning = { words: "", considered: [] };
  return { ...decide(text, candidates, numbered, canSearch, reasoning), ...reasoning };
}

function decide(text: string, candidates: Candidate[], numbered: NumberedPage[], canSearch: boolean, reasoning: Reasoning): Match {
  let said = normalize(text).replace(/'(?=s\b)/g, "'");
  said = joinSpelled(withoutPoliteness(said));
  said = said.replace(/\bhomepage\b/g, "home page").replace(HOME, "go to home");
  if (!said) return { type: "none" };
  for (const [command, pattern] of COMMANDS) if (pattern.test(said)) return { type: "command", command };

  const press = PRESS.test(said);
  const go = !press && GO.test(said);
  const wanted = words(said.replace(press ? PRESS : GO, ""));
  reasoning.words = wanted.join(" ");
  // The verb can be part of the name, as in a button called "Open menu".
  const whole = go || press ? words(said) : wanted;

  const pool = [...candidates];
  const misheard = go ? HEARD_AS[said.split(" ").at(-1)!] : undefined;
  const number = misheard ?? wanted.at(-1);
  const before = misheard ? words(said.replace(GO, "").replace(/ [^ ]+$/, "")) : wanted.slice(0, -1);
  if (!press && number && /^\d+$/.test(number) && before.length) {
    for (const page of numbered) {
      const score = Math.max(0, ...page.names.map((n) => similarity(before, words(n))));
      // A misheard number competes with the plain page: "open products to" is a guess, so ask.
      if (score >= SURE) pool.push({ ...page.toCandidate(number), names: [wanted.join(" ")] });
    }
  }

  const best = new Map<string, { candidate: Candidate; score: number }>();
  for (const candidate of pool) {
    const names = candidate.names.map(words);
    const own = candidate.within ? words(candidate.names[0]!) : [];
    if (own.some((word) => wanted.some((w) => similarity([w], [word]) >= SURE))) names.push(words(`${candidate.names[0]} ${candidate.within}`));
    let score = Math.max(0, ...names.map((name) => similarity(wanted, name)));
    // "Click increase quantity" is enough for "Increase quantity of Earl Grey Tea", unless another name starts the same.
    if (press && candidate.kind === "element" && wanted.length > 1 && names.some((name) => wanted.every((word, i) => name[i] === word))) score = Math.max(score, SURE);
    // "Open" suggests a page and "click" something on this page. This only settles ties.
    if (whole !== wanted && names.some((name) => similarity(whole, name) === 1)) score = 1 + CLEAR_LEAD;
    else if ((go && candidate.kind === "element") || (press && candidate.kind === "route")) score -= CLEAR_LEAD;
    if (press && candidate.kind === "route" && score < 0.9 && BUTTON.test(reasoning.words)) score = 0;
    const before = best.get(candidate.key);
    if (!before || score > before.score) best.set(candidate.key, { candidate, score });
  }
  const sorted = [...best.values()].sort((a, b) => b.score - a.score);
  reasoning.considered = sorted.slice(0, 5).filter((r) => r.score > 0)
    .map(({ candidate, score }) => ({ label: candidate.label, target: targetOf(candidate), score: Math.round(score * 100) / 100 }));
  const ranked = sorted.filter((r) => r.score >= MAYBE);
  const [first, second] = ranked;

  const search = SEARCH.exec(said)?.[1];
  const explicit = /^(search|look)/.test(said);
  if (search && canSearch && (explicit || !first || first.score < SURE)) return { type: "search", query: search };

  if (!first) return { type: "none" };
  const clear = !second || first.score - second.score >= CLEAR_LEAD || (!go && !press && first.candidate.kind !== second.candidate.kind);
  if (first.score >= (go || press ? SURE - CLEAR_LEAD * Number(press && first.candidate.kind === "route") : SURE_WITHOUT_VERB) && clear) {
    return { type: "one", candidate: first.candidate };
  }
  // Loosely related words with no verb are probably conversation, so stay out of the way.
  if (!go && !press && first.score < SURE) return { type: "none" };
  return { type: "choices", candidates: ranked.slice(0, 3).map((r) => r.candidate) };
}
