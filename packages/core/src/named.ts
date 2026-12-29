import { similarity, words } from "./match.js";

/** Items whose name fits, best first. Several come back only when they fit equally well. */
export function named<T extends { names: string[] }>(items: T[], spoken: string, least = 0.75): { items: T[]; score: number } {
  const said = words(spoken);
  const scored = items.map((item) => ({
    item,
    score: Math.max(0, ...item.names.map((name) => {
      const parts = words(name);
      // "Agree" is enough for "I agree to the terms and conditions".
      const inside = said.join("").length > 2 && said.every((word) => parts.includes(word));
      return Math.max(similarity(said, parts), inside ? 0.8 : 0);
    })),
  })).filter((s) => s.score >= least).sort((a, b) => b.score - a.score);
  const best = scored[0]?.score ?? 0;
  return { items: scored.filter((s) => best - s.score < 0.02).map((s) => s.item), score: best };
}
