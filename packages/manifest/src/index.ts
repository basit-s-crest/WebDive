import { z } from "zod";

/** The site map file: the contract between the scanner and the voice command engine. */
export const MANIFEST_VERSION = 1;
export const MANIFEST_FILE = "webdive.manifest.json";

export const paramSchema = z.strictObject({
  name: z.string().min(1),
  type: z.enum(["number", "uuid", "string"]),
});

const id = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be lowercase words joined by dashes");

export const routeSchema = z.strictObject({
  id,
  /** Path with `:name` placeholders, e.g. `/products/:id`. */
  path: z.string().startsWith("/"),
  title: z.string().min(1),
  description: z.string().optional(),
  synonyms: z.array(z.string().min(1)).default([]),
  params: z.array(paramSchema).default([]),
  /** What a visitor can do there, such as "Export" or "Add person". Several pages can have the same one. */
  features: z.array(z.string().min(1)).default([]),
  /** Where the route came from. `manual` routes are never removed by a scan. */
  source: z.enum(["code", "crawl", "files", "manual"]),
  /** Fields edited by a person, which a scan must not overwrite. */
  locked: z.array(z.enum(["title", "description", "synonyms", "params", "features"])).default([]),
});

export const actionSchema = z.strictObject({
  id,
  label: z.string().min(1),
  synonyms: z.array(z.string().min(1)).default([]),
  kind: z.enum(["button", "link", "search"]),
  /** Stable CSS selector. Without one, find the element by its label. */
  selector: z.string().min(1).optional(),
  /** Route paths where the action exists, or `["*"]` for every page. */
  routes: z.array(z.string()).min(1),
  /** The engine must ask the user before running it. */
  destructive: z.boolean().default(false),
  source: z.enum(["code", "crawl", "files", "manual"]),
  locked: z.array(z.enum(["synonyms", "destructive"])).default([]),
});

export const manifestSchema = z
  .strictObject({
    version: z.literal(MANIFEST_VERSION),
    routes: z.array(routeSchema),
    actions: z.array(actionSchema).default([]),
  })
  .superRefine((manifest, ctx) => {
    const unique = (list: "routes" | "actions", key: string, values: string[]) => {
      const seen = new Set<string>();
      values.forEach((value, index) => {
        if (seen.has(value)) ctx.addIssue({ code: "custom", path: [list, index, key], message: `duplicate ${key} "${value}"` });
        seen.add(value);
      });
    };
    unique("routes", "id", manifest.routes.map((r) => r.id));
    unique("routes", "path", manifest.routes.map((r) => r.path));
    unique("actions", "id", manifest.actions.map((a) => a.id));

    manifest.routes.forEach((route, index) => {
      const inPath = pathParams(route.path).sort().join();
      const declared = route.params.map((p) => p.name).sort().join();
      if (inPath !== declared) {
        ctx.addIssue({ code: "custom", path: ["routes", index, "params"], message: `params (${declared}) do not match path "${route.path}"` });
      }
    });
  });

export type RouteParam = z.infer<typeof paramSchema>;
export type Route = z.infer<typeof routeSchema>;
export type Action = z.infer<typeof actionSchema>;
export type Manifest = z.infer<typeof manifestSchema>;

export function pathParams(path: string): string[] {
  return path.split("/").filter((s) => s.startsWith(":")).map((s) => s.slice(1));
}

/** Parse and validate manifest JSON. Throws an Error listing every problem. */
export function parseManifest(json: string): Manifest {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch (error) {
    throw new Error(`Manifest is not valid JSON: ${(error as Error).message}`);
  }
  const result = manifestSchema.safeParse(data);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  - ${i.path.join(".") || "manifest"}: ${i.message}`);
    throw new Error(`Manifest is invalid:\n${problems.join("\n")}`);
  }
  return result.data;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Same content always gives the same text, so git diffs show only real changes. */
export function serializeManifest(manifest: Manifest): string {
  const checked = manifestSchema.parse(manifest);
  checked.routes.sort((a, b) => compare(a.path, b.path));
  checked.actions.sort((a, b) => compare(a.id, b.id));
  return JSON.stringify(checked, null, 2) + "\n";
}

export function slugify(text: string): string {
  return text.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
