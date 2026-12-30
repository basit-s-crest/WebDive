import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildManifest } from "../../packages/scanner/src/build.js";
import { scan } from "../../packages/scanner/src/index.js";
import type { Page } from "../../packages/scanner/src/page.js";
import { joinUrls, linksInCode, pageRoutes, parsePath, refresh } from "../../packages/scanner/src/source.js";

const paths = (...names: string[]) => pageRoutes(names.map((name) => ({ name, filePath: "f" }))).pages.map((p) => p.path);

describe("routes from code", () => {
  it("writes every parameter style the same way", () => {
    expect(["/a/:id", "/a/{id}", "/a/[id]", "/a/<int:id>"].map((p) => parsePath(p)?.path)).toEqual(Array(4).fill("/a/:id"));
    expect(parsePath("/a/<int:id>")?.params).toEqual([{ name: "id", type: "number" }]);
    expect(["/:lang?/about", "/about/{tab?}"].map((p) => parsePath(p)?.path)).toEqual(["/about", "/about"]);
    expect(["/docs/:path*", "/*", "/blog/*slug", "/x-{a}"].map(parsePath)).toEqual([undefined, undefined, undefined, undefined]);
  });
  it("drops the backend", () => {
    expect(paths("/", "/shop", "GET /health", "POST /api/cart", "/api/x.get")).toEqual(["/", "/shop"]);
    expect(paths("GET /", "GET /about", "POST /contact", "DELETE /posts/:id", "GET /api/items")).toEqual(["/", "/about"]);
  });
  it("says what happened to every route", () => {
    const { decisions } = pageRoutes([{ name: "/a", filePath: "a.vue" }, { name: "/docs/:rest*", filePath: "d.vue" }, { name: "GET /api/x", filePath: "x.ts" }]);
    expect(decisions.map((d) => d.outcome)).toEqual(["kept as /a", "dropped: matches many addresses, so it cannot be spoken", "dropped: backend route, since the project has a page router"]);
  });
  it("skips partial addresses and says so", () => {
    const { pages, warnings } = pageRoutes([{ name: "blog/", filePath: "f" }, { name: "^old/$", filePath: "f" }]);
    expect(pages).toEqual([]);
    expect(warnings[0]).toMatch(/2 route.*--url/);
  });
});

it("joins Django addresses that are spread over files, in old and new style", () => {
  const files = new Map([
    ["site/urls.py", `urlpatterns = [path("admin/", admin.site.urls), path("shop/", include("shop.urls")), path("eu/", include(("shop.urls", "eu"))),
      # path("old/", include("shop.urls")),
      path("cms/", include(wagtail_urls)), path("", home)]`],
    ["shop/urls.py", `urlpatterns = [path("", index), path("<int:pk>/", item), re_path(r"^by/(?P<year>[0-9]{4})/$", year)]`],
  ]);
  const node = (filePath: string) => (name: string) => ({ name, filePath });
  const joined = joinUrls(files, [...["admin/", "shop/", "eu/", "cms/", ""].map(node("site/urls.py")), ...["", "<int:pk>/", "^by/(?P<year>[0-9]{4})/$"].map(node("shop/urls.py")), { name: "/flask", filePath: "app.py" }]);
  expect(joined.map((r) => r.name)).toEqual(["/", "/shop/", "/eu/", "/shop/<int:pk>/", "/eu/<int:pk>/", "/shop/by/<int:year>/", "/eu/by/<int:year>/", "/flask"]);
});

it("waits when the index is being updated, and does not hide other errors", async () => {
  const locked = Object.assign(new Error("could not acquire the file lock"), { name: "LockUnavailableError" });
  let calls = 0;
  expect(await refresh({ sync: async () => { if (++calls < 3) throw locked; } }, 1)).toBe(true);
  expect(await refresh({ sync: async () => { throw locked; } }, 1)).toBe(false);
  await expect(refresh({ sync: async () => { throw new Error("disk full"); } }, 1)).rejects.toThrow("disk full");
});

it("finds link names in templates and menus", () => {
  expect(linksInCode(`
    <Link className="x" href="/pricing"><span>Plans</span></Link> <a href='/faq#top'>Q&amp;A</a> <NuxtLink to="/team">Team</NuxtLink>
    <Link href={"/docs"}>Docs</Link> <Link href={\`/u/\${id}\`}>No</Link> <a href="/me">{user.name}</a> <a href="//cdn.x/y">No</a>
    const menu = [{ label: "Shop", href: "/shop" }, { path: "/blog", name: 'Blog' }, { path: "/u/:id", name: "user" }];`))
    .toEqual([["/pricing", "Plans"], ["/faq", "Q&A"], ["/team", "Team"], ["/docs", "Docs"], ["/shop", "Shop"], ["/blog", "Blog"]].map(([path, text]) => ({ path, text })));
});

