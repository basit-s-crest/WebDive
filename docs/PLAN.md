# WebDive: plan

> Plan v8 · 2026-12-22 · Working name · Scope: a library only

## Goal

A library any website can add so visitors can move around and act by voice. "Open pricing" goes to the pricing page. It must work with any framework, respond fast, and stay simple to build and to install.

## Has anyone built this?

Parts of it, yes. We found nobody who builds the route list from the project's source code and also handles commands without an AI call each time.

| Project | What it does | How it learns the site | AI model used on every command |
|---|---|---|---|
| [NAVAI](https://github.com/Luxisoft/NAVAI) | Closest match: voice navigation library, MIT | Developer writes a routes file by hand | Yes, OpenAI Realtime, plus a backend |
| [Page Agent](https://github.com/alibaba/page-agent) (Alibaba) | Controls a page from text commands, MIT, 29.8k stars. No built-in voice | Reads the current page only | Yes, bring your own model |
| [LiveKit hotel concierge](https://github.com/livekit-examples/hotel-concierge) | Demo voice agent that navigates and books | Hand-coded for one site | Yes, plus three other paid services |
| [Callers Page Guide](https://docs.callers.ai/sdk/page-guide) | Hosted voice agent that points at things. Never clicks | Reads the current page only | Yes |
| [AnveVoice](https://dev.to/adarsh_kant_ebb2fde1d0c6b/how-i-built-a-voice-ai-that-takes-real-dom-actions-on-websites-4gn4) | Hosted voice agent that clicks and fills forms | Reads the current page | Not stated |
| [annyang](https://github.com/johnnyduo/annyang) | Small speech command library | Developer writes every command by hand | No |

Skydive, Freefall and DeskDive control a whole computer. They solve a different problem.

**What makes ours different**
1. The site map writes itself from the source code.
2. Common commands are matched in the browser: no AI bill, no server, no waiting for a model.
3. It works on any stack, from WordPress to Next.js.

## Architecture

```
On the developer's machine                    In the visitor's browser

source code ─ CodeGraph ─┐                    mic ─ speech to text
                         ├─ webdive.manifest ──────► match ─ act
website ───── crawl ─────┘       .json                 ▲
                                               buttons and links on this page
```

The slow work happens once, before the site ships. The browser only looks things up.

## Tech stack

| Need | Choice | Why | Not chosen |
|---|---|---|---|
| Language | TypeScript everywhere | One language for the scanner and the browser | Python or Rust: a second toolchain, no gain here |
| Routes from source | [CodeGraph](https://github.com/colbymchenry/codegraph) | MIT, embeddable, covers 20+ frameworks. Found every route in our Next.js, React Router, Vue and Laravel tests, in 1.3 to 2.5 s each | Writing our own reader per framework |
| Names and buttons | `fetch` + Cheerio crawl (built) | 200 test pages in 1.8 s | Playwright by default: 41.6 s for the same pages |
| Speech to text | The browser's Web Speech API by default, or one of 11 [speech services](SPEECH.md) | Free and nothing to set up, with better accuracy available | Whisper in the browser: a large download for every visitor |
| Matching | Our own rules and word matching | No dependency. Compares letters, then sound. 204 of 205 test phrases right, none opened the wrong thing | An AI model per command: slower and costs money |
| Browser engine | Plain TypeScript, no framework | Works on every site | React: would be forced on every site |
| Bundling | Vite library mode | Already installed with Vitest | Another bundler |
| Validation, tests | Zod, Vitest (in use) | | |
| Agent setup | Official MCP SDK | Thin wrapper over our commands | |

**Speech support** ([MDN data](https://github.com/mdn/browser-compat-data/blob/main/api/SpeechRecognition.json)): Chrome and Edge, Safari 14.1+, and Firefox from version 160. Chrome's hint phrases (telling it the site's page names) failed with its default speech service, so we don't use them. Some browsers send audio to a server; Chrome 139+ on desktop can keep it on the device.

## How we keep it simple

- **No adapter per router.** To change page, the engine clicks the matching link if it is on the page, so the site's own router handles it. Otherwise it loads the address. A site can pass its own `navigate` function to avoid the reload.
- **No plugin per build tool.** `webdive scan` runs from the project's own build script, so every stack works the same way.
- **Six packages:** `manifest`, `scanner`, `cli`, `core`, `server`, `mcp`.
- **No AI model in version 1.** Added later only if real phrases show it is needed.

## The four phases

Using the library always goes through the same phases: **context, listen, understand, act**. Tests, checkpoints and logs all follow them, so a problem can be traced to one phase. The websites we test with are in `artifacts/`, and [test/README.md](../test/README.md) explains the checkpoints.

## Step 1: Understand the project (built)

Done: manifest format, crawl, sitemap, built HTML folder, `--render`, merging that keeps hand edits, `scan`, `check`, `inspect`.

- [x] `webdive scan --src .` reads routes through CodeGraph
- [x] Drop backend endpoints (`POST /api/cart`), convert `{post}` and `:path*` to one style
- [x] Combine both sources: routes from the code, names and buttons from the crawl
- [x] Leave out private pages: `--exclude "/admin/**"`. The manifest is public once it ships, so it must not reveal internal addresses.
- [x] Keep CodeGraph optional: it is a 264 MB developer tool. Sites without source use the crawl.

- [x] Django: join addresses spread over files with `include()`. What installed packages add, such as Wagtail's pages, still needs `--url`
- [ ] Try it on a real, large project

**Done when** one command on a Next.js app and a Laravel app lists every page, with no API endpoints and no excluded pages.

## Step 2: Understand and run commands (built)

Package `core`: 18 KB compressed, plus 6 KB only when a speech service is used. The logo is in `icon.ts` and its effects in `style.ts`.

- [x] Speech to text, plus `run("open pricing")` for typing and tests
- [x] Match in order: fixed commands (back, scroll, stop), then page names, then parameters ("product 42"), then buttons on the current page
- [x] Act: change page, click, scroll, search
- [x] Fill in forms, choose, tick, undo and press keys
- [x] Ask before risky actions. Never touch password or payment fields.
- [x] When unsure, offer the closest choices instead of guessing
- [x] Keep listening after a full page load, where the browser allows it
- [x] Match by sound, understand spelled names, pick a choice by voice
- [x] Work inside web components, and never press what a pop-up covers
- [x] End a sentence by its meaning, not only by silence
- [x] Speech services, with the key kept on the site's server
- [x] Deepgram with a real key, sending recordings
- [ ] Deepgram live, and the other speech services, with a real key
- [ ] Test with real voices, accents and background noise

**Done when**, on the demo sites, at least 90% of 200 test phrases do the right thing, matching takes under 50 ms, and the script is under 18 KB compressed. It was 15 KB before the logo and its effects.

## Step 3: Easy to add

- [x] One script tag for any site
- [ ] Publish to npm
- [ ] `npx webdive init` detects the project, runs the first scan and adds the build step
- [ ] MCP server so a coding agent can do the setup: `scan`, `check`, `edit_route`, `test_command`

**Done when** a new Next.js app and a plain HTML site each go from nothing to working voice in under 5 minutes.

## Step 4: UI (built)

Only the logo, at the top in the middle, with an effect for each phase. No transcript. A bubble opens when the visitor has to answer. `npm run screens` takes new pictures into `docs/ui/`.

## Later, only if needed

AI fallback for vague requests, offline speech, more spoken languages, WebMCP, a browser extension.

## Main risks

| Risk | Answer |
|---|---|
| CodeGraph tested only on tiny apps | Try it on a real project early in step 1 |
| CodeGraph's output changes between versions | Pin the version. All use of it sits in one file |
| Speech recognition mishears page names | Trying every version the browser offers, fuzzy matching, synonyms |
| Microphone stops after a full page load | Test early in step 2 |

## Open decisions

1. Package name: `webdive` was unpublished from npm in 2023, so check that it can be claimed
2. License: MIT suggested
3. English only for version 1: suggested
