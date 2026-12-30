// Optional help from the site's own server: for sentences the rules do not understand, or for all but the simplest ones.
// The server only answers with steps from a fixed list. The engine checks each one and asks before risky ones.
import { SECRET } from "./fields.js";

export interface AssistRequest {
  text: string;
  /** Other versions the browser heard. */
  alsoHeard: string[];
  /** Set when a search was just done here: the server may know the right spelling of the name. */
  search?: { query: string; kind: string };
  page: { path: string; title: string; /** What this page is for and what it has, from the site map: also what is behind a menu or tab now. */ about?: string; /** Buttons here that fit the words at least as well as any other page does. Prefer them, unless another page was named. */ fits?: string[]; /** The pop-up in front, the open tab, the step of a wizard. */ dialog?: string; tab?: string; step?: string; /** What the page says is wrong. */ problems?: string[] };
  /** Set when an earlier answer had `more`: what was done for this sentence so far. The page is as it is now. */
  task?: { done: string[]; round: number };
  /** What was typed by hand is never sent, and secret fields are left out. */
  fields: { name: string; kind: string; options?: string[]; /** Only when voice wrote it. */ value?: string }[];
  /** The field in use. Its value is only there when voice wrote it. */
  current?: { field: string; value?: string; /** It was just named, so its value comes next. */ waiting?: boolean };
  /** The sentence itself, as WAV in base64. Speech to text often gets names and spelled letters wrong. */
  audio?: string;
  buttons: string[];
  /** Choices drawn as cards, in the order of the page, so that "the second option" has a meaning. */
  cards?: { name: string; about: string }[];
  /** All pages, the ones that fit the sentence first. */
  pages: string[];
  /** What the pages that fit are for and what they have, by name, when the site map says so. When none fits: what all pages are for. */
  pagesAbout?: Record<string, string>;
  /** Pages that fit the words equally well, and better than the open page and the rest. Then ask which one, unless the sentence settles it. */
  alike?: string[];
  /** The latest commands, oldest first, so that "it", "again" and "the same for last name" have a meaning. */
  before: { said: string; did: string; /** Only when it was another page. */ page?: string; secondsAgo?: number }[];
}

export type AssistStep =
  | { do: "fill"; field: string; value: string }
  /** Changes part of what is in a field, without the server having to know it. An empty `to` removes it. */
  | { do: "replace"; field: string; from: string; to: string }
  | { do: "clear"; field: string }
  | { do: "click"; name: string }
  | { do: "open"; name: string }
  | { do: "open"; path: string; label: string }
  | { do: "search"; value: string };

export interface AssistAnswer {
  steps: AssistStep[];
  /** Pages to choose from when the name fits several. */
  choices: { label: string; path: string }[];
  /** Something the visitor should know, such as what is missing. */
  say?: string;
  /** What was really said, when the server could hear it better. */
  heard?: string;
  /** These steps only get part of the way: do them, look at the page again, and ask what is next. */
  more?: boolean;
  /** The server could not tell, so the rules decide. */
  failed?: boolean;
}

/** Keeps the last seconds of sound. */
export interface Ear {
  open(): void;
  close(): void;
  take(milliseconds: number): Promise<string | undefined>;
}

export type Assist = (request: AssistRequest) => Promise<unknown>;

const text = (value: unknown, most = 500): value is string => typeof value === "string" && value.trim() !== "" && value.length <= most;
/** An address on this site, and nothing else. */
export const isLocalPath = (value: unknown): value is string => text(value) && /^\/(?![/\\])[^\\\s]*$/.test(value);
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter((v) => typeof v === "object" && v !== null) : []);

/** Keeps only what is allowed. The answer comes from outside, so nothing in it is trusted. */
export function readAnswer(answer: unknown): AssistAnswer {
  const { steps, choices, say, heard, failed, more } = (typeof answer === "object" && answer !== null ? answer : {}) as Record<string, unknown>;
  return {
    steps: list(steps).slice(0, 12).flatMap((s): AssistStep[] => {
      if (s["do"] === "fill" && text(s["field"], 100) && text(s["value"], 5000)) return [{ do: "fill", field: s["field"], value: s["value"] }];
      if (s["do"] === "replace" && text(s["field"], 100) && text(s["from"], 500) && typeof s["to"] === "string" && s["to"].length <= 500) return [{ do: "replace", field: s["field"], from: s["from"], to: s["to"] }];
      if (s["do"] === "clear" && text(s["field"], 100)) return [{ do: "clear", field: s["field"] }];
      if (s["do"] === "click" && text(s["name"], 100)) return [{ do: "click", name: s["name"] }];
      if (s["do"] === "open" && isLocalPath(s["path"])) return [{ do: "open", path: s["path"], label: text(s["label"], 100) ? s["label"] : s["path"] }];
      if (s["do"] === "open" && text(s["name"], 100)) return [{ do: "open", name: s["name"] }];
      if (s["do"] === "search" && text(s["value"], 200)) return [{ do: "search", value: s["value"] }];
      return [];
    }),
    choices: list(choices).slice(0, 4).flatMap((c) => (text(c["label"], 100) && isLocalPath(c["path"]) ? [{ label: c["label"], path: c["path"] }] : [])),
    ...(text(say, 200) && { say }),
    ...(text(heard, 1000) && { heard }),
    ...(failed === true && { failed }),
    ...(more === true && { more }),
  };
}

const ACTION = /\b(?:open|show|take|go|bring|search|find|look|type|write|enter|add|put|insert|set|fill|change|update|click|press|tap|select|choose|pick|tick|untick|uncheck|unselect|deselect|remove|delete|erase|clear|replace|correct|ask|create|make|new|edit|save|send|submit|filter|sort|turn|switch|enable|disable|close|cancel|start|use|again|repeat|same)\b/i;
/** "Where do I see who opened my emails": a question that a page can answer. */
const ASKING = /^(?:(?:please|ok|okay|and|so|hey) )*(?:where|which page|how (?:do|can|to)|who|i (?:want|need|would like)|let me|can i)\b/i;
const CARD = /(?:\d[ -]?){13,}/;

/** The microphone also hears people talking to each other, and that must stay on this device. */
export function mayAsk(said: string, names: string[], justActed: boolean, waiting = false, about: string[] = []): boolean {
  const count = said.trim().split(/\s+/).length;
  if ((count < 2 && !waiting && !/^(?:again|repeat)\W*$/i.test(said.trim())) || count > 80 || SECRET.test(said) || /\bpin\b/i.test(said) || CARD.test(said)) return false;
  if (justActed || waiting || ACTION.test(said)) return true;
  const known = new Set([...names, ...(ASKING.test(said.trim()) ? about : [])].flatMap((name) => name.toLowerCase().split(/[^\p{L}]+/u)).filter((word) => word.length > 3));
  return said.toLowerCase().split(/[^\p{L}]+/u).some((word) => known.has(word));
}

/** One step in a few words, for the memory. */
export const inWords = (s: AssistStep): string =>
  s.do === "fill" ? `fill ${s.field} = ${s.value}` : s.do === "replace" ? `replace "${s.from}" with "${s.to}" in ${s.field}` : s.do === "clear" ? `clear ${s.field}` :
    s.do === "search" ? `search ${s.value}` : s.do === "click" ? `click ${s.name}` : `open ${"label" in s ? s.label : s.name}`;

/** Buttons that finish something. An answer may press these only if the visitor said so, or says yes. */
export const FINISHES = /\b(?:send|submit|save|create|invite|share|publish|post|approve|reject|pay|buy|order|book|confirm|apply|upload|import|sync|start|call|email)\b/i;
