// Understands spoken form filling and key presses. No DOM here, so it is easy to test.
import { digits, normalize, withoutPoliteness } from "./match.js";

export type Key = "Enter" | "Escape" | "Tab" | "Space" | "Backspace" | "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

interface Pair { value: string; field: string }

export type Input =
  /** `loose` pairs are a last resort: "in" is often heard as "and". `pairs` are all the ways to split the sentence. The page decides which one names a real field. */
  | { kind: "fill"; pairs: Pair[]; replace: boolean; loose?: Pair[]; whole?: string; sure: boolean }
  | { kind: "choose"; pairs: Pair[]; value: string }
  | { kind: "check"; on: boolean; name: string }
  | { kind: "clear"; field?: string }
  | { kind: "focus"; field: string }
  | { kind: "move"; by: 1 | -1 }
  | { kind: "key"; key: Key }
  | { kind: "submit" }
  | { kind: "undo" };

const KEYS: Record<string, Key> = {
  enter: "Enter", return: "Enter", escape: "Escape", esc: "Escape", tab: "Tab", space: "Space", "space bar": "Space", spacebar: "Space", backspace: "Backspace",
  up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight",
};
const FIELD_WORD = / (?:field|box|bar|input|text box|textbox|text field)$/i;

export function parseInput(text: string): Input | undefined {
  // Keep capitals and punctuation, because they may be part of what the visitor wants to type.
  // A pause after the first word comes back as "Type. Hello".
  const said = withoutPoliteness(text.trim().replace(/[.?!,]+$/, "")).replace(/^(type|write|enter|dictate|set|choose|select)[.,:;]\s+/i, "$1 ");
  const plain = normalize(said);

  if (/^undo(?: that| it| this)?$/.test(plain)) return { kind: "undo" };
  if (/^submit(?: (?:it|this|the|form|this form|the form))?$/.test(plain)) return { kind: "submit" };
  const move = /^(?:go to (?:the )?)?(next|previous) (?:field|box|input)$/.exec(plain);
  if (move) return { kind: "move", by: move[1] === "next" ? 1 : -1 };
  const key = /^(?:press|hit)(?: the)? (?:(?:arrow )?(up|down|left|right)(?: arrow)?|(.+?))(?: key)?$/.exec(plain);
  const known = key && KEYS[(key[1] ?? key[2])!];
  if (known) return { kind: "key", key: known };

  const clear = /^(?:clear|empty)(?: out)? (.+)$/i.exec(said)?.[1];
  if (clear) return /^(?:it|this|that|(?:the|this) field|(?:the|this) box)$/i.test(clear) ? { kind: "clear" } : { kind: "clear", field: fieldName(clear) };
  const focus = /^(?:go to|click(?: on)?|select|focus(?: on)?|open|tap(?: on)?) (.+)$/i.exec(said)?.[1];
  if (focus && FIELD_WORD.test(focus)) return { kind: "focus", field: fieldName(focus) };

  const check = /^(?:(tick|check|enable|turn on|switch on)|(untick|uncheck|disable|turn off|switch off)) (.+)$/i.exec(said);
  if (check) return { kind: "check", on: Boolean(check[1]), name: check[3]!.replace(/ (?:check ?box|box|option|switch)$/i, "") };

  const set = /^(?:set|change|make|fill(?: in| out)?|update) (.+)$/i.exec(said)?.[1];
  if (set) {
    const pairs = split(set, "to|with|as").map(([field, value]) => ({ field, value }));
    // "Fill John in the name" has the value first.
    pairs.push(...split(set, "in|into").map(([value, field]) => ({ field, value })));
    return pairs.length ? { kind: "fill", pairs: pairs.map(tidy), replace: true, sure: false } : undefined;
  }
  const typed = /^(type|write|enter|put|dictate)(?: in)? (.+)$/i.exec(said);
  if (typed) {
    const [, verb, rest] = typed as unknown as [string, string, string];
    const pairs = split(rest, "in|into|for|on|as|under").map(([value, field]) => ({ value, field }));
    return {
      kind: "fill", pairs: pairs.map(tidy), replace: false,
      ...(!/^put$/i.test(verb) && { whole: rest, loose: split(rest, "and").map(([value, field]) => tidy({ value, field })) }), sure: /^(type|write|dictate)$/i.test(verb) || FIELD_WORD.test(rest),
    };
  }
  const choose = /^(?:choose|select|pick) (.+)$/i.exec(said)?.[1];
  if (choose) return { kind: "choose", value: choose, pairs: split(choose, "in|from|for|as|under").map(([value, field]) => tidy({ value, field })) };
  return undefined;
}

