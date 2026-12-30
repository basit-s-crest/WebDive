// Which pages the server gets to see, when several have the same feature.
import { expect, it } from "vitest";
import { planFor } from "../../packages/core/src/plan.js";

const page = (path: string, title: string, description = "", features: string[] = [], params: string[] = []) =>
  ({ id: title.toLowerCase().replace(/\W+/g, "-"), path, title, description, synonyms: [], features, params: params.map((name) => ({ name, type: "string" as const })), source: "code" as const, locked: [] });
const LABELS = ["People", "Deals", "Projects"].map((name) => page(`/settings/${name.toLowerCase()}-labels`, `${name} labels`, `Labels for ${name.toLowerCase()}`, ["Create label"]));
const SITE = [
  ...LABELS, page("/dashboard", "Dashboard", "Overview with charts", ["Add producer", "Add to hotbox"]), page("/people", "People", "Contacts", ["Bulk import", "Export"]),
  page("/users", "Users", "People who can sign in", ["Access requests"]), page("/deals/:id", "Deal", "One deal", ["Send offer"], ["id"]),
  ...Array.from({ length: 12 }, (_, i) => page(`/other/${i}`, `Other ${i}`, `Something else ${i}`)),
];
const likely = (said: string, path = "/other/1") => Object.keys(planFor(SITE, path, said).pagesAbout);

it("finds a page by what can be done there", () => {
  expect(likely("add a producer")[0]).toBe("Dashboard");
  expect(planFor(SITE, "/other/1", "put it in the hotbox").pagesAbout["Dashboard"]).toBe("Overview with charts. Has: Add to hotbox, Add producer");
});
it("shows all pages that have the same thing, and puts the one that was named first", () => {
  expect(likely("create a label").slice(0, 3).sort()).toEqual(["Deals labels", "People labels", "Projects labels"]);
  expect(likely("create a label for projects")[0]).toBe("Projects labels");
});
it("tells most about the open page, also when it is one of many records", () => {
  expect(planFor(SITE, "/people", "export these")).toMatchObject({ about: "Contacts. Has: Export, Bulk import" });
  expect(likely("export these", "/people")).not.toContain("People");
  expect(planFor(SITE, "/deals/42", "send the offer").about).toBe("One deal. Has: Send offer");
  expect(planFor(SITE, "/unknown", "send the offer").about).toBeUndefined();
});
it("says when only the visitor can know which page is meant", () => {
  const alike = (said: string, path = "/other/1") => planFor(SITE, path, said).alike?.sort();
  expect(alike("create a label")).toEqual(["Deals labels", "People labels", "Projects labels"]);
  expect(alike("add a new label")).toEqual(["Deals labels", "People labels", "Projects labels"]);
  expect(alike("create a label", "/settings/deals-labels")).toBeUndefined(); // Here.
  expect(alike("create a label for deals")).toBeUndefined(); // Named.
  expect(alike("add a producer")).toBeUndefined(); // Only one.
  expect(alike("something else")).toBeUndefined(); // Too many to ask.
  const club = [...SITE, page("/club", "Club", "", ["Orders"]), page("/club/orders", "Club orders"), page("/gifts/orders", "Gift orders")];
  expect(planFor(club, "/", "show the club orders").alike).toBeUndefined();
  expect(planFor(club, "/", "show me the orders").alike).toContain("Gift orders");
});
it("prefers a button on the open page to other pages", () => {
  const here = (said: string, buttons: string[], path = "/settings/deals-labels") => planFor(SITE, path, said, [], buttons);
  expect(here("add a new label", ["Create label", "Edit"])).toMatchObject({ fits: ["Create label"] });
  expect(here("add a new label", ["Create label", "Edit"]).alike).toBeUndefined();
  expect(here("create a label for projects", ["Create label"]).fits).toBeUndefined(); // Another page was named.
  expect(here("scroll to something", ["Create label"]).fits).toBeUndefined();
  const contacts = [...SITE, page("/x/contacts", "Listing contacts", "", ["Create contact"])];
  expect(planFor(contacts, "/people", "add a contact", [], ["Add person"])).toMatchObject({ fits: ["Add person"] });
});
it("never loses a page: the others keep their names, and when nothing fits all are described", () => {
  const all = SITE.filter((r) => !r.params.length).map((r) => r.title).sort();
  expect(planFor(SITE, "/users", "create a label").pages.sort()).toEqual(all);
  expect(likely("मुझे वहाँ ले चलो").sort()).toEqual(all);
});
it("describes all pages of a small site, and works without descriptions or features", () => {
  expect(Object.keys(planFor(SITE.slice(0, 5), "/x", "create a label").pagesAbout)).toHaveLength(5);
  const { description: _d, features: _f, ...old } = page("/a", "A");
  expect(planFor([old as never], "/a", "hello there")).toEqual({ pages: ["A"], pagesAbout: {} });
});
