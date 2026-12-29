import { describe, expect, it } from "vitest";
import { digits, match, type Candidate, type NumberedPage } from "../../packages/core/src/match.js";

const page = (path: string, ...names: string[]): Candidate => ({ key: path, kind: "route", label: names[0]!, names, value: undefined });
const item = (key: string, ...names: string[]): Candidate => ({ key, kind: "element", label: names[0]!, names, value: undefined });
const SITE = [
  page("/", "Home", "Welcome", "home page"), page("/products", "All products", "Shop", "Products"), page("/pricing", "Plans and pricing", "Pricing"),
  page("/contact", "Contact", "Contact us"), page("/account/orders", "Your orders", "Orders"), page("/account/settings", "Account settings", "Settings"),
  page("/about", "About us", "Our story"), page("/blog", "Blog", "News"), page("/careers", "Careers", "Jobs"), page("/faq", "Frequently asked questions", "FAQ", "Help center"),
  page("/shipping", "Shipping and returns"), page("/privacy", "Privacy policy"), page("/cart", "Shopping cart", "Cart", "Basket"), page("/login", "Sign in", "Log in"),
  item("monthly", "Monthly"), item("yearly", "Yearly"), item("send", "Send message"), item("subscribe", "Subscribe"), item("menu", "Open menu"),
  item("add-red", "Add to cart, Red shoes", "Add to cart", "Add to cart Red shoes", "buy this"), item("add-blue", "Add to cart, Blue jacket", "Add to cart", "Add to cart Blue jacket"), item("checkout", "Checkout"),
];
const numbered: NumberedPage[] = [
  { names: ["Product", "products"], toCandidate: (n) => page(`/products/${n}`, `Product ${n}`) },
  { names: ["Order", "orders"], toCandidate: (n) => page(`/orders/${n}`, `Order ${n}`) },
];
const decide = (text: string) => {
  const m = match(text, SITE, numbered);
  return m.type === "one" ? m.candidate.key : m.type === "command" ? `!${m.command}` : m.type === "search" ? `?${m.query}` : m.type;
};

const PHRASES: Record<string, string[]> = {
  "/": ["home", "go home", "go to home", "take me home", "open the home page", "go to the homepage", "take me to the home page", "home page please"],
  "/products": ["products", "shop", "open shop", "go to the shop", "show me all products", "show products", "take me to products", "open the products page", "can you open the shop", "visit the shop"],
  "/pricing": ["pricing", "open pricing", "go to pricing", "show me the pricing page", "plans and pricing", "open plans and pricing", "navigate to pricing", "please open pricing", "Open Pricing.", "can you take me to pricing please", "open prising", "see pricing", "go to the pricing section", "hey open pricing now", "i want to see pricing"],
  "/contact": ["contact", "contact us", "open contact", "go to contact us", "take me to the contact page", "open contacts", "i want to contact us"],
  "/account/orders": ["my orders", "show my orders", "open orders", "go to my orders", "your orders", "see my orders", "where are my orders", "show me my orders please"],
  "/account/settings": ["settings", "open settings", "account settings", "go to account settings", "open my account settings", "take me to settings", "show settings", "open setting"],
  "/about": ["about us", "open about us", "about", "go to about", "our story", "show me the about page", "read our story"],
  "/blog": ["blog", "open the blog", "go to blog", "news", "show me the news", "take me to the blog"],
  "/careers": ["careers", "jobs", "open careers", "show me jobs", "go to the careers page", "open career"],
  "/faq": ["faq", "open faq", "frequently asked questions", "go to the help center", "help center", "open the faq page", "help centre"],
  "/shipping": ["shipping and returns", "open shipping and returns", "go to shipping & returns", "show shipping and returns", "returns and shipping"],
  "/privacy": ["privacy policy", "open privacy policy", "show me the privacy policy", "go to the privacy policy page"],
  "/cart": ["cart", "open cart", "go to my cart", "show my basket", "shopping cart", "open the shopping cart", "view cart", "take me to my cart"],
  "/login": ["sign in", "log in", "login", "open login", "go to sign in", "take me to the login page", "signin"],
  "/products/42": ["product 42", "open product 42", "show product forty two", "go to product number 42", "show me product 42", "open product number forty-two", "products 42"],
  "/products/7": ["product seven", "open product 7", "take me to product seven"],
  "/orders/4512": ["order 4512", "show order four five one two", "open order 4,512", "open order number 4512", "go to my order four thousand five hundred and twelve"],
  "/orders/100": ["order one hundred", "open order 100"],
  monthly: ["monthly", "click monthly", "press monthly", "select monthly", "choose the monthly"],
  yearly: ["click yearly", "yearly", "tap on yearly", "select yearly"],
  send: ["send message", "click send message", "send the message", "press send message", "hit send message"],
  subscribe: ["subscribe", "click subscribe", "press the subscribe button", "please subscribe"],
  menu: ["open menu", "open the menu", "click open menu"],
  "add-red": ["add red shoes to cart", "add the red shoes to my cart", "click add to cart red shoes", "add to cart red shoes", "buy this"],
  "add-blue": ["add blue jacket to cart", "add the blue jacket to the cart", "add blue jackets to cart"],
  checkout: ["checkout", "check out", "click checkout", "click check out", "press the checkout button"],
  "!back": ["back", "go back", "previous page", "go to the previous page", "please go back"],
  "!forward": ["forward", "go forward"],
  "!reload": ["refresh", "reload the page", "refresh this page", "reload"],
  "!down": ["scroll down", "scroll", "page down", "move down"],
  "!up": ["scroll up", "page up"],
  "!top": ["scroll to the top", "go to the top", "back to top", "go to top of the page", "to the top"],
  "!bottom": ["scroll to the bottom", "go to the bottom of the page", "scroll to the end"],
  "!stop": ["stop", "stop listening"],
  "!help": ["help", "what can i say", "help me"],
  "?red shoes": ["search for red shoes", "search red shoes", "look for red shoes", "search for a red shoes"],
  "?warm winter coats": ["search for warm winter coats", "find me warm winter coats", "find warm winter coats"],
  // Talking in the room must do nothing.
  none: ["what time is dinner tonight", "i think it will rain tomorrow", "yes and then she called me", "the weather is nice", "did you see the match", "we should leave soon", "hello", "thank you very much",
    "i already told him about it yesterday", "open the garage door", "it was in the news this morning that prices went up", "can you pass me the salt"],
};

