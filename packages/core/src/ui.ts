import { Engine, type EngineOptions, type Result } from "./engine.js";
import { LOGO } from "./icon.js";
import { STYLE } from "./style.js";

export const TAG = "webdive-voice";

/** What the logo shows. style.ts has the effect for each. */
type Phase = "idle" | "listen" | "hear" | "go" | "fill" | "press" | "ask" | "miss";
const WORKING: Phase[] = ["go", "fill", "press"];
/** Commands take a few milliseconds, so keep the effect up long enough to be seen. */
const WORK_TIME = 800;
const PLACE = "webdive:place";

/** The logo, and a bubble that only opens when the visitor has to answer. It only shows what the engine reports. */
export function createWidget(options: Omit<EngineOptions, "own"> = {}): { element: HTMLElement; engine: Engine } {
  const element = document.createElement(TAG);
  const root = element.attachShadow({ mode: "open" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(STYLE);
  root.adoptedStyleSheets = [sheet];

  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, attributes: Record<string, string> = {}) => {
    const node = document.createElement(tag);
    node.className = className;
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  };
  const logo = make("button", "logo", { type: "button", "aria-label": "Voice control", "aria-pressed": "false", "data-phase": "idle" });
  logo.append(new DOMParser().parseFromString(LOGO, "image/svg+xml").documentElement);
  const bubble = make("div", "bubble quiet");
  const answer = make("p", "answer", { role: "status" });
  const choices = make("div", "choices");
  const form = make("form", "");
  const input = make("input", "", { type: "text", placeholder: "Type a command", "aria-label": "Type a command", autocomplete: "off" });
  form.append(input);
  form.hidden = true;
  bubble.append(answer, choices, form);
  root.append(logo, bubble);

  const engine = new Engine({ ...options, own: element });
  /** Voice is not available, so the visitor types. */
  let typing = false;
  /** A question or choices are waiting for an answer. */
  let asking = false;
  let confirming = false;
  let leaving = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const show = (phase: Phase, time?: number) => {
    clearTimeout(timer);
    logo.dataset["phase"] = phase;
    if (time) timer = setTimeout(rest, time);
  };
  const rest = () => {
    if (leaving) {
      leaving = false; // The next page is loading. Give up if it never comes, as with a download.
      timer = setTimeout(rest, 10_000);
    } else show(asking ? "ask" : engine.listening ? "listen" : "idle");
  };
  const leave = () => { leaving = true; };

  const say = (text: string, open: boolean, buttons: [string, () => void][] = []) => {
    answer.textContent = text;
    form.hidden = !typing;
    choices.replaceChildren(...buttons.map(([label, run]) => {
      const button = make("button", "choice", { type: "button" });
      button.textContent = label;
      button.addEventListener("click", run);
      return button;
    }));
    bubble.classList.toggle("quiet", !open && !typing);
    place();
  };
  /** Keep the bubble on the screen, wherever the logo is. */
  const place = () => {
    const { left, top, width } = logo.getBoundingClientRect();
    const middle = left + width / 2;
    const half = bubble.offsetWidth / 2 + 8;
    bubble.style.translate = `${Math.max(half, Math.min(middle, innerWidth - half)) - middle - bubble.offsetWidth / 2}px`;
    bubble.classList.toggle("above", top > innerHeight / 2);
  };

  engine.on("listening", (on) => {
    logo.setAttribute("aria-pressed", String(on));
    asking = false;
    if (on) typing = false;
    say(on ? "Listening" : "", false);
    if (!WORKING.includes(logo.dataset["phase"] as Phase)) rest();
  });
  engine.on("transcript", ({ final }) => {
    if (final) addEventListener("beforeunload", leave, { once: true });
    else if (!WORKING.includes(logo.dataset["phase"] as Phase)) show("hear", 900);
  });
  engine.on("result", ({ status, message, choices: offered, effect, notice, later }: Result) => {
    // Talk in between does not lose the choices on offer.
    if (status === "none" && !notice && asking && choices.childElementCount && !confirming) return show("miss", 500);
    confirming = status === "confirm";
    asking = confirming || status === "choices";
    say(message, asking || notice === true, confirming
      ? [["Yes", () => void engine.confirm(true)], ["No", () => void engine.confirm(false)]]
      : (offered ?? []).map((c) => [c.label, () => void c.run()]));
    if (effect) show(effect, later ? 60_000 : WORK_TIME); // The end of it changes the logo sooner.
    else if (status === "none") show("miss", 500);
    else rest();
  });
  engine.on("lost", (text) => {
    if (!asking) say(text, false);
    show("miss", 500);
  });
  engine.on("problem", (text) => {
    typing = true;
    say(text, true);
    rest();
  });
  // Coming back with the browser's back button shows the page as it was left.
  addEventListener("pageshow", () => {
    leaving = false;
    rest();
  });

  let grip: { x: number; y: number } | undefined;
  let dragged = false;
  const moveTo = (x: string, y: string) => {
    element.style.setProperty("--x", x);
    element.style.setProperty("--y", y);
  };
  try {
    const [x, y] = localStorage.getItem(PLACE)?.split(" ") ?? [];
    if (x && y) moveTo(x, y);
  } catch {
    // Storage can be blocked. It then starts in its usual place.
  }
  logo.addEventListener("pointerdown", ({ clientX, clientY, button, pointerId }) => {
    dragged = false;
    if (button !== 0) return;
    grip = { x: clientX, y: clientY };
    logo.setPointerCapture(pointerId); // A quick drag leaves the logo before it can follow.
  });
  logo.addEventListener("pointermove", ({ clientX: x, clientY: y }) => {
    if (!grip || (!dragged && Math.hypot(x - grip.x, y - grip.y) < 6)) return;
    dragged = true;
    moveTo(`${((x / innerWidth) * 100).toFixed(2)}%`, `${(((y - logo.offsetHeight / 2) / innerHeight) * 100).toFixed(2)}%`);
    place();
  });
  const drop = () => {
    grip = undefined;
    if (!dragged) return;
    try {
      localStorage.setItem(PLACE, `${element.style.getPropertyValue("--x")} ${element.style.getPropertyValue("--y")}`);
    } catch {
      // It then goes back to its usual place on the next page.
    }
  };
  logo.addEventListener("pointerup", drop);
  logo.addEventListener("pointercancel", drop);

  logo.addEventListener("click", () => {
    if (dragged) dragged = false;
    else if (engine.listening) engine.stop();
    else if (engine.canListen) engine.start();
    else {
      typing = !typing;
      say(typing ? "Voice is not available in this browser" : "", false);
      if (typing) input.focus();
    }
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = input.value.trim();
    input.value = "";
    if (text) engine.run(text);
  });
  root.addEventListener("keydown", (event) => {
    event.stopPropagation(); // Keep the site's keyboard shortcuts out of our text box.
    if ((event as KeyboardEvent).key !== "Escape") return;
    engine.stop();
    typing = asking = false;
    say("", false);
    rest();
    logo.focus();
  });
  return { element, engine };
}
