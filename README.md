# WebDive

Voice control for any website. Add one script, and visitors can say "open pricing", "show product 42", "add the lantern to my cart" or "set city to Pune".

- **Works with any stack.** It runs on the finished page, so the site can be built with any language or framework.
- **Learns the site by itself.** A scan reads the routes from the source code, or crawls the running site.
- **No AI model needed.** Commands are matched in the browser, with no cost per command. You can add one as a [fallback](#get-help-from-your-server).
- **Small.** About 30 KB compressed.
- **Careful.** It never fills in passwords or payment details, and asks before risky actions.

> **Status: early development.** It is not on npm yet, so use it from this repository.

**Contents:** [How it works](#how-it-works) · [Quick start](#quick-start) · [Add it to a site](#add-it-to-a-site) · [What visitors see](#what-visitors-see) · [What people can say](#what-people-can-say) · [Speech to text](#speech-to-text) · [Adjust it](#adjust-it) · [Debugging](#find-out-why-something-went-wrong) · [Limits](#limits) · [Development](#development) · [Status](#status)

## How it works

```
Before the site ships                         In the visitor's browser

source code ── CodeGraph ─┐                   mic ── speech to text
                          ├── site map ─────────────► match ── act
running site ── crawl ────┘                             ▲
                                              buttons, links and fields
                                              on the current page
```

1. **Context:** a scan gathers pages and their names into `webdive.manifest.json`, the site map.
2. **Listen:** speech becomes text, in the browser or through a speech service you choose.
3. **Understand:** the text is matched to a page, button, field or key, by spelling and then by sound.
4. **Act:** the page opens, the button is clicked or the field is filled in.

## Quick start

Needs Node 22.18 or later, and Chrome or Edge.

```
git clone https://github.com/basit-s-crest/WebDive.git
cd WebDive
npm install
npm run site html-shop
```

Open the address it prints, click the logo at the top and speak. The terminal shows each phase as it happens.

`npm run site` lists every test website. Those built with a framework need `npm install --prefix artifacts/<name>` first.

## Add it to a site

1. Build WebDive, from this repository's folder:

   ```
   npm install
   npm run build
   ```

2. Map the site, from the same folder:

   | Your site | Command |
   |---|---|
   | You have the source code | `npx webdive scan --src <project folder> --file <public folder>/webdive.manifest.json` |
   | WordPress, a CMS, or no source | `npx webdive scan --url http://localhost:3000 --file <public folder>/webdive.manifest.json` |
   | A folder of built HTML | `npx webdive scan --dir <folder> --file <folder>/webdive.manifest.json` |

   Use both `--src` and `--url` for the best names. Add `--render` if the site renders with JavaScript.

3. Copy `packages/core/dist/webdive.js` to the site's public folder.
4. Add this to every page:

   ```html
   <script src="/webdive.js" data-manifest="/webdive.manifest.json" defer></script>
   ```

The site must use HTTPS, or `localhost`. Reading source code creates a `.codegraph` folder in that project, which speeds up the next scan.

**The site map is public.** Leave private pages out with `--exclude "/admin/**"`.

### Commands

| Command | What it does |
|---|---|
| `webdive scan` | Creates or updates the site map, and keeps your manual changes |
| `webdive check` | Exits with 1 when the site map is out of date. Takes the same options as `scan` |
| `webdive inspect` | Prints the site map |

`npx webdive --help` lists every option.

## What visitors see

A logo at the top of the page, in the middle. Click it to start or stop listening, or drag it somewhere else. It stays where it was put on that site.

![The logo in each phase, on a light and a dark page](docs/ui/phases.png)

| Phase | Effect |
|---|---|
| Listening | Blue, with waves going out. Faster while it hears words |
| Going to a page | Grey-white, the pointer flies and a trail circles the logo, until the next page is there |
| Filling in | Grey-white, with typing dots |
| Clicking or scrolling | Grey-white, the pointer taps |
| Not understood | Blue, shakes its head |

What was said is never shown. A small bubble opens only when the visitor has to do something: confirm a risky action, pick from choices, fill in a password by hand, or type because voice is not available. Screen readers hear every result. Visitors who ask their device for less motion get the same colors without movement.

## What people can say

| To | Say |
|---|---|
| Open a page | "open pricing", "show product 42" |
| Click | "click monthly", "add the lantern to my cart" |
| Move around | "scroll down", "go back", "go to the top" |
| Search | "search for red shoes". On a list of projects, "search for project Riverside" looks for "Riverside" |
| Type | "in first name add John", "first name is John", "type John in the name field", or "type hello" for the field in use |
| Fill in several | "first name John last name Smith role user" |
| Replace or clear | "set city to Pune", "clear the city field" |
| Fix a mistake | "undo that" |
| Choose | "choose India as the country", "select family" |
| Tick | "tick I agree", "turn off dark mode" |
| Use keys | "next field", "press enter", "press escape", "press down" |
| Send a form | "submit the form" |

Emails, phone numbers, dates and times are turned into the form a field needs: "john at gmail dot com", "5th of March 2027".

**Passwords, card and bank numbers, PINs and one-time codes** are never filled in by voice. The visitor is asked to do it by hand.

Say "the second one" to pick from choices, or spell a name: "open p r y o r".

## Speech to text

The browser listens by default. For better accuracy, or the same result in every browser, use Deepgram, Soniox, AssemblyAI, ElevenLabs, Speechmatics, OpenAI, Groq, Sarvam, Azure, Google, your own Whisper server or your own function. The key stays on your server.

Setup, and how misheard words are fixed: [docs/SPEECH.md](docs/SPEECH.md). Deepgram has been tried with a real key, sending recordings. The others are written from their documentation and have not been tried with real keys yet.

## Adjust it

- **Names:** add `synonyms` in the site map and list `"synonyms"` under that entry's `locked`, so scans keep them. Entries with `"source": "manual"` are never removed.
- **What pages are for:** add a `description` in the site map, one short sentence per page, and list `"description"` under `locked`. With it, "where do I see who opened my emails" can find a page called Email Stats.
- **What pages have:** a scan fills in `features`, the names of buttons, tabs and menu items, from the code of each page and the components it uses. List `"features"` under `locked` to keep your own. They are public too.
- **Buttons:** `data-voice="Add to cart"` sets the name, `data-voice-synonyms="buy this"` adds phrases, `data-voice-destructive` asks first.
- **Fields:** `data-voice` and `data-voice-synonyms` name a field too.
- **Off limits:** `data-voice-off` stops voice from clicking or filling in anything inside that element.
- **Place and size:** set `--webdive-top` (16px), `--webdive-left` (50%, the middle of the logo) and `--webdive-size` (52px) on `webdive-voice` in the site's CSS. `--webdive-color` changes the bubble's highlights.
- **Code:** `webdive.run("open pricing")` runs a command from a script. `webdive.log` holds the latest 50 commands and how each was understood.

## Get help from your server

Off by default. For sentences the rules don't understand, WebDive can ask an address on your own site, which can look up names or ask a language model:

```html
<script src="/webdive.js" data-assist="/api/voice-assist" defer></script>
```

Or set a function, for example to use your app's own request code: `webdive.assist = async (request) => answer` (after the `webdive:ready` event).

### Let a language model go first

By default the rules go first, and your server is asked about the rest. Add `data-assist-first` to turn that around:

```html
<script src="/webdive.js" data-assist="/api/voice-assist" data-assist-first data-assist-audio defer></script>
```

- **Still done at once, without asking:** yes and no, scroll, back, undo, naming a field, the exact name of a page or button, key presses such as "press enter", and text for a field that is clearly named, such as "set city to Pune" or "clear email".
- **Names** of people, projects and the like are typed at once too. Your server is still asked, and a better spelling replaces the first one a moment later, unless the field was changed since.
- **Everything else** goes to your server first. This handles sentences such as "remove the and", "no, not Ann but Anne" and "swap the first and last name". When it fails, answer `{ "failed": true }` and the rules take over.
- **`data-assist-audio`** also sends the sentence as `audio`: up to 15 seconds of WAV in base64. Browsers often write ordinary words where a name was said, and a model that hears the sound can do better. Host `webdive-cloud.js` next to `webdive.js`. It is not used on phones, where only one listener can use the microphone.
- `cards` are choices drawn as cards with a title and a description, in the order of the page, so that "the second option" has a meaning. Lists of more than 8 are left out.
- `current` is the field in use, and values that voice wrote are included. Values typed by hand are not.
- `page` also has the pop-up in front (`dialog`), the open `tab` and the `step` of a wizard, when the page marks them for screen readers.
- `pagesAbout` says what pages are for and what they have, by name: "People who can sign in. Has: Create user, Export". It comes from `description` and `features` in the site map. On a site with more than 12 pages it covers the 8 that fit the sentence best, and `pages` lists the names of all of them, the likely ones first. `page.about` says the same about the open page.
- Several sentences can be said in a row. They are done in order.

A language model takes seconds, not milliseconds, and costs money per sentence.

### Tasks over several pages

"Add a new user called Asha" may start on a page without that form. Answer with the steps that lead there and `more: true`:

```json
{ "steps": [{ "do": "open", "path": "/users", "label": "Users" }], "more": true }
```

WebDive does them, waits for the page, and asks again with the new page and `task: { done: ["open Users"], round: 1 }`. Leave `more` out with the last steps, or answer without steps when nothing is left. It stops after 6 rounds, or when someone says "stop". Change pages with your own router for this, because a full page load ends the task.

After a button is pressed, errors the page shows with `role="alert"` or `aria-invalid` are told to the visitor and sent as `page.problems`.

How it all fits together, and why: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### What it remembers

`before` is a sliding window of the latest commands, so that "do the same for last name", "again" and "no, the other one" have a meaning. Each has what was said, what was done and how long ago. It keeps at most 10 commands, from the last 5 minutes, up to 2,000 characters. The oldest go first.

It survives a page load, in this tab's session storage. Passwords, values typed by hand and talk that was not a command are left out. When someone signs out, call `webdive.memory.clear()`.

### What it gets and answers

**It gets** the sentence (`text`, `alsoHeard`), the `page`, the names of `fields`, `buttons` and `pages`, and the last commands (`before`). After a search on a list page it gets `search: { query, kind }` instead, so that the server can correct the spelling of a name.

**It answers** with JSON. All keys are optional, and `{}` means "I don't know":

```json
{
  "steps": [
    { "do": "fill", "field": "First name", "value": "Asha" },
    { "do": "replace", "field": "Notes", "from": "and and", "to": "and" },
    { "do": "clear", "field": "Phone" },
    { "do": "click", "name": "Next" },
    { "do": "open", "name": "Settings" },
    { "do": "open", "path": "/orders/7", "label": "Order 7" },
    { "do": "search", "value": "Riverside" }
  ],
  "choices": [{ "label": "Riverside North", "path": "/places/1" }],
  "say": "Which day?",
  "heard": "what was really said, for the log"
}
```

- Steps are checked against the page. Other steps, other sites and secret fields are refused.
- Deleting asks first. So does a button such as Send or Save, unless the visitor said that word.
- Values typed by hand are not sent, and secret fields are left out. Sentences in which the browser hears a password, PIN, code or card number stay there. It can mishear one, so tell visitors not to say secrets aloud. The latest commands are sent, and they can include what someone just said into a form.
- An answer that takes over 10 seconds is ignored. Without `data-assist-first`, so is one that comes after the next command.
- Your server must check who is asking and limit how often. Keep the model's key there. If it passes sentences to another company, tell your visitors.

## Find out why something went wrong

| Phase | What happens | Look at |
|---|---|---|
| 1. Context | Pages and names are gathered into the site map | `webdive scan --checkpoints <folder>` saves what each step found, and why a page was dropped |
| 2. Listen | Speech becomes text | `heard` in the log: every version the browser offered |
| 3. Understand | Text is matched to a page or button | `understood`: the options considered and their scores |
| 4. Act | The page opens or the button is clicked | `did`: the result and message |

To save the log while you develop, add `data-log="<your address>"` to the script tag. Each entry is sent there as JSON. Without it, the log never leaves the page. Entries contain what people said, including what they type into forms, so don't use it on a public site without telling visitors. Commands for a secret field are hidden, but only when the field was recognized.

## Limits

- Some browsers, including Chrome by default, send speech to their own server to turn it into text.
- Pages found by a word, such as `/products/red-shoes`, open by voice only when a link to them is on the page.
- Voice can't open the file picker, go full screen, drag and drop, open menus that only react to hovering, or use content embedded from another site.
- Commands are in English. Page names can be in any language.

## Development

| Folder | What it holds |
|---|---|
| `packages/manifest` | The site map format |
| `packages/scanner` | Finds pages and names |
| `packages/cli` | The `webdive` command |
| `packages/core` | What runs in the browser |
| `packages/server` | Keeps the key when you use a speech service |
| `artifacts` | Source of the test websites |
| `test` | Tests, one folder per phase |
| `docs` | [Plan](docs/PLAN.md) and [speech guide](docs/SPEECH.md) |

The tests need the test websites' packages:

```
npm install --prefix artifacts/express-restaurant
npm install --prefix artifacts/next-shop
npm install --prefix artifacts/react-signup
npm install --prefix artifacts/vue-clinic
npm test
```

To run one phase, use `npm run test:context`, `test:listen`, `test:understand` or `test:act`. `npm run test:sites` takes every website through all four. Each website run saves what happened at each phase. See [test/README.md](test/README.md).

**Test websites:** plain HTML, a plain JavaScript app, Next.js, Vue, React and Express run from start to finish. Laravel is only tested for reading its routes.

## Status

**Built:** scanning, voice navigation, clicking, form filling, keyboard commands, sound matching, speech services, the logo with its effects, and the tests.

**Tried on real projects:** [shadcn-admin](https://github.com/satnaing/shadcn-admin) (React), [Wagtail's bakery demo](https://github.com/wagtail/bakerydemo) (Django) and a [WooCommerce demo shop](https://github.com/woocommerce/woo-demo-blueprints) (WordPress), on a developer's computer, with computer-made voices through Deepgram.

**Not tested yet:** real people, accents, live listening and other speech services with real keys, Safari, Firefox and phones, and large projects.

**Next:** a setup command (`webdive init`), an MCP server so coding agents can do the setup, and publishing to npm. See [the plan](docs/PLAN.md).

## License

Not chosen yet.
