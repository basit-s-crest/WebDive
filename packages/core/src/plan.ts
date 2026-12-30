// Which pages a sentence can be about. The site map can hold hundreds of pages, and a model chooses better from a few that fit.
// So the open page is described best, then the pages that fit the words, and the rest keep only their names: nothing gets out of reach.
import type { Route } from "@webdive/manifest";
import MiniSearch from "minisearch";

export interface Plan {
  /** Every page that can be opened, the likely ones first. */
  pages: string[];
  /** What the likely pages are for, and what can be done there. */
  pagesAbout: Record<string, string>;
  /** Other pages that fit the words of the sentence equally well, and better than all the rest. Then only the visitor knows which one. */
  alike?: string[];
  /** The same for the open page, also what is behind a menu or tab now. */
  about?: string;
  /** Buttons of the open page that fit the words at least as well as any other page does. */
  fits?: string[];
}

const LIKELY = 8;
/** More pages than this only share a common word. */
const MOST_ALIKE = 5;
/** Below this many pages, a choice in advance saves nothing. */
const FEW = 12;
const LONGEST = 380;

const EMPTY = new Set("a an and any are as at be by can could do for from get give go have how i in is it let like me my need new of on one or our page please show some take tell that the there this to up us want we what when where which who will with would you your open find see".split(" "));

/** "Labels" and "label", "categories" and "category" are the same word. */
function stem(word: string): string {
  const w = word.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
  if (w.length < 5 || !/^[a-z]+$/.test(w)) return w.replace(/(?<=[a-z]{2}[^s])s$/, "");
  return w.replace(/ies$/, "y").replace(/(?<=[^s])s$/, "").replace(/(?<=[a-z]{3})(?:ing|ed)$/, "").replace(/(?<=[a-z]{3})e$/, "");
}
/** People say "add a label" where the button says "Create label". */
const SAME: Record<string, string> = { add: "creat", make: "creat", mak: "creat", remov: "delet", eras: "delet" };
const term = (word: string) => {
  if (EMPTY.has(word.toLowerCase())) return null;
  const root = stem(word);
  return SAME[root] ?? root;
};
const wordsOf = (text: string) => text.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean).flatMap((w) => term(w) ?? []);

interface Index { search: MiniSearch<Route & { names: string }>; routes: Route[] }
let last: { from: readonly Route[]; index: Index } | undefined;

function indexOf(from: readonly Route[]): Index {
  if (last?.from === from) return last.index;
  const routes = from.filter((r) => !r.params.length);
  const search = new MiniSearch<Route & { names: string }>({
    idField: "path", fields: ["names", "features", "description"], tokenize: (text) => text.split(/[^\p{L}\p{M}\p{N}]+/u), processTerm: term,
    extractField: (page, field) => { const value = page[field as "names"] as string | string[] | undefined; return (Array.isArray(value) ? value.join("\n") : value ?? ""); },
  });
  search.addAll(routes.map((r) => ({ ...r, names: [r.title, ...r.synonyms].join("\n") })));
  last = { from, index: { search, routes } };
  return last.index;
}

/** What a page is for and what it offers, the features that fit the sentence first. */
function card(page: Route, said: Set<string>): string {
  const fits = (name: string) => wordsOf(name).filter((w) => said.has(w)).length;
  const features = (page.features ?? []).map((name, at) => ({ name, at, fits: fits(name) })).sort((a, b) => b.fits - a.fits || a.at - b.at).map((f) => f.name);
  let text = (page.description ?? "").slice(0, 200);
  let sign = text ? ". Has: " : "Has: ";
  for (const name of features.slice(0, 12)) {
    if (text.length + sign.length + name.length > LONGEST) break;
    text += sign + name;
    sign = ", ";
  }
  return text;
}

/** How many of the words a page covers with its name and one of its features. Many features together would cover any sentence. */
function covers(page: Route, said: Set<string>): number {
  const has = (text: string) => new Set(wordsOf(text).filter((w) => said.has(w)));
  const names = has([page.title, ...page.synonyms].join(" "));
  return Math.max(names.size, ...(page.features ?? []).map((name) => new Set([...names, ...has(name)]).size));
}

/** "Club orders" is the page with that name, not the page Club that has a button "Orders". */
function byName(pages: Route[], said: Set<string>): Route[] {
  const covered = pages.map((r) => Math.max(...[r.title, ...r.synonyms].map((name) => new Set(wordsOf(name).filter((w) => said.has(w))).size)));
  const most = Math.max(...covered);
  return most < 2 ? pages : pages.filter((_, i) => covered[i] === most);
}

/** `recent` are the addresses where the last commands were given, `buttons` the names of what can be pressed now. */
export function planFor(from: readonly Route[], path: string, sentence: string, recent: readonly string[] = [], buttons: readonly string[] = []): Plan {
  const { search, routes } = indexOf(from);
  const said = new Set(wordsOf(sentence));
  const here = from.find((r) => r.path === path) ?? from.find((r) => r.params.length && fitsPath(r.path, path));
  const area = path.split("/")[1];
  const found = routes.length <= FEW ? [] : search.search(sentence, {
    boost: { names: 3, features: 2 }, prefix: (word) => word.length > 3, fuzzy: (word) => (word.length > 4 ? 0.2 : false),
    boostDocument: (id: string) => (area && id.split("/")[1] === area ? 1.2 : 1) * (recent.includes(id) ? 1.1 : 1),
  });
  const byPath = new Map(routes.map((r) => [r.path, r]));
  const fitting = found.flatMap((f) => (f.id === here?.path ? [] : byPath.get(f.id as string)!));
  const covered = fitting.map((r) => covers(r, said));
  // Someone who is on a page about contacts and says "add a contact" means here, so its description counts too.
  const seen = buttons.map((name) => new Set(wordsOf(name).filter((w) => said.has(w))).size);
  const onHere = here ? covers({ ...here, synonyms: [...here.synonyms, here.description ?? ""], features: [...(here.features ?? []), ...buttons] }, said) : Math.max(0, ...seen);
  const best = Math.max(0, ...seen);
  const fits = best > 0 && onHere >= Math.max(0, ...covered) ? [...new Set(buttons.filter((_, i) => seen[i] === best))].slice(0, 5) : [];
  const most = Math.max(1, onHere + 1, ...covered);
  const alike = byName(fitting.filter((_, i) => covered[i] === most), said);
  const likely = [...new Set([...(alike.length <= MOST_ALIKE ? alike : []), ...fitting])].slice(0, LIKELY);
  // Nothing fits, such as when another language is spoken: then the model has to know all pages.
  const described = found.length ? likely : routes;
  const about = here && card(here, said);
  return {
    pages: [...new Set([...likely, ...routes].map((r) => r.title))].slice(0, 150),
    pagesAbout: Object.fromEntries(described.slice(0, 150).map((r) => [r.title, found.length ? card(r, said) : (r.description ?? "").slice(0, 200)]).filter(([, text]) => text)),
    ...(alike.length > 1 && alike.length <= MOST_ALIKE && { alike: alike.map((r) => r.title) }),
    ...(about && { about }),
    ...(fits.length && { fits }),
  };
}

/** "/projects/view/42" is a page of "/projects/view/:id". */
const fitsPath = (pattern: string, path: string) => {
  const [a, b] = [pattern.split("/"), path.split("/")];
  return a.length === b.length && a.every((part, i) => part.startsWith(":") || part === b[i]);
};
