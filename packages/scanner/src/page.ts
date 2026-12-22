import { isDestructiveLabel, isUnsafePath } from "@webdive/manifest/safety";
import * as cheerio from "cheerio";

export interface PageLink {
  /** Same-origin pathname. */
  path: string;
  text: string;
}

export interface PageAction {
  kind: "button" | "link" | "search";
  label: string;
  synonyms: string[];
  selector?: string;
  destructive: boolean;
}

export interface Page {
  path: string;
  title: string;
  heading: string;
  links: PageLink[];
  actions: PageAction[];
  /** The HTML holds scripts but almost no content, so it needs a browser to render. */
  looksClientRendered: boolean;
}

const ASSET = /\.(?!html?$|php$|aspx?$|jsp$)[a-z][a-z0-9]{1,5}$/i;

export { isUnsafePath };
export const isAssetPath = (path: string) => ASSET.test(path);
export const clean = (text: string | undefined) => (text ?? "").replace(/\s+/g, " ").trim();

/** One spelling per page: no query, hash, trailing slash or index file. */
export function normalizePath(pathname: string): string {
  const path = pathname.replace(/\/{2,}/g, "/").replace(/\/index\.html?$/i, "/");
  return path.length > 1 ? path.replace(/\/$/, "") : "/";
}

export function analyzePage(html: string, pageUrl: string): Page {
  const $ = cheerio.load(html);
  const url = new URL(pageUrl);
  let base = url;
  try {
    base = new URL($("base[href]").attr("href") ?? "", url);
  } catch {
    // An invalid <base> is ignored, as browsers do.
  }

  const text = (el: Parameters<typeof $>[0]) => {
    const copy = $(el).clone();
    copy.find("script, style, svg title").remove();
    return clean(copy.text());
  };
  const nameOf = (el: Parameters<typeof $>[0]) => {
    const labelledBy = $(el).attr("aria-labelledby")?.split(/\s+/)
      .map((ref) => text($("[id]").filter((_, n) => $(n).attr("id") === ref))).join(" ");
    return clean(labelledBy) || clean($(el).attr("aria-label")) || text(el) ||
      clean($(el).find("img[alt]").attr("alt")) || clean($(el).attr("title"));
  };
  const hidden = (el: Parameters<typeof $>[0]) => $(el).closest("[hidden], [aria-hidden=true], template, noscript").length > 0;

  const actions: PageAction[] = [];
  const selectorOf = (el: Parameters<typeof $>[0]) => {
    for (const attr of ["data-voice", "id", "data-testid", "name"]) {
      const value = $(el).attr(attr);
      // Ids such as ":r1:" or "radix-12" are generated and change between builds.
      if (!value || (attr === "id" && /^:|^radix-|\d{3,}/.test(value))) continue;
      const selector = `[${attr}=${JSON.stringify(value)}]`;
      try {
        if ($(selector).length === 1) return selector;
      } catch {
        // Unusual characters: fall through to finding the element by label.
      }
    }
    return undefined;
  };
  const add = (el: Parameters<typeof $>[0], kind: PageAction["kind"], spoken: string, unsafe = false) => {
    const label = clean($(el).attr("data-voice")) || spoken;
    if (!label || label.length > 60) return;
    const selector = selectorOf(el);
    actions.push({
      kind, label, ...(selector && { selector }),
      synonyms: ($(el).attr("data-voice-synonyms") ?? "").split(",").map(clean).filter(Boolean),
      destructive: unsafe || $(el).is("[data-voice-destructive]") || isDestructiveLabel(`${label} ${spoken}`),
    });
  };

  const links: PageLink[] = [];
  $("a[href], area[href]").each((_, el) => {
    if ($(el).is("[download]")) return;
    let target: URL;
    try {
      target = new URL($(el).attr("href")!, base);
    } catch {
      return;
    }
    if (target.origin !== url.origin || isAssetPath(target.pathname)) return;
    const path = normalizePath(target.pathname);
    if (isUnsafePath(path)) {
      if (!hidden(el)) add(el, "link", nameOf(el), true);
    } else {
      links.push({ path, text: nameOf(el) });
    }
  });

  $("button, [role=button], input[type=submit], input[type=button], [data-voice]:not(a)").each((_, el) => {
    if (hidden(el) || $(el).is("input[type=password], input[type=search]")) return;
    add(el, "button", nameOf(el) || clean($(el).attr("value")));
  });
  $("input[type=search], [role=search] input:not([type=submit], [type=button], [type=hidden])").each((_, el) => {
    if (!hidden(el)) add(el, "search", clean($(el).attr("aria-label")) || clean($(el).attr("placeholder")) || "Search");
  });

  const body = $("body").clone();
  body.find("script, style, noscript, template").remove();
  return {
    path: normalizePath(url.pathname),
    title: clean($("head title").first().text()),
    heading: text($("h1").first()),
    links,
    actions,
    looksClientRendered: $("script").length > 0 && links.length === 0 && clean(body.text()).length < 100,
  };
}
