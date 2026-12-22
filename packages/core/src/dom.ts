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

const clean = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
const CLICKABLE = "a[href], button, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=switch], [role=option], input[type=submit], input[type=button], input[type=checkbox], input[type=radio], [data-voice]";
const SEARCH_BOX = "input[type=search], [role=searchbox], [role=search] input:not([type=submit], [type=button], [type=hidden], [type=checkbox], [type=password])";

export function isVisible(element: Element): boolean {
  return element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !element.closest("[inert], [aria-hidden=true]");
}

export function nameOf(element: HTMLElement): string {
  const from = (ids: string | null) => clean(ids?.split(/\s+/).map((id) => document.getElementById(id)?.textContent).join(" "));
  const labels = element instanceof HTMLInputElement ? [...(element.labels ?? [])].map(labelText).join(" ") : "";
  const value = element instanceof HTMLInputElement && /^(submit|button)$/.test(element.type) ? element.value : "";
  return from(element.getAttribute("aria-labelledby")) || clean(element.getAttribute("aria-label")) || clean(labels) || clean(value) ||
    clean(element.innerText) || clean(element.querySelector("img[alt]")?.getAttribute("alt")) || clean(element.title);
}

function contextOf(element: HTMLElement): string {
  const box = element.closest("fieldset, article, li, tr, section, [role=listitem], [role=row], .card");
  return clean(box?.querySelector("legend, h1, h2, h3, h4, h5, h6, [role=heading], th")?.textContent).slice(0, 60);
}

export const trimPath = (path: string) => path.replace(/\/index\.html?$/i, "/").replace(/(.)\/+$/, "$1");

export function pathOf(link: HTMLAnchorElement): string | undefined {
  if (link.origin !== location.origin || link.hasAttribute("download")) return undefined;
  // A link to a part of this page, or to a query, is not the page itself.
  return link.hash || link.search ? undefined : trimPath(link.pathname);
}

export function pageElements(own: Element | undefined): PageElement[] {
  const found: PageElement[] = [];
  for (const element of document.querySelectorAll<HTMLElement>(CLICKABLE)) {
    if (own?.contains(element) || element.closest(OFF) || element.matches(":disabled, [aria-disabled=true]") || !isVisible(element)) continue;
    const spoken = clean(element.dataset["voice"]);
    const label = spoken || nameOf(element);
    if (!label || label.length > 80) continue;
    const path = element instanceof HTMLAnchorElement ? pathOf(element) : undefined;
    found.push({
      element, label, context: contextOf(element),
      synonyms: (element.dataset["voiceSynonyms"] ?? "").split(",").map(clean).filter(Boolean),
      ...(path !== undefined && { path }),
    });
  }
  return found;
}

export function findLink(path: string): HTMLAnchorElement | undefined {
  const links = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")].filter((a) => pathOf(a) === path && (!a.target || a.target === "_self"));
  return links.find(isVisible) ?? links[0];
}

export function findSearchBox(): HTMLInputElement | undefined {
  return [...document.querySelectorAll<HTMLInputElement>(SEARCH_BOX)].find((box) => isVisible(box) && !box.disabled && !box.readOnly);
}

export function submitSearch(box: HTMLInputElement, query: string): void {
  write(box, query);
  const enter = new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true });
  if (box.dispatchEvent(enter)) box.form?.requestSubmit();
}

/** Outline an element for a moment. Animations work even where a site blocks inline styles. */
export function flash(element: HTMLElement): void {
  element.scrollIntoView({ block: "nearest" });
  const ring = "3px solid #5b5bf0";
  element.animate([{ outline: ring, outlineOffset: "3px" }, { outline: ring, outlineOffset: "3px", offset: 0.7 }, { outline: "3px solid transparent", outlineOffset: "6px" }], 900);
}
