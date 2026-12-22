import { expect, it } from "vitest";
import { match, type Candidate } from "../../packages/core/src/match.js";
import { soundOf } from "../../packages/core/src/sound.js";

const page = (label: string): Candidate => ({ key: `/${label}`, kind: "route", label, names: [label], value: undefined });
const decide = (text: string, ...labels: string[]) => {
  const m = match(text, labels.map(page));
  return m.type === "one" ? m.candidate.label : m.type === "choices" ? m.candidates.map((c) => c.label) : m.type;
};

it.each([["pryor", "prior"], ["music", "musik"], ["clinic", "klinik"], ["catalog", "katalogg"], ["school", "skool"], ["knight", "nite"], ["phone", "fone"], ["breckinridge", "breckenridge"], ["philips", "filips"], ["station", "stashun"], ["fusion", "fushun"]])(
  "%s sounds like %s", (a, b) => expect(soundOf(a)).toBe(soundOf(b)));
it.each([["blog", "block"], ["orders", "readers"], ["pricing", "parking"], ["contact", "content"]])("%s does not sound like %s", (a, b) => expect(soundOf(a)).not.toBe(soundOf(b)));
it("has no code for other scripts", () => expect(soundOf("मूल्य")).toBe(""));

// The first four were really misheard in an earlier project.
const PLACES = ["Pleasantdale Industrial Park", "Newmarket", "Breckinridge", "Chastain Center", "Pryor", "Pricing", "Physiotherapy"];
it.each([["open prior", "Pryor"], ["open breckenridge", "Breckinridge"], ["open new market", "Newmarket"], ["show me fizziotherapy", "Physiotherapy"], ["open p r y o r", "Pryor"], ["open prior spelled p r y o r", "Pryor"]])(
  "%s", (said, want) => expect(decide(said, ...PLACES)).toBe(want));
it.each([["open chest and center", "Chastain Center"], ["open lisandale industrial park", "Pleasantdale Industrial Park"]])(
  "%s at least offers the right one", (said, want) => expect([decide(said, ...PLACES)].flat()).toContain(want));

it("prefers the exact word over one that sounds the same", () => {
  expect(decide("open card", "Cart", "Card")).toBe("Card");
  expect(decide("open cart", "Cart", "Card")).toBe("Cart");
});
it("does not act on a sound alone when nobody said open", () => expect(decide("prior", ...PLACES)).not.toBe("Pryor"));
it("never confuses numbers", () => expect(decide("open 41 prior", "14 Pryor")).not.toBe("14 Pryor"));
it("hears a number said as another word", () => {
  const numbered = [{ names: ["Product"], toCandidate: (n: string) => page(`product ${n}`) }];
  expect(match("open product to", [page("About")], numbered)).toMatchObject({ type: "one", candidate: { label: "product 2" } });
});