it("understands at least 95% of the phrases, and never opens the wrong thing", () => {
  const all = Object.entries(PHRASES).flatMap(([want, list]) => list.map((text) => ({ text, want, got: decide(text) })));
  const missed = all.filter((p) => p.got !== p.want);
  const wrong = missed.filter((p) => p.got !== "none" && p.got !== "choices");
  console.log(`${all.length - missed.length}/${all.length} phrases`, missed);
  expect(all.length).toBeGreaterThanOrEqual(200);
  expect(wrong).toEqual([]);
  expect(1 - missed.length / all.length).toBeGreaterThanOrEqual(0.95);
});

it("offers choices when two things fit equally", () => {
  const m = match("add to cart", SITE);
  expect(m.type === "choices" && m.candidates.map((c) => c.key).slice(0, 2).sort()).toEqual(["add-blue", "add-red"]);
});

it("treats two routes to the same address as one", () => {
  expect(match("open shop", [page("/shop", "Shop"), item("/shop", "Shop")]).type).toBe("one");
});

it("works in languages with other scripts", () => {
  expect(match("मूल्य", [page("/a", "मूल्य"), page("/b", "संपर्क")])).toMatchObject({ type: "one", candidate: { key: "/a" } });
  expect(match("precios", [page("/a", "Précios")]).type).toBe("one");
});

it("stays fast with 1,000 pages", () => {
  const many = Array.from({ length: 1000 }, (_, i) => page(`/p${i}`, `Guide to topic ${i} and more`, `Topic ${i}`));
  match("open topic 1", many);
  // The fastest of ten, since other tests share the processor.
  const each = Math.min(...Array.from({ length: 10 }, (_, i) => {
    const start = performance.now();
    match(`open topic ${i * 90}`, many);
    return performance.now() - start;
  }));
  console.log(`${each.toFixed(1)} ms per command with 1,000 pages`);
  expect(each).toBeLessThan(50);
});

describe("numbers", () => {
  it.each([["forty two", "42"], ["four five one two", "4512"], ["one hundred and five", "105"], ["two thousand twenty six", "2026"], ["nineteen", "19"], ["product seven now", "product 7 now"], ["twenty", "20"], ["one thousand", "1000"], ["rock and roll", "rock and roll"]])("%s", (text, want) => expect(digits(text)).toBe(want));
});

it("presses a button by the start of its name, when only one name starts that way", () => {
  const more = item("more", "Increase quantity of Earl Grey Tea", "+");
  const less = item("less", "Reduce quantity of Earl Grey Tea", "−");
  expect(match("click increase quantity", [more, less])).toMatchObject({ type: "one", candidate: { key: "more" } });
  expect(match("click increase quantity", [more, less, item("other", "Increase quantity of Tahini", "+")]).type).toBe("choices");
});

describe("words for buttons", () => {
  const calls: Candidate[] = [{ key: "/calls", kind: "route", label: "Call Mode", names: ["Call Mode", "calls"], value: 0 }];
  it("does not open a page that only sounds like a button", () => {
    expect(match("click close", calls).type).toBe("none");
    expect(match("open calls", calls).type).toBe("one");
  });
});
