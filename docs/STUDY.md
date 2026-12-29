# Study: a website without typing or clicking

29 December 2026. What stops WebDive from being a full replacement for mouse and keyboard, what makes it slow, and what to do first.

## Result

- **Reach is the biggest gap.** In a test of 33 everyday actions, voice could do 12. The other 21 also fail when the model answers perfectly, so a better model would not help. For 14 of them WebDive has no step at all.
- **Waiting is mostly the model thinking of its first word**: 1.0 to 2.9 seconds. Writing the answer takes about 0.1 second more.
- **Very large pages are slow in our own code**: 0.28 seconds per command with 1,000 table rows. The cause is known and small.
- **Some things a browser never allows by voice**, such as opening the file picker. They need one real press.

## 1. Reach

Each action was tried in Chrome on a small page, twice: with the built-in rules, and with a made-up model that always gives the best possible answer. "No step" means that the fixed list of steps cannot express it.

| Works (12) | Has a step, but fails (7) | No step exists (14) |
|---|---|---|
| Click a button | Slider drawn by the site | Right click |
| Fill a text field | Icon button without a name | Double click |
| Tick a box | Menu that opens on hover | Drag to another list |
| Choose from a list | Sort by a column heading | Read the page aloud |
| Pick a date | Tick a row, by the name in it | Answer a question about the page |
| Browser's own slider | Button in a same-site frame | Read a table row |
| Box that reacts to a click, rules only | Choose a file | Scroll one panel |
| Press Escape | | Scroll to a heading |
| Undo typing | | Zoom a map or drawing |
| Next page of a table, model only | | Copy text |
| Close a pop-up | | Select words |
| Two steps in one sentence, model only | | Bold text |
| | | Play or pause a video |
| | | Pick by a number shown on the screen |

The test pages are small and made by me. The table shows which kinds are missing, not how often people need them. A column heading that is a real button does sort, and the file picker is blocked by the browser itself (section 4).

## 2. Speed

### Where the time goes

Google Gemini 3.5 Flash-Lite, 79 pages in the request, four tries each, in random order:

| Request | Answered | First word | All |
|---|---|---|---|
| Text, names of pages only | 3 of 4 | 1.0 s | 1.3 s |
| Text, pages with descriptions | 2 of 4 | 1.6 s | 1.8 s |
| Recording and text | 4 of 4 | 2.1 s | 2.3 s |
| Shorter answer | 4 of 4 | 2.9 s | 3.0 s |

This is a small sample and the service was busy: 3 of 16 calls failed. The order of the rows is not proof, since a shorter answer cannot really be slower. What is clear in every row is that nearly all of the time is before the first word. So:

- **Not worth it:** streaming the answer, or shortening it. Together they save about 0.1 second.
- **Worth it:** asking earlier, asking less often, and a service that is less busy.
- **Prompt caching does not work now.** All answers reported 0 cached tokens. Our request is about 2,800 tokens. Google lists a minimum of 4,096 for several newer models and none for this one, and promises a lower price, not a shorter wait.

### Large pages

Time to understand one command, without a model:

| Table rows | Elements | Now | Without label lookups |
|---|---|---|---|
| 50 | 909 | 3 ms | 3 ms |
| 300 | 5,409 | 34 ms | 14 ms |
| 1,000 | 18,009 | 280 ms | 46 ms |

For each tick box the browser searches the whole page for its label (`element.labels` in `dom.ts` and `fields.ts`). Reading all labels once and looking them up gives the same answer without that search.

### What helps, best first