it("combines code with pages that were read", () => {
  const page = (path: string, title: string): Page => ({ path, title, heading: "", links: [], looksClientRendered: false, actions: [{ kind: "button", label: "Menu", synonyms: [], destructive: false }] });
  const route = (path: string, ...params: string[]) => ({ path, title: "", heading: "", params: params.map((name) => ({ name, type: "string" as const })) });
  const m = buildManifest([page("/", "Home"), page("/products/red-shoes", "Red shoes"), page("/cms-page", "From the CMS")], "crawl",
    { routes: [route("/"), route("/products/:slug", "slug"), route("/account")], links: [{ path: "/account", text: "My profile" }] });
  expect(m.routes.map((r) => [r.path, r.title, r.source])).toEqual([["/", "Home", "code"], ["/account", "My profile", "code"], ["/cms-page", "From the CMS", "crawl"], ["/products/:slug", "Product", "code"]]);
  expect(m.routes[1]!.synonyms).toEqual(["Account"]);
  expect(m.actions[0]!.routes).toEqual(["*"]);
});

describe("scanning a project", () => {
  let root = "";
  afterEach(() => rm(root, { recursive: true, force: true }));
  const project = async (files: Record<string, string>) => {
    root = await mkdtemp(join(tmpdir(), "webdive-src-"));
    for (const [file, text] of Object.entries(files)) {
      await mkdir(dirname(join(root, file)), { recursive: true });
      await writeFile(join(root, file), text);
    }
    return root;
  };

  it("reads a Next.js app, stays current, and leaves out what it is told to", async () => {
    const src = await project({
      "package.json": '{"dependencies":{"next":"16.0.0"}}',
      "app/layout.tsx": 'import Link from "next/link";\nexport default function L({children}:any){return <nav><Link href="/pricing">Plans</Link>{children}</nav>}',
      "app/page.tsx": "export default function Home(){return <h1>Hi</h1>}",
      "app/pricing/page.tsx": 'export const metadata = { title: "Pricing" };\nexport default function P(){return <h1>Simple pricing</h1>}',
      "app/(shop)/products/[slug]/page.tsx": "export default function P(){return <h1>P</h1>}",
      "app/admin/page.tsx": "export default function A(){return <h1>Secret</h1>}",
      "app/admin/users/page.tsx": "export default function A(){return <h1>Users</h1>}",
      "app/api/cart/route.ts": "export async function POST(){return Response.json({})}",
    });
    const first = await scan({ src });
    expect(first.warnings[0]).toMatch(/public.*\/admin.*--exclude/);
    const { manifest } = await scan({ src, exclude: ["/admin/**"], current: first.manifest });
    expect(manifest.routes.map((r) => r.path).sort()).toEqual(["/", "/pricing", "/products/:slug"]);
    expect(manifest.routes.find((r) => r.path === "/pricing")).toMatchObject({ title: "Pricing", synonyms: ["Plans", "Simple pricing"], source: "code" });

    await mkdir(join(src, "app/careers"));
    await writeFile(join(src, "app/careers/page.tsx"), "export default function C(){return <h1>Careers</h1>}");
    await rm(join(src, "app/pricing"), { recursive: true });
    const after = await scan({ src, exclude: ["/admin/**"], current: manifest });
    expect(after.manifest.routes.map((r) => r.path).sort()).toEqual(["/", "/careers", "/products/:slug"]);
  });

  it("reads a Django app", async () => {
    const src = await project({
      "manage.py": "import django", "requirements.txt": "django",
      "site1/urls.py": 'from django.urls import include, path\nfrom . import views\nurlpatterns = [\n    path("about/", views.about),\n    path("shop/", include("shop.urls")),\n]\n',
      "site1/views.py": "def about(request):\n    return None\n",
      "shop/urls.py": 'from django.urls import path\nfrom . import views\nurlpatterns = [\n    path("offers/", views.offers),\n    path("<int:pk>/", views.item),\n]\n',
      "shop/views.py": "def offers(request):\n    return None\ndef item(request, pk):\n    return None\n",
      "templates/nav.html": '<a href="/about/">Our story</a>',
    });
    const { manifest } = await scan({ src });
    expect(manifest.routes.map((r) => [r.path, r.title]).sort()).toEqual([["/about", "Our story"], ["/shop/:pk", "Shop"], ["/shop/offers", "Offers"]]);
  });

  it("reads a Laravel app", async () => {
    const src = await project({
      "composer.json": '{"require":{"laravel/framework":"^12.0"}}', artisan: "<?php",
      "routes/web.php": "<?php\nuse Illuminate\\Support\\Facades\\Route;\nRoute::get('/about', [PageController::class, 'about']);\nRoute::post('/contact', [PageController::class, 'send']);\nRoute::get('/posts/{post}', [PageController::class, 'show']);\n",
      "resources/views/nav.blade.php": '<a href="/about">Our story</a>',
    });
    const { manifest } = await scan({ src });
    expect(manifest.routes.map((r) => [r.path, r.title, r.synonyms])).toEqual([["/about", "Our story", ["About"]], ["/posts/:post", "Post", []]]);
  });
});
