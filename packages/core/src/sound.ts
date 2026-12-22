// Turns a word into a short code for how it sounds, so "prior" can find "Pryor".
// Works on English spelling. Words in other scripts have no code and are compared by letters only.

const RULES: [RegExp, string][] = [
  [/^(?:[kgp](?=n)|w(?=r))/, ""], [/^x/, "s"], [/^wh/, "w"], [/^gh/, "g"],
  [/x/g, "ks"], [/ph/g, "f"], [/tch/g, "ch"], [/sch/g, "sk"], [/ck/g, "k"], [/dg(?=[eiy])/g, "j"],
  [/gh(?![aeiou])/g, ""], [/mb$/, "m"], [/gn$/, "n"], [/[ts]i(?=on|a)/g, "X"], [/[cs]h/g, "X"], [/th/g, "0"],
  [/c(?=[eiy])/g, "s"], [/[cq]/g, "k"], [/g(?=[eiy])/g, "j"], [/z/g, "s"], [/v/g, "f"], [/d/g, "t"],
  [/(.)\1+/g, "$1"], [/^[aeiouy]+/, "A"], [/[hw](?![aeiouy])/g, ""], [/[aeiouy]/g, ""],
];
const known = new Map<string, string>();

export function soundOf(word: string): string {
  let code = known.get(word);
  if (code === undefined) {
    code = /^[a-z]+$/.test(word) ? RULES.reduce((text, [from, to]) => text.replace(from, to), word) : "";
    if (known.size > 5_000) known.clear();
    known.set(word, code);
  }
  return code;
}
