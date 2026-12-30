// What each page offers, read from the code of the page and its components.
import { expect, it } from "vitest";
import { distinct, pressable, readFeatures, withoutPageNames } from "../../packages/scanner/src/features.js";

it("finds what can be pressed, in several ways of writing it", () => {
  expect(pressable(`
    <Button onClick={() => a > b && go()} sx={{ display: "flex" }}><AddIcon /> Add person</Button>
    <button type="button">{busy ? "Exporting…" : "Export list"}</button>
    <Tooltip title="Bulk import"><span><IconButton onClick={x}><Up /></IconButton></span></Tooltip>
    <IconButton aria-label="Share link" /> <Tab label="Rent roll" /> <PageHeader title="Not this" buttonText="New deal" />
    <div role="button">Draw area</div> <button @click="go">Send reminder</button>`))
    .toEqual(["Add person", "Export list", "Bulk import", "Share link", "Rent roll", "New deal", "Draw area", "Send reminder"]);
  expect(pressable(`const menu = [{ label: "Archive deal", onClick: () => archive() }, { label: "Only a choice", value: 1 }]`)).toEqual(["Archive deal"]);
});

it("leaves out common buttons, styles, states and texts with code in them", () => {
  expect(pressable(`<Button>Save</Button><Button>Cancel</Button><Button>Back to deals</Button><Button>{user.name}</Button><Button>{\`Edit \${name}\`}</Button>
    <Button><Box sx={{ color: on ? "text.primary" : "flex" }} /></Button><Text>Just a text</Text><Button`)).toEqual([]);
});

it("follows components, but not other pages, and drops what belongs to the frame", async () => {
  const code: Record<string, string> = {
    "a.tsx": "<Button>Own thing</Button>", "b.tsx": "<div/>", "bar.tsx": "<Button>Export</Button>", "deep.tsx": "<Button>Merge rows</Button>", "util.ts": "<Button>Not markup</Button>",
  };
  const uses = [["a.tsx", "bar.tsx"], ["bar.tsx", "deep.tsx"], ["deep.tsx", "a.tsx"], ["a.tsx", "util.ts"], ["a.tsx", "b.tsx"], ["b.tsx", "a.tsx"]].map(([source, target]) => ({ source: source!, target: target! }));
  const found = await readFeatures({ pages: [{ path: "/a", file: "a.tsx" }, { path: "/b", file: "b.tsx" }], uses, read: async (file) => code[file]! });
  expect([...found]).toEqual([["/a", ["Own thing", "Export", "Merge rows"]], ["/b", []]]);
  const many = new Map(Array.from({ length: 9 }, (_, i) => [`/${i}`, ["Give feedback", ...(i < 3 ? ["Export"] : [])]]));
  expect(distinct(many).get("/0")).toEqual(["Export"]);
});

it("does not take the name of a page for a feature, and keeps what a person wrote", () => {
  const route = (title: string, features: string[], locked: "features"[] = []) => ({ id: title.toLowerCase(), path: `/${title}`, title, synonyms: [], params: [], features, source: "code" as const, locked });
  expect(withoutPageNames([route("Users", ["Deals", "Export"]), route("Deals", ["users"], ["features"])]).map((r) => r.features)).toEqual([["Export"], ["users"]]);
});
