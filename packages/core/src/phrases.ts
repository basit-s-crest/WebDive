// Finds the page's own field names inside a sentence, so people can say it their own way:
// "in first name add John", "first name is John", "add John to first name", "first name John last name Smith".
import { named } from "./named.js";
import { withoutPoliteness } from "./match.js";

export interface Part<T> { fields: T[]; value: string }
export interface Spotted<T> { parts: Part<T>[]; /** The sentence is clearly about a field, and not a page or a button. */ sure: boolean }

const VERB = /^(?:fill(?: in| out| up)?|enter|type(?: in)?|write|put|add|insert|give|keep|set|change|update|select|choose|pick|mention|use|make) /i;
const LEAD = /^(?:(?:in|into|inside|for|under|on|at|the|my|your|his|her|their|this) )+/i;
const INTO = /^(?:in|into|inside|under) /i;
const BOX = /^(?:field|box|input|bar|column|text ?box)(?: |$)/i;
/** What people say between the name and the value. "Add" is often heard as "and". */
const LINK = /^(?:(?:is|as|to|with|and|add|type|enter|write|put|fill(?: in)?|select|choose|pick|set|keep|insert|use|should be|will be|equals|equal to|make it)(?: |$))+/i;
/** A name does not end with one of these, so they belong to what follows. */
const LOOSE_END = /^(?:a|an|the|my|your|to|of|on|for|this|that|in|is|me)$/i;
const LONGEST_NAME = 6;

type Item = { names: string[] };

/** The longest and best fitting name that starts at this word. */
function nameAt<T extends Item>(tokens: string[], at: number, fields: T[], least: number): { fields: T[]; end: number; score: number } | undefined {
  let best: { fields: T[]; end: number; score: number } | undefined;
  for (let end = at + 1; end <= Math.min(tokens.length, at + LONGEST_NAME); end++) {
    // "Vacant no" is an answer, "mobile no 98765" is a name.
    if (LOOSE_END.test(tokens[end - 1]!) || (end === tokens.length && /^no$/i.test(tokens[end - 1]!))) continue;
    const { items, score } = named(fields, tokens.slice(at, end).join(" "), least);
    if (items.length && score >= (best?.score ?? 0)) best = { fields: items, end, score };
  }
  return best;
}

export function spot<T extends Item>(text: string, all: T[], oneOnly: (field: T) => boolean = () => false): Spotted<T> | undefined {
  // Long hints such as "Search by name, email or phone" would answer to every word in them.
  const fields = all.map((field) => ({ field, names: field.names.filter((name) => name.split(" ").length < 6) }));
  const said = withoutPoliteness(text.trim().replace(/[.?!,]+$/, "")).replace(/[,:;](?= )/g, "");
  const verb = VERB.exec(said)?.[0] ?? "";
  const start = said.slice(verb.length);
  const lead = LEAD.exec(start)?.[0] ?? "";
  const tokens = start.slice(lead.length).split(/\s+/).filter(Boolean);
  const cue = verb !== "" || INTO.test(lead);

  // The value comes first: "add John to first name", "John in first name".
  const from = said.slice(verb.length);
  let best: { part: Part<T>; score: number } | undefined;
  for (const m of from.matchAll(verb ? /(?<= )(?:in|into|to|under|inside|as|for|on)(?= )/gi : /(?<= )(?:in|into)(?= )/gi)) {
    const { items, score } = named(fields, from.slice(m.index + m[0].length).replace(/ (?:field|box|input|bar|column)$/i, ""), verb ? 0.8 : 0.9);
    if (items.length && score > (best?.score ?? 0)) best = { part: { fields: items.map((f) => f.field), value: from.slice(0, m.index).trim() }, score };
  }

  const first = nameAt(tokens, 0, fields, cue ? 0.8 : 0.9);
  // "Add John to first name" is a better fit for its end than for its start.
  if (first && first.score >= (best?.score ?? 0)) {
    const parts: Part<T>[] = [];
    let linked = false;
    let name: typeof first | undefined = first;
    while (name) {
      let rest = tokens.slice(name.end).join(" ").replace(BOX, "");
      const link = LINK.exec(rest)?.[0] ?? "";
      linked ||= link !== "";
      rest = rest.slice(link.length);
      const from = tokens.length - rest.split(" ").filter(Boolean).length;
      let next: typeof first | undefined;
      let until = tokens.length;
      // More fields can follow, except after a message, where any word can be part of the text.
      if (!name.fields.some((f) => oneOnly(f.field))) {
        for (let at = from + 1; at < tokens.length - 1 && !next; at++) {
          const found = nameAt(tokens, at, fields, 0.97);
          if (found && found.end < tokens.length && !found.fields.some((f) => parts.some((p) => p.fields.includes(f.field)) || name!.fields.includes(f))) [next, until] = [found, at];
        }
      }
      const value = tokens.slice(from, until).join(" ").replace(next ? /(?: (?:and|the|my|in|into))+$/i : /$^/, "");
      parts.push({ fields: name.fields.map((f) => f.field), value });
      name = next;
    }
    // "Notes are due on Monday" is someone talking, not filling in Notes.
    const talk = !cue && !linked && first.end === 1 && parts.length === 1 && parts[0]!.value.split(" ").length > 4;
    if (!talk) return { parts, sure: first.score >= 0.95 && parts[0]!.value !== "" && cue && !/^add /i.test(verb) };
  }

  return best && { parts: [best.part], sure: false };
}

