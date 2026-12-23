# Tests

Everything follows the four phases of using the library.

| Folder | Phase | Question it answers |
|---|---|---|
| `1-context` | Gather pages and names | Is the site map right? |
| `2-listen` | Speech to text | Did we get the words, and recover from problems? |
| `3-understand` | Text to a decision | Is it the right page or button? Is it fast? |
| `4-act` | Do it | Did the page really change? Did risky actions ask first? |
| `sites.test.ts` | All four | Does every website in `artifacts/` work from start to finish? |

Run all with `npm test`, or one with `npm run test:context`, `test:listen`, `test:understand`, `test:act` or `test:sites`.

Speech is simulated in these tests: they hand the engine the words a browser would hear. Speech services are stand-ins that answer with the messages in their documentation. Use `npm run site <name>` to test with a real microphone, and see [docs/SPEECH.md](../docs/SPEECH.md) to try a real service.

`npm run screens` takes pictures of the logo in each phase, into `docs/ui/`.

## Checkpoints

Each run of the website tests writes a folder in `test/checkpoints/`. The newest 10 are kept. Start with `SUMMARY.md`, which shows the phase that failed, then open that phase:

```
run-<time>/
  SUMMARY.md
  <website>/
    1-context/1-routes-in-code.json   every route CodeGraph found, and why it was kept or dropped
    1-context/2-names-in-code.json    titles and link texts found in the code
    1-context/3-pages-read.json       every page crawled, and what happened
    1-context/4-site-map.json         the final site map, and what was left out
    2-listen.json                     what was said and heard
    3-understand.json                 the options considered, their scores, and the choice
    4-act.json                        what happened, and where it ended
    4-act-failed-<n>.png              the page, when acting failed
```

A context file is missing when that step was not used, such as reading code for a plain HTML site.

`npm run site <name>` saves what you do by hand to `live/<name>.jsonl`, one command per line. These files stay on this computer and are not committed.

## Add a website

1. Put its source in `artifacts/<name>/`.
2. Add the script tag with `data-log="http://localhost:4199/<name>"` to every page.
3. Describe it in `artifacts/<name>/webdive.test.json`: how to run it, what to scan, the pages to expect, and phrases to say. Copy one from a similar website.
