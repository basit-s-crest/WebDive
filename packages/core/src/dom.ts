// Finds what a visitor can see and use on the current page.
import { labelText, OFF, write } from "./fields.js";

export interface PageElement {
  element: HTMLElement;
  label: string;
  /** Heading of the card or row around it, to tell several "Add to cart" buttons apart. */
  context: string;
  synonyms: string[];
  /** Same-site address, for links. */
  path?: string;
}

/** What was read from the page for the command being understood, so nothing is read twice. */
let held: Map<unknown, unknown> | undefined;
/** Everything read from the page inside `run` is read once. Only for code that does not change the page. */
export function hold<T>(run: () => T): T {
  if (held) return run();
  held = new Map();
  try {
    return run();
  } finally {
    held = undefined;
  }
}
export function once<T>(key: unknown, read: () => T): T {
  if (!held) return read();
  if (!held.has(key)) held.set(key, read());
  return held.get(key) as T;
}

const ours = new WeakSet<Element>();
/** Never look inside our own logo. */
export const ignore = (own: Element): void => void ours.add(own);

/** The page, and the insides of its web components. */
const roots = () => once("roots", () => {
  const found: (Document | ShadowRoot)[] = [document];
  for (const root of found) for (const e of root.querySelectorAll("*")) if (e.shadowRoot && !ours.has(e)) found.push(e.shadowRoot);
  return found;
});
export const all = <T extends Element>(selector: string): T[] => roots().flatMap((root) => [...root.querySelectorAll<T>(selector)]);

/** Like `closest`, but also looks outside the web component the element is in. */
export function around(element: Element, selector: string): Element | null {
  for (let at: Element | undefined = element; at;) {
    const hit = at.closest(selector);
    if (hit) return hit;
    const root = at.getRootNode();
    at = root instanceof ShadowRoot ? root.host : undefined;
  }
  return null;
}
const inside = (box: Element, element: Element) => {
  for (let at: Node | null = element; at; at = at.parentNode ?? (at as ShadowRoot).host ?? null) if (at === box) return true;
  return false;
};

/** Text of the elements with these ids, as in aria-labelledby. */
export const textOf = (element: Element, ids: string | null) =>
  clean(ids?.split(/\s+/).map((id) => (element.getRootNode() as Document).getElementById?.(id)?.textContent).join(" "));

/** Whether a mouse could reach it: not behind a pop-up. */
export function reachable(element: Element): boolean {
  const popup = once("popup", () => all("dialog:modal").at(-1) ?? all("[aria-modal=true]").filter(isVisible).at(-1));
  if (!popup || inside(popup, element)) return true;
  if (popup.matches("dialog:modal")) return false;
  // Lists that belong to a pop-up are often drawn outside it, so see what is really in front.
  const { left, top, width, height } = element.getBoundingClientRect();
  let front = document.elementFromPoint(left + width / 2, top + height / 2);
  while (front?.shadowRoot && !ours.has(front)) {
    const inner: Element | null = front.shadowRoot.elementFromPoint(left + width / 2, top + height / 2);
    if (!inner || inner === front) break;
    front = inner;
  }
  return !front || ours.has(front) || inside(element, front) || inside(front, element) && !inside(popup, front) && front !== document.body && front !== document.documentElement;
}

const clean = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
const CLICKABLE = "a[href], button, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=switch], [role=option], input[type=submit], input[type=button], input[type=checkbox], input[type=radio], [data-voice]";
const SEARCH_BOX = "input[type=search], [role=searchbox], [role=search] input:not([type=submit], [type=button], [type=hidden], [type=checkbox], [type=password])";

export function isVisible(element: Element): boolean {
  return element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !around(element, "[inert], [aria-hidden=true]");
}

/** Its text as drawn. Asking the browser how text is drawn is slow, so only when parts of it could be hidden. */
const seenOn = (element: HTMLElement) => clean(element.childElementCount ? element.innerText : element.textContent);

export function nameOf(element: HTMLElement): string {
  const labels = element instanceof HTMLInputElement ? [...(element.labels ?? [])].map(labelText).join(" ") : "";
  const value = element instanceof HTMLInputElement && /^(submit|button)$/.test(element.type) ? element.value : "";
  return textOf(element, element.getAttribute("aria-labelledby")) || clean(element.getAttribute("aria-label")) || clean(labels) || clean(value) ||
    seenOn(element) || clean(element.querySelector("img[alt]")?.getAttribute("alt")) || clean(element.title);
}