const fieldName = (text: string) => text.replace(FIELD_WORD, "").replace(/^(?:the|my|your|his|her|their) /i, "").trim();
const tidy = ({ value, field }: Pair): Pair => ({ value: value.trim(), field: fieldName(field) });

/** Every way to cut the text in two at one of the words. */
function split(text: string, at: string): [string, string][] {
  return [...text.matchAll(new RegExp(`(?<= )(?:${at})(?= )`, "gi"))]
    .map((m): [string, string] => [text.slice(0, m.index).trim(), text.slice(m.index + m[0].length).trim()])
    .filter(([a, b]) => a && b);
}

const MONTHS = "january february march april may june july august september october november december".split(" ");
const two = (n: number) => String(n).padStart(2, "0");

/** Turn spoken words into what a field of this type accepts. Undefined when they do not fit. */
export function toFieldValue(type: string, spoken: string, today = new Date()): string | undefined {
  const plain = digits(normalize(spoken));
  switch (type) {
    case "email": case "url": {
      const value = spoken.toLowerCase().replace(/\s+at the rate(?: of)?\s+|\s+at\s+/g, "@").replace(/\s+(?:dot|point)\s+/g, ".").replace(/\s+underscore\s+/g, "_")
        .replace(/\s+(?:dash|hyphen)\s+/g, "-").replace(/\s+slash\s+/g, "/").replace(/\s+/g, "");
      if (type === "email") return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value) ? value : undefined;
      return /^[a-z]+:\/\//.test(value) ? value : /\./.test(value) ? `https://${value}` : undefined;
    }
    case "tel": {
      const value = digits(spoken.toLowerCase().replace(/\bplus\b/g, "+").replace(/\+/g, " + ").replace(/[-().,]/g, " ").replace(/\bdouble (\w+)/g, "$1 $1").replace(/\s+/g, " ").trim()).replace(/\s/g, "");
      return /^\+?\d{3,}$/.test(value) ? value : undefined;
    }
    case "number": case "range": {
      const [whole, part, ...rest] = spoken.toLowerCase().replace(/(\d)[.](\d)/g, "$1 point $2").replace(/^(?:minus|negative) |^-(?=\d)/, "minus ").split(/ point /);
      const negative = whole!.startsWith("minus ");
      const left = digits(normalize(whole!.replace(/^minus /, "")));
      const right = part === undefined ? "" : digits(normalize(part)).replace(/ /g, "");
      if (rest.length || !/^\d+$/.test(left) || !/^\d*$/.test(right)) return undefined;
      return `${negative ? "-" : ""}${left}${right && `.${right}`}`;
    }
    case "date": return toDate(plain, today);
    case "time": {
      const m = /^(\d{1,2})(?:[ :](\d{2}))? ?(a ?m|p ?m)?(?: o'?clock)?$/.exec(plain.replace(/ o'?clock/, ""));
      if (!m) return undefined;
      let hour = Number(m[1]);
      const minute = Number(m[2] ?? 0);
      if (m[3]) {
        if (hour < 1 || hour > 12) return undefined;
        hour = (hour % 12) + (m[3].startsWith("p") ? 12 : 0);
      }
      return hour < 24 && minute < 60 ? `${two(hour)}:${two(minute)}` : undefined;
    }
    case "text": case "search": case "textarea": return spoken;
    default: return undefined;
  }
}

function toDate(plain: string, today: Date): string | undefined {
  const format = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  const shifted = { today: 0, tomorrow: 1, yesterday: -1 }[plain];
  if (shifted !== undefined) return format(new Date(today.getFullYear(), today.getMonth(), today.getDate() + shifted));
  if (/^\d{4} \d{2} \d{2}$/.test(plain)) return plain.replace(/ /g, "-");
  // "3 4 2027" could be March or April, so a month must be named.
  // "Nineteen ninety five" is 1995.
  const text = plain.replace(/\b(\d+)(?:st|nd|rd|th)\b/g, "$1").replace(/\b(?:the|of) ?/g, "").trim().replace(/ (19|20) (\d{2})$/, " $1$2");
  const m = /^(?:(\d{1,2}) ([a-z]+)|([a-z]+) (\d{1,2}))(?: (\d{4}))?$/.exec(text);
  const name = m?.[2] ?? m?.[3];
  const month = name && name.length >= 3 ? MONTHS.findIndex((full) => full.startsWith(name)) : -1;
  if (!m || month < 0) return undefined;
  const day = Number(m[1] ?? m[4]);
  const make = (year: number) => new Date(year, month, day);
  let date = make(Number(m[5] ?? today.getFullYear()));
  // Without a year, people mean the next one coming.
  if (!m[5] && date < new Date(today.getFullYear(), today.getMonth(), today.getDate())) date = make(today.getFullYear() + 1);
  return date.getMonth() === month && date.getDate() === day ? format(date) : undefined;
}
