import { Engine, type EngineOptions, type Result } from "./engine.js";
import { MIC_ICON } from "./icon.js";
import { STYLE } from "./style.js";

export const TAG = "webdive-voice";

/** The mic button and panel. It only shows what the engine reports, so it can be redesigned freely. */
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
  const panel = make("div", "panel", { role: "region", "aria-label": "Voice control" });
  const heard = make("p", "heard");
  const answer = make("p", "answer", { role: "status" });
  const choices = make("div", "choices");
  const form = make("form", "type");
  const input = make("input", "", { type: "text", placeholder: "Or type a command", "aria-label": "Type a command", autocomplete: "off" });
  const mic = make("button", "mic", { type: "button", "aria-label": "Voice control", "aria-pressed": "false" });
  mic.append(new DOMParser().parseFromString(MIC_ICON, "image/svg+xml").documentElement);
  form.append(input);
  panel.append(heard, answer, choices, form);
  root.append(panel, mic);
  panel.hidden = true;

  const engine = new Engine({ ...options, own: element });
  const say = (text: string, buttons: [string, () => void][] = []) => {
    panel.hidden = false;
    answer.textContent = text;
    choices.replaceChildren(...buttons.map(([label, run]) => {
      const button = make("button", "choice", { type: "button" });
      button.textContent = label;
      button.addEventListener("click", run);
      return button;
    }));
  };
  const hint = () => say(engine.canListen ? "Listening. Try:" : "Type a command, such as:", engine.suggestions().slice(0, 3).map((s) => [s, () => void (s.includes("…") ? input.focus() : engine.run(s))]));

  engine.on("listening", (on) => {
    mic.setAttribute("aria-pressed", String(on));
    if (on) {
      heard.textContent = "";
      hint();
    } else if (!panel.contains(root.activeElement)) panel.hidden = true;
  });
  engine.on("transcript", ({ text, final }) => {
    panel.hidden = false;
    heard.textContent = text;
    heard.classList.toggle("partial", !final);
  });
  engine.on("result", (result: Result) => {
    const buttons: [string, () => void][] = result.status === "confirm"
      ? [["Yes", () => void engine.confirm(true)], ["No", () => void engine.confirm(false)]]
      : (result.choices ?? []).map((c) => [c.label, () => void c.run()]);
    say(result.message, buttons);
  });
  engine.on("problem", (text) => say(text));

  mic.addEventListener("click", () => {
    if (engine.listening) engine.stop();
    else if (engine.canListen) engine.start();
    else if (panel.hidden) {
      hint();
      input.focus();
    } else panel.hidden = true;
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
    panel.hidden = true;
    mic.focus();
  });
  return { element, engine };
}
