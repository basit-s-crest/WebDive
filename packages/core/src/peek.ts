// The options of a dropdown that the site draws itself, without opening it.
// They are only on the page while the list is open. Sites made with React keep them on the element, and that is read here.
// It is React's own bookkeeping, not a promise, so anything unexpected means "unknown" and the list is opened instead.

interface Fiber { memoizedProps?: Record<string, unknown> | null; return?: Fiber | null }
type Props = Record<string, unknown>;

const seen = new WeakMap<Element, string[]>();
/** Options that were on the page when the list was open. */
export const remember = (element: Element, labels: string[]): void => void (labels.length && seen.set(element, labels));

const props = (node: unknown): Props | undefined => (typeof node === "object" && node !== null ? (node as { props?: Props }).props : undefined);
/** The text in `<MenuItem><b>High</b> priority</MenuItem>`. */
function textIn(node: unknown, deep = 0): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (deep > 5) return "";
  if (Array.isArray(node)) return node.map((n) => textIn(n, deep + 1)).join("");
  const own = props(node);
  return own ? textIn(own["primary"] ?? own["children"], deep + 1) : "";
}

function fromOptions(all: unknown[], own: Props): string[] {
  const name = own["getOptionLabel"];
  return all.flatMap((option): string[] => {
    if (typeof option === "object" && option !== null && Array.isArray((option as Props)["options"])) return fromOptions((option as Props)["options"] as unknown[], own);
    if (typeof option === "string") return [option];
    const label = typeof name === "function" ? (name as (o: unknown) => unknown)(option) : (option as Props | null)?.["label"];
    return typeof label === "string" ? [label] : [];
  });
}
/** `<Select><MenuItem value="a">A</MenuItem></Select>`. */
const fromItems = (children: unknown): string[] => (Array.isArray(children) ? children.flat(3) : [children])
  .flatMap((child) => { const own = props(child); return own && "value" in own && own["value"] !== "" && !own["disabled"] ? [textIn(child)] : []; });

/** Whether more than one can be chosen, as the site's own code says. */
export function severalBehind(element: Element): boolean {
  try {
    const key = Object.keys(element).find((k) => k.startsWith("__reactFiber$"));
    let fiber = key ? (element as unknown as Record<string, Fiber>)[key] : undefined;
    for (let up = 0; fiber && up < 40; up++, fiber = fiber.return ?? undefined) {
      const own = fiber.memoizedProps;
      if (own?.["isMulti"] === true || own?.["multiple"] === true) return true;
      if (own && Array.isArray(own["options"])) return false;
    }
  } catch { /* Unknown. */ }
  return false;
}

export function optionsBehind(element: Element): string[] {
  try {
    const key = Object.keys(element).find((k) => k.startsWith("__reactFiber$"));
    let fiber = key ? (element as unknown as Record<string, Fiber>)[key] : undefined;
    for (let up = 0; fiber && up < 40; up++, fiber = fiber.return ?? undefined) {
      const own = fiber.memoizedProps;
      if (!own) continue;
      const found = Array.isArray(own["options"]) ? fromOptions(own["options"], own) : "value" in own && "children" in own ? fromItems(own["children"]) : [];
      const labels = [...new Set(found.map((label) => label.replace(/\s+/g, " ").trim()).filter(Boolean))];
      if (labels.length) return labels;
    }
  } catch { /* Unknown. */ }
  return seen.get(element) ?? [];
}
