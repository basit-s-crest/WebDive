# Architecture

How WebDive turns a spoken sentence into something that happens on a page, why it is built this way, and what was left out on purpose.

## The loop

```mermaid
flowchart TD
  Mic[Microphone] --> Speech[1 Listen: speech to text, and the recording]
  Speech --> Gate{2 Decide: simple and certain?}
  Gate -- yes --> Act
  Gate -- no --> Context[3 Gather: page, memory, task so far]
  Context --> Server[4 Understand: your server, known names, language model]
  Server --> Check[5 Check: only known steps on things that exist]
  Server -. no answer .-> Rules[Built-in rules]
  Rules --> Check
  Check --> Act[6 Act: fill, click, open, search]
  Act --> Look[7 Look again: did the page accept it?]
  Look -- more to do --> Context
  Look -- done --> Memory[8 Remember]
  Memory -. next sentence .-> Context
```

| Part | File | Job |
|---|---|---|
| 1 Listen | `speech.ts`, `cloud.ts` | Text while someone speaks, and the recording for the model |
| 2 Decide | `match.ts`, `phrases.ts`, `input.ts` | "Scroll down" or an exact button name is done at once, without a server |
| 3 Gather | `dom.ts`, `memory.ts` | Describe the page as it is now, never from a hand-written file |
| 4 Understand | your server, `assist.ts` for the contract | Return steps from a fixed list |
| 5 Check | `assist.ts`, `engine.ts` | Drop what is not on the page. Ask before anything risky |
| 6 Act | `forms.ts`, `engine.ts` | Do it the way a person would, so the site's own code runs |
| 7 Look again | `settled` and `problems` in `dom.ts` | Wait until the page is quiet, read its error messages, continue the task |
| 8 Remember | `memory.ts` | A sliding window of what was said and done |

## Three kinds of context

| | Lives for | Holds | Limit |
|---|---|---|---|
| Page | One question to the server | Title, pop-up, tab, step, problems, fields, buttons, cards | 60 fields, 80 buttons, 8 cards. What is on the screen goes first |
| Task | One sentence | What was already done for it | 6 rounds |
| Conversation | The browser tab | What was said, what was done, where, when | 10 commands, 5 minutes, 2,000 characters |

The site map is a fourth, fixed kind: the names of pages, found by scanning the code or crawling the site.

## Decisions

**Look again after each part, instead of one plan.** "Add a user called Asha" starts on a page without that form. A plan made in advance has to guess what comes next. So the server answers with the steps it can see and `more: true`, and is asked again on the new page. It stops after 6 rounds, when it repeats itself, or when the visitor says "stop".

**Say what the page answered.** Pressing "Save" is not the same as saving. After a button, new error messages on the page are reported, and remembered for "fix that".

**The model picks, it does not act.** It can only choose from seven kinds of steps, and only name things that are on the page. It never writes code or selectors.

**Simple commands stay local.** They take milliseconds, cost nothing and work when the model is down.

**One model call per round.** Separate planner and navigator agents make more calls. A person who is speaking will not wait for that.

**Rules are the backup.** When the model fails, the built-in rules try. After several failures the server should stop asking for a while, so that nobody waits for nothing.

## Safety

- Text on a page is data. It can still influence a model that reads it, and in a task over several pages the next steps are chosen after reading a new page. So the limits are in code, not in the prompt: known steps only, this site only, no password or payment fields.
- Deleting and similar always ask first. Buttons that send, save or create ask first unless the visitor said that word.
- Values typed by hand, and secrets, are not sent or remembered.
- Your server checks the signed-in user. WebDive gives nobody access to more than they had.

## Measuring

Model answers vary, so unit tests are not enough. Keep a list of real sentences with the answer you expect, run it against the real model after changing the prompt or the model, and count right, wrong and no answer separately. Add each sentence that fails in practice.

## Where the ideas come from

| Source | What we took | What we did not |
|---|---|---|
| [Page Agent](https://github.com/alibaba/page-agent) | An agent inside the page that reads the DOM as text, in an observe, think, act loop | Up to 40 steps by default. Ours is 6, because someone is waiting |
| [Agent-E](https://arxiv.org/abs/2407.13032) | Report what changed after each action. Shrink the page before sending it | Its planner and navigator agents: about 25 model calls and 150 seconds for a task that succeeds |
| [AgentOccam](https://arxiv.org/abs/2410.13825) | Better input and a simple list of actions, before adding more agents | |
| [Rasa CALM](https://rasa.com/docs/learn/concepts/calm/) | The model interprets, fixed code decides what happens | Hand-written flows for each task. They would have to be made for every site |
| [Design Patterns for Securing LLM Agents](https://arxiv.org/abs/2506.08837) | A fixed set of actions, and confirmation for sensitive ones | Its strict form, in which the model never sees page text after planning. Tasks over several pages need that text |
| [LiveKit Agents](https://docs.livekit.io/agents/models/pipelines/) and [Pipecat](https://github.com/pipecat-ai/pipecat) | Separate, replaceable parts for listening and understanding | The frameworks. They are for spoken conversations through a media server. We need no spoken answers |

## Left out on purpose

| Idea | Why not now | When it would be needed |
|---|---|---|
| Vector database | The window and the page fit in one request | Searching thousands of help pages or records by meaning |
| LangChain or another agent framework | The loop is about 50 lines | Many models and tools with their own state |
| Screenshots for the model | Slower, and the DOM has the exact names | Maps, drawings and canvas pages |
| Memory across days | Privacy, and old commands mislead | People asking for their usual report |
| Spoken answers | The logo and a short message are enough | Visitors who cannot see the screen |

## Known limits

- A full page load ends a task that is still running. The site should change pages with its own router, through `webdive:navigate`. The conversation is kept.
- Error messages are found when the page marks them with `role="alert"` or `aria-invalid`. Tabs and steps need `aria-selected` and `aria-current="step"`.
