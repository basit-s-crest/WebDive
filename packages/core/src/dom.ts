// Finds what a visitor can see and use on the current page.
import { comboName, isField, labelText, OFF, pageFields, write } from "./fields.js";
import { iconName } from "./icon-names.js";
import { words } from "./match.js";

export interface PageElement {
  element: HTMLElement;
  label: string;
  /** Heading of the card or row around it, to tell several "Add to cart" buttons apart. */
  context: string;
  synonyms: string[];
  /** The description on a card, under its title. */
  about?: string;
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

/** Without the invisible characters some sites use to hold a place. */
const clean = (text: string | null | undefined) => (text ?? "").replace(/[\s\u200b\u2060]+/g, " ").trim();
const CLICKABLE = "a[href], button, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=switch], [role=option], [role=radio], [role=menuitemradio], [role=menuitemcheckbox], [role=treeitem], [role=combobox]:not(input), [aria-haspopup]:not(input), input[type=submit], input[type=button], input[type=checkbox], input[type=radio], [data-voice]";
const COMBO = "[role=combobox], [aria-haspopup=listbox]";
const SEARCH_BOX = "input[type=search], [role=searchbox], [role=search] input:not([type=submit], [type=button], [type=hidden], [type=checkbox], [type=password])";

export function isVisible(element: Element): boolean {
  if (!element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
  const hidden = around(element, "[inert], [aria-hidden=true]");
  // An open list can mark the page behind it as hidden, but people still see that page.
  return !hidden || (hidden !== element && !hidden.matches("[inert]") && hidden.contains(openDropdown() ?? null));
}

const drawn = (e: Element) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true });
/** The lists that voice opened, for sites that do not say which dropdown is open. */
const lists = new WeakMap<Element, Element>();
export const belongs = (list: Element | null | undefined, dropdown: Element): void => void (list && lists.set(dropdown, list));
export const isOpen = (dropdown: Element): boolean => {
  const list = lists.get(dropdown);
  return dropdown.ariaExpanded === "true" || (list !== undefined && list.isConnected && drawn(list));
};

/** The dropdown whose list is open now. */
export const openDropdown = (): HTMLElement | undefined => once("open dropdown", () => {
  if (!all("[role=listbox]").some(drawn)) return undefined;
  return all<HTMLElement>(COMBO).filter(isOpen).at(-1);
});