| Change | Expected effect |
|---|---|
| **Learned commands.** Remember "sentence, page → steps" when it worked, and do it at once next time | No model at all for repeated commands. Microsoft's [Skim](https://arxiv.org/abs/2605.16565) uses the same idea and reports 33% less waiting |
| **Ask early.** Send the request when the words have stopped changing. Drop the answer if more is said | Hides part of the wait. Costs some extra calls. Not measured yet |
| **Faster service class.** Google's [priority inference](https://aistudio.google.com/docs/priority-inference) | Meant for lower waiting time, at about 80% more. It must be measured first |
| **Read labels once** | 0.23 s on very large pages, nothing on normal ones |
| **Send fewer pages.** Only the likely 20 instead of all | Unclear. Pruning can cost accuracy: [this study](https://arxiv.org/abs/2605.29397) got 2.2 times faster steps but kept 84% of the successes |
| **Know when a sentence ends.** [Smart Turn](https://github.com/pipecat-ai/smart-turn), open source, 8 MB, 23 languages | Fewer cut-off sentences. Runs on a server. A browser version is not described |

## 3. Correctness

**Success messages count as errors.** WebDive reads every `role="alert"` as a problem. Popular message libraries use that role for good news too. After "create user", a message "User created successfully" is reported and remembered as a failure. Reproduced with rules and with a model. The next sentence then starts from a wrong memory, and the visitor may create the user twice. This should be fixed first.

**Boxes that react to a click** are found by the rules, but not when the model names them. The model's click step looks at buttons and cards only.

## 4. Hands-free from start to finish

| Moment | Now | Needed |
|---|---|---|
| Start | Press the logo | Start by itself where the microphone was already allowed, and listen for a wake word |
| Not sure what is meant | Says it can't find it | Numbers on everything that can be pressed: "show numbers", "seven" |
| Reading | Nothing | "Read this", "what is the rent for unit 5" with a spoken answer |
| Checking | A short message | A spoken "done" or "the email is already used", for people who are not looking |
| Correcting | Undo typing | Undo the last step where the site allows it |

- **Numbers are the safety net.** Every hands-free tool has them: Dragon, Voice Control on Apple devices, and the open source [Rango](https://github.com/david-tejada/rango) (MIT), which uses letters. They need no model, no names and no luck, and they solve icon buttons without a name. But people [prefer words to numbers](https://umiacs.umd.edu/publications/comparison-voice-controlled-and-mouse-controlled-web-browsing), so show them only when asked or when nothing fits.
- **A wake word** can run in the browser. [openWakeWord](https://github.com/dscripka/openWakeWord) has community browser versions, and [LiveKit's](https://github.com/livekit/livekit-wakeword) has browser support. Licences of the ready-made models still need a check. A microphone that is always open should stay the visitor's choice.

### What a browser does not allow

[These need a real press or key](https://developer.mozilla.org/en-US/docs/Web/Security/User_activation), and a script cannot fake one: the file picker, writing to the clipboard, full screen, screen sharing, and often a new window. The first permission for the microphone needs one too. For files, a site can offer "use the last uploaded file" or a list of files it already has. "Everything by voice" is not possible in a normal website. "Everything except about five kinds of moments" is.

## 5. Let the site teach WebDive its own actions

Dragging a card, drawing on a map and zooming have no good general answer: every site builds them differently. The site already has a function that does it. So let it say so:

```js
webdive.action({
  name: "move deal",
  about: "Moves a deal to another stage",
  input: { deal: "text", stage: ["New", "In progress", "Closed"] },
  run: ({ deal, stage }) => moveDeal(deal, stage),
});
```

The model may choose from these the same way it chooses buttons. One such action replaces a chain of clicks, so it is also faster and more certain.

Chrome is testing the same idea as [WebMCP](https://groups.google.com/a/chromium.org/g/blink-dev/c/gmYffo5WOE8): tried out in versions 149 to 156, with 157 as the estimated release. Its function names still differ between documents, so keep our own small function and connect it to WebMCP later.

## 6. Other people's work

| Source | Finding | What to take |
|---|---|---|
| [Voice against mouse](https://umiacs.umd.edu/publications/comparison-voice-controlled-and-mouse-controlled-web-browsing), 2000, 18 people | Voice took about 50% longer for some tasks. People liked words more than numbers | One sentence must replace several clicks, or voice stays slower |
| [Skim](https://arxiv.org/abs/2605.16565), 2026 | Known paths first, full agent as backup: 33% less waiting, 1.9 times cheaper | Learned commands |
| [Agent JIT](https://arxiv.org/abs/2605.21470), 2026 | Turns a task into a checked plan once: 10 times faster than Browser-Use | The site's own actions |
| [Observation reduction](https://arxiv.org/abs/2605.29397), 2026 | Shorter pages are faster, but lose some successes | Cut only what is not a target, and test it |
| [DexAssist](https://arxiv.org/abs/2411.12214), 2024, 3 shops | Checking each action: about 36 points more accurate | We check with code. It must be right about success too (section 3) |
| [Rango](https://github.com/david-tejada/rango) | Letters on everything, plus hover, copy, scroll and right click | Numbers, and its list of actions |

I read the summaries of the papers, not the full texts. Their speed-ups are against slow agents, so they will not carry over one to one.

## 7. Plan

| Step | What | Size | Measure |
|---|---|---|---|
| 1. Trust | Success messages are not errors. Model may click boxes. Labels read once | Small | Tests; 1,000 rows under 60 ms |
| 2. Reach | "Show numbers". Tick a row, sort, scroll to a heading or panel, hover, drawn sliders, same-site frames, right and double click | Medium | 12 of 33 becomes about 23 |
| 3. Site actions | `webdive.action`, for dragging, maps and shortcuts | Medium | Tasks done in one step |
| 4. Speed | Learned commands, then asking early. Measure the priority class | Medium | Half of repeated commands under 0.3 s |
| 5. Answers | Read aloud, and answer from what is on the page | Medium | Right answers on a fixed list |
| 6. Hands-free start | Start by itself, wake word, spoken confirmations | Large | A whole task without touching anything |

The targets are goals, not predictions. Keep the 33 actions as a permanent test, so that reach is a number that can only go up.

**Not advised now:** screenshots for the model (slower, and names in the page are exact), several agents working together (more calls, more waiting), and training our own model (no data yet).

## Not measured

Real people and real voices, Safari, Firefox and phones, and how long the browser itself takes to finish hearing a sentence.