function contextOf(element: HTMLElement): string {
  const box = element.closest("fieldset, article, li, tr, section, [role=listitem], [role=row], .card");
  return box ? once(box, () => clean(box.querySelector("legend, h1, h2, h3, h4, h5, h6, [role=heading], th")?.textContent).slice(0, 60)) : "";
}

export const trimPath = (path: string) => path.replace(/\/index\.html?$/i, "/").replace(/(.)\/+$/, "$1");

export function pathOf(link: HTMLAnchorElement): string | undefined {
  // Reading each part of a link's address is slow, so read it once.
  const { href } = link;
  if (!href.startsWith(`${location.origin}/`) || link.hasAttribute("download")) return undefined;
  // A link to a part of this page, or to a query, is not the page itself.
  return /[?#]/.test(href) ? undefined : trimPath(href.slice(location.origin.length));
}

export const pageElements = (own: Element | undefined): PageElement[] => once("elements", () => {
  const found: PageElement[] = [];
  for (const element of all<HTMLElement>(CLICKABLE)) {
    if (own?.contains(element) || around(element, OFF) || element.matches(":disabled, [aria-disabled=true]") || !isVisible(element) || !reachable(element)) continue;
    const spoken = clean(element.dataset["voice"]);
    const label = spoken || nameOf(element);
    if (!label || label.length > 80) continue;
    const path = element instanceof HTMLAnchorElement ? pathOf(element) : undefined;
    // People say what they see, which can differ from the name given to screen readers.
    const seen = seenOn(element);
    found.push({
      element, label, context: contextOf(element),
      synonyms: [...(element.dataset["voiceSynonyms"] ?? "").split(",").map(clean), seen.length <= 80 && seen !== label ? seen : ""].filter(Boolean),
      ...(path !== undefined && { path }),
    });
  }
  return found;
});

export function findLink(path: string): HTMLAnchorElement | undefined {
  const links = all<HTMLAnchorElement>("a[href]").filter((a) => pathOf(a) === path && (!a.target || a.target === "_self"));
  return links.find(isVisible) ?? links[0];
}

export const findSearchBox = (): HTMLInputElement | undefined => once("search box", () => {
  const boxes = all<HTMLInputElement>(SEARCH_BOX).filter((box) => !box.disabled && !box.readOnly && !around(box, OFF));
  // Many sites hide the box behind an icon. If its form only opens a page of results, it works without being seen.
  return boxes.find((box) => isVisible(box) && reachable(box)) ??
    boxes.find((box) => box.name && box.form?.method === "get" && box.form.hasAttribute("action") && !once("popup open", () => all("dialog:modal").length));
});

export function submitSearch(box: HTMLInputElement, query: string): void {
  write(box, query);
  const enter = new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true });
  if (box.dispatchEvent(enter)) box.form?.requestSubmit();
}

/** A whole mouse press. Many menus and lists open when the button goes down and ignore a lone click. */
export function press(element: HTMLElement): void {
  const { left, top, width, height } = element.getBoundingClientRect();
  const at = { bubbles: true, cancelable: true, composed: true, clientX: left + width / 2, clientY: top + height / 2, view: window };
  const pointer = { ...at, pointerId: 1, pointerType: "mouse", isPrimary: true };
  element.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, buttons: 1 }));
  element.dispatchEvent(new MouseEvent("mousedown", { ...at, buttons: 1, detail: 1 }));
  element.dispatchEvent(new PointerEvent("pointerup", pointer));
  element.dispatchEvent(new MouseEvent("mouseup", { ...at, detail: 1 }));
  element.click();
}

/** Outline an element for a moment. Animations work even where a site blocks inline styles. */
export function flash(element: HTMLElement): void {
  element.scrollIntoView({ block: "nearest" });
  const ring = "3px solid #279be8";
  element.animate([{ outline: ring, outlineOffset: "3px" }, { outline: ring, outlineOffset: "3px", offset: 0.7 }, { outline: "3px solid transparent", outlineOffset: "6px" }], 900);
}
