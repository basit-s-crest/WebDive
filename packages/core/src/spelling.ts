// "T E J A S", "t as in tango, e, j, a, s" and "tango echo juliett alfa sierra" are all Tejas.
const ALPHABET = "alfa bravo charlie delta echo foxtrot golf hotel india juliett kilo lima mike november oscar papa quebec romeo sierra tango uniform victor whiskey xray yankee zulu".split(" ");
const ALSO: Record<string, string> = { alpha: "a", juliet: "j", whisky: "w", "x-ray": "x" };

const letter = (word: string): string | undefined => (/^[a-z]$/.test(word) ? word : ALSO[word] ?? (ALPHABET.includes(word) ? word[0] : undefined));

/** Undefined when these are not spelled letters. */
export function spelled(text: string): string | undefined {
  const words = text.toLowerCase().replace(/\b([a-z])\s*[.-](?=\s|$|[a-z]\b)/g, "$1 ").replace(/[.,?!]+/g, " ").trim().split(/\s+/);
  let out = "";
  let single = 0;
  for (let i = 0; i < words.length; i++) {
    const twice = words[i] === "double";
    const found = letter(words[twice ? ++i : i] ?? "");
    if (!found) return undefined;
    if (/^[a-z]$/.test(words[i]!)) single++;
    out += twice ? found + found : found;
    // "T for tiger", "t as in tango"
    const skip = words[i + 1] === "for" ? 2 : words[i + 1] === "as" && words[i + 2] === "in" ? 3 : 0;
    if (skip && words[i + skip]?.startsWith(found)) i += skip;
  }
  // "India" and "Mike" are names too, and "a b" is rarely a word.
  return out.length < 3 || (single === 0 && words.length < 3) ? undefined : out[0]!.toUpperCase() + out.slice(1);
}

/** Starts like an order to change something, so it is not a value: "removed and and Tejas". */
export const ORDERS = /^(?:(?:please|ok|okay|no|sorry) )*(?:remove|removed|delete|deleted|erase|clear|undo|change|replace|correct|fix|spell|spelled|swap|scratch|it is|it's|its|that is|that's|not)\b/i;
/** "No, it is T E J A S", "spell it T E J A S". */
export const RESPELL = /^(?:(?:please|no|sorry|actually) ?,? )*(?:it is|it's|its|that is|that's|(?:it is |it's )?spelled|spell(?: it| that)?|correct(?: it| that)? to|the spelling is)(?: as)? (.+)$/i;
