// What was said and done lately, so that "do the same for last name" and "open it again" have a meaning.
// A sliding window: the newest commands stay, older ones fall out by age, by number and by size.

export interface Turn {
  said: string;
  /** What came of it, such as "fill First name = Ann". */
  did: string;
  /** The page it was said on. */
  page: string;
  time: number;
}

const KEY = "webdive:memory";
/** People rarely refer to something from longer ago, and old commands confuse more than they help. */
const MOST_TURNS = 10;
const LONGEST = 5 * 60_000;
/** About 500 tokens. The page needs the rest. */
const MOST_TEXT = 2000;

const size = (turn: Turn) => turn.said.length + turn.did.length + turn.page.length;

/** The newest turns that fit. */
export function slide(turns: Turn[], now: number): Turn[] {
  const kept: Turn[] = [];
  let room = MOST_TEXT;
  for (const turn of [...turns].reverse()) {
    room -= size(turn);
    if (kept.length === MOST_TURNS || now - turn.time > LONGEST || (room < 0 && kept.length)) break;
    kept.unshift(turn);
  }
  return kept;
}

export class Memory {
  #turns: Turn[] = [];

  constructor() {
    // A page load must not end the conversation. This storage is only for this tab, and goes when it closes.
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
      if (Array.isArray(saved)) this.#turns = saved.filter((t): t is Turn => typeof t?.said === "string" && typeof t.did === "string" && typeof t.page === "string" && typeof t.time === "number");
    } catch { /* Storage is off: remember for this page only. */ }
  }

  get turns(): Turn[] {
    return slide(this.#turns, Date.now());
  }

  add(said: string, did: string): void {
    const turn = { said: said.slice(0, 300), did: did.slice(0, 250), page: location.pathname.slice(0, 200), time: Date.now() };
    this.#turns = slide([...this.#turns, turn], turn.time);
    this.#save();
  }

  clear(): void {
    this.#turns = [];
    this.#save();
  }

  #save(): void {
    try {
      if (this.#turns.length) sessionStorage.setItem(KEY, JSON.stringify(this.#turns));
      else sessionStorage.removeItem(KEY);
    } catch { /* As above. */ }
  }
}