/** Someone goes on with something else: an open list would be in the way. */
export function closeList(next?: Element): void {
  const open = openDropdown();
  if (!open || open === next || next?.closest("[role=listbox]")) return;
  // Escape could also close the pop-up around it, so only where leaving the field is not enough.
  if (open instanceof HTMLInputElement) return open.blur();
  const active = document.activeElement?.closest("[role=listbox]") ? document.activeElement : open;
  for (const type of ["keydown", "keyup"]) active.dispatchEvent(new KeyboardEvent(type, { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
}

/** Designers often hide the real checkbox and draw their own, so its label being visible is enough. */
export const usable = (e: HTMLElement) => isVisible(e) || (e instanceof HTMLInputElement && [...(e.labels ?? [])].some(isVisible));

/** Its text as drawn. Asking the browser how text is drawn is slow, so only when parts of it could be hidden. */
const seenOn = (element: HTMLElement) => clean(element.childElementCount ? element.innerText : element.textContent);

export function nameOf(element: HTMLElement): string {
  const labels = element instanceof HTMLInputElement ? [...(element.labels ?? [])].map(labelText).join(" ") : "";
  const value = element instanceof HTMLInputElement && /^(submit|button)$/.test(element.type) ? element.value : "";
  return textOf(element, element.getAttribute("aria-labelledby")) || clean(element.getAttribute("aria-label")) || clean(labels) || clean(value) ||
    seenOn(element) || clean(element.querySelector("img[alt]")?.getAttribute("alt")) || clean(element.title) || iconName(element);
}

/** A card has a title on its first line and a description under it. */
function cardOf(element: HTMLElement): { title: string; about: string } | undefined {
  if (!element.childElementCount) return undefined;
  const lines = element.innerText.split(/\n+/).map(clean).filter((line) => /\p{L}{2}|\d/u.test(line));
  const [title, ...rest] = lines;
  const about = rest.join(" ");
  // Four words or more, so that a badge or a price is not a description.
  return title && title.length <= 80 && about.split(" ").length >= 4 && about.length <= 400 ? { title, about: about.slice(0, 200) } : undefined;
}

function contextOf(element: HTMLElement): string {
  const box = element.closest("fieldset, article, li, tr, section, [role=listitem], [role=row], .card");
  return box ? once(box, () => {
    const title = clean(box.querySelector("legend, h1, h2, h3, h4, h5, h6, [role=heading], th")?.textContent);
    // A table row is known by its first words.
    const cell = title || !box.matches("tr, [role=row]") ? "" : [...box.querySelectorAll("td, [role=cell], [role=gridcell]")].map((c) => clean(c.textContent)).find(Boolean);
    return (title || cell || "").slice(0, 60);
  }) : "";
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
    if (own?.contains(element) || around(element, OFF) || element.matches(":disabled, [aria-disabled=true]") || !usable(element) || !reachable(element)) continue;
    const spoken = clean(element.dataset["voice"]);
    const name = spoken || (element.matches(COMBO) ? comboName(element) : nameOf(element));
    // All the text of a card is not its name.
    const card = !spoken && element.childElementCount && name === seenOn(element) ? cardOf(element) : undefined;
    const label = card?.title ?? name;
    if (!label || label.length > 80) continue;
    const path = element instanceof HTMLAnchorElement ? pathOf(element) : undefined;
    // People say what they see, which can differ from the name given to screen readers.
    const seen = seenOn(element);
    found.push({
      element, label, context: contextOf(element),
      synonyms: [...(element.dataset["voiceSynonyms"] ?? "").split(",").map(clean), seen.length <= 80 && seen !== label ? seen : ""].filter(Boolean),
      ...(card && { about: card.about }), ...(path !== undefined && { path }),
    });
  }
  return found;
});

/** Choices drawn as cards, in the order of the page. Many are plain boxes that react to a click: the hand cursor gives them away. */
export const pageCards = (own: Element | undefined): PageElement[] => once("cards", () => {
  const cards = pageElements(own).filter((e) => e.about && !e.element.closest("tr, [role=row]"));
  const boxes = all<HTMLElement>("div, li, article, section, label").slice(0, 4000);
  for (const element of boxes) {
    if (getComputedStyle(element).cursor !== "pointer" || (element.parentElement && getComputedStyle(element.parentElement).cursor === "pointer")) continue;
    if (own?.contains(element) || around(element, `${CLICKABLE}, tr, [role=row], ${OFF}`) || element.querySelector(CLICKABLE) || !isVisible(element) || !reachable(element)) continue;
    const card = cardOf(element);
    if (card) cards.push({ element, label: card.title, about: card.about, context: "", synonyms: [] });
  }
  return cards.sort((a, b) => (a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
});

/** The button that opens the row it is in. */
const OPENS = /^(?:view|open|show|see|details)(?: |$)/i;
/** Text that reacts to a click but is not a button or link, such as a table row or a card. The hand cursor gives it away.
 * Rows that do not react are opened with their own "View" button. */
export function clickableText(wanted: string[], own: Element | undefined): PageElement[] {
  const elements = pageElements(own);
  const known = new Set(elements.map((e) => e.element));
  // A long list can have many rows that fit a little, so keep those with every word apart.
  const whole = new Map<HTMLElement, PageElement>();
  const partly = new Map<HTMLElement, PageElement>();
  for (const root of roots()) {
    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (texts.nextNode() && whole.size < 50) {
      const label = clean(texts.currentNode.nodeValue);
      const at = texts.currentNode.parentElement;
      if (!at || !label || label.length > 80) continue;
      // "Delete Riverside" is not a click on "Riverside", so the text needs as many words as were said.
      const name = words(label);
      if (name.length < wanted.length || !name.some((word) => wanted.includes(word))) continue;
      const found = wanted.every((word) => name.includes(word)) ? whole : partly;
      if (found.size >= 50) continue;
      let element = (around(at, CLICKABLE) as HTMLElement | null) ?? at;
      if (known.has(element)) continue;
      if (getComputedStyle(at).cursor !== "pointer") {
        const row = found === whole ? at.closest("tr, li, [role=row], [role=listitem]") : null;
        const opener = row && elements.find((e) => row.contains(e.element) && OPENS.test(e.label));
        if (!opener) continue;
        element = opener.element;
      }
      if (found.has(element) || own?.contains(at) || around(at, OFF)) continue;
      if (element.matches(":disabled, [aria-disabled=true]") || !isVisible(at) || !reachable(at)) continue;
      const path = element instanceof HTMLAnchorElement ? pathOf(element) : undefined;
      found.set(element, { element, label, context: contextOf(at), synonyms: [], ...(path !== undefined && { path }) });
    }
  }
  return [...(whole.size ? whole : partly).values()];
}

export function findLink(path: string): HTMLAnchorElement | undefined {
  const links = all<HTMLAnchorElement>("a[href]").filter((a) => pathOf(a) === path && (!a.target || a.target === "_self"));
  return links.find(isVisible) ?? links[0];
}

/** Where on the page someone is: the pop-up in front, the open tab and the step of a wizard. */
export function whereabouts(own: Element | undefined): { dialog?: string; tab?: string; step?: string } {
  const seen = (selector: string) => all<HTMLElement>(selector).filter((e) => !own?.contains(e) && isVisible(e) && reachable(e));
  const popup = all<HTMLElement>("dialog[open], [role=dialog], [role=alertdialog]").filter((e) => !own?.contains(e) && isVisible(e)).at(-1);
  const dialog = popup && (textOf(popup, popup.getAttribute("aria-labelledby")) || clean(popup.getAttribute("aria-label")) || clean(popup.querySelector("h1, h2, h3, [role=heading]")?.textContent));
  const name = (e: HTMLElement | undefined) => (e ? nameOf(e).slice(0, 80) : "");
  const tab = name(seen("[role=tab][aria-selected=true]").at(-1));
  const step = name(seen("[aria-current=step]")[0]);
  return { ...(dialog && { dialog: dialog.slice(0, 80) }), ...(tab && { tab }), ...(step && { step }) };
}

/** What the page says is wrong, such as "Email is required". */
export function problems(own: Element | undefined, onlyFields = false): string[] {
  const found = all<HTMLElement>(onlyFields ? "[aria-invalid=true]" : "[role=alert], [aria-live=assertive], [aria-invalid=true]").filter((e) => !own?.contains(e) && isVisible(e)).map((e) => {
    if (!e.matches("[aria-invalid=true]")) return clean(e.textContent);
    const why = textOf(e, e.getAttribute("aria-errormessage")) || textOf(e, e.getAttribute("aria-describedby"));
    return why && `${nameOf(e)}: ${why}`;
  });
  return [...new Set(found.filter((text) => text && text.length <= 200))].slice(0, 5);
}

/** Waits until the page has stopped changing, so that what is read next is the new page. */
export async function settled(path: string | undefined, wanted: () => boolean): Promise<void> {
  const start = performance.now();
  let changed = start;
  const watch = new MutationObserver((all) => { if (all.some((m) => !ours.has(m.target as Element))) changed = performance.now(); });
  watch.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  const busy = () => (path !== undefined && trimPath(location.pathname) !== trimPath(path)) || [...document.querySelectorAll("[aria-busy=true], [role=progressbar]:not([aria-valuenow])")].some(isVisible);
  for (;;) {
    await new Promise((go) => setTimeout(go, 60));
    const now = performance.now();
    if (!wanted() || now - start > 8000) break;
    if (now - changed > 250 && now - start > 300 && (!busy() || now - start > 6000)) break;
    if (now - start > 3000 && !busy()) break; // Some pages never stop moving.
  }
  watch.disconnect();
}

/** What is on the screen now comes first. */
export function onScreenFirst<T extends { element: Element }>(items: T[]): T[] {
  const shown = (e: Element) => { const { top, bottom } = e.getBoundingClientRect(); return bottom > 0 && top < innerHeight; };
  const near = items.filter((i) => shown(i.element));
  return near.length === items.length ? items : [...near, ...items.filter((i) => !near.includes(i))];
}

export const findSearchBox = (): HTMLInputElement | undefined => once("search box", () => {
  const boxes = all<HTMLInputElement>(SEARCH_BOX).filter((box) => !box.disabled && !box.readOnly && !around(box, OFF));
  // Many sites hide the box behind an icon. If its form only opens a page of results, it works without being seen.
  return boxes.find((box) => isVisible(box) && reachable(box)) ??
    // Many search boxes are plain text boxes that only say "Search…" to people.
    pageFields(undefined).find((f): f is typeof f & { element: HTMLInputElement } => !f.blocked && f.element instanceof HTMLInputElement && /^(text|search|)$/.test(f.element.type) && f.names.some((name) => /\bsearch\b/i.test(name)))?.element ??
    boxes.find((box) => box.name && box.form?.method === "get" && box.form.hasAttribute("action") && !once("popup open", () => all("dialog:modal").length));
});

export function submitSearch(box: HTMLInputElement, query: string): void {
  write(box, query);
  const enter = new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true });
  // A search box inside a bigger form must not send that form.
  const alone = box.matches(SEARCH_BOX) || ![...(box.form?.elements ?? [])].some((e) => e !== box && isField(e));
  if (box.dispatchEvent(enter) && alone) box.form?.requestSubmit();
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