/** The field someone asked for when no field has that name. */
export const missing = (text: string) => /^(?:in|into|inside) (?:the |my )?(.+?) (?:field |box )?(?:add|type|enter|write|put|fill|select|choose|insert) .+/i.exec(withoutPoliteness(text))?.[1];

/** "My name is John" in a name field is only "John". */
export const withoutName = (value: string, names: string[]) =>
  names.some((name) => /\bname\b/i.test(name)) ? value.replace(/^(?:(?:my|the|his|her|their) )?(?:first |last |full )?name (?:is |as )?(?=\S)/i, "") : value;

const RECORD = /^(?:project|user|person|customer|client|deal|organization|organisation|company|contact|lead|member|employee|product|order|invoice|ticket|task|file|document|account|vendor|supplier|property|portfolio|event|post|article|page|record|item|patient|student|campaign|template|report)$/;
const COMMON = /^(?:search|find|type|here|by|or|and|all|for|the|to|in|of|a|an|enter|input|only|local|box|bar|with|query)$/;
const one = (word: string) => (word === "people" ? "person" : word.replace(/ies$/, "y").replace(/([^s])s$/, "$1"));
const parts = (text: string) => text.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^\p{L}]+/u).filter(Boolean).map(one);

/** What this page is a list of, such as "project". */
export const listOf = (page: string[]): string | undefined => page.flatMap(parts).find((word) => RECORD.test(word));

/** "Project Riverside" on a list of projects is only "Riverside". `box` is what the search box says, `page` what the page is about. */
export function searchWords(query: string, box: string[], page: string[]): string {
  const kinds = new Set([...box.flatMap(parts).filter((w) => !COMMON.test(w)), ...page.flatMap(parts).filter((w) => RECORD.test(w))]);
  const said = query.split(" ");
  let at = /^(?:the|a|an|my|any|all)$/.test(said[0]!) ? 1 : 0;
  if (said[at] && kinds.has(one(said[at]!))) {
    at++;
    while (/^(?:name|named|called|titled|is|for|with|by)$/.test(said[at] ?? "")) at++;
    if (at < said.length) return said.slice(at).join(" ");
  }
  if (said.length > 1 && kinds.has(one(said.at(-1)!))) {
    const rest = said.slice(0, -1).join(" ");
    if (!/^(?:the|a|an|my|any|all)$/.test(rest)) return rest;
  }
  return query;
}
