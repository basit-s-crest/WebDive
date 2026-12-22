/** Placeholder design. Sites can set --webdive-color, --webdive-side and --webdive-bottom. */
export const STYLE = `
:host { all: initial; position: fixed; inset-inline-end: var(--webdive-side, 20px); bottom: var(--webdive-bottom, 20px); z-index: 2147483000;
  display: flex; flex-direction: column; align-items: flex-end; gap: 12px; color-scheme: light dark;
  --accent: var(--webdive-color, #5b5bf0); --surface: light-dark(#fff, #1d1d22); --text: light-dark(#1b1b20, #f2f2f5); --soft: light-dark(#63636e, #a5a5b1); --line: light-dark(#dedee5, #3a3a43);
  font: 15px/1.45 system-ui, sans-serif; color: var(--text); }
@media print { :host { display: none; } }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.mic { width: 56px; height: 56px; padding: 15px; border: 0; border-radius: 50%; background: var(--accent); color: #fff; cursor: pointer; box-shadow: 0 4px 16px rgb(0 0 0 / .25); }
.mic svg { display: block; width: 100%; height: 100%; }
.mic[aria-pressed=true] { animation: pulse 1.6s ease-out infinite; }
@keyframes pulse { from { box-shadow: 0 0 0 0 var(--accent); } to { box-shadow: 0 0 0 18px transparent; } }
.panel { width: min(300px, calc(100vw - 40px)); padding: 14px; border: 1px solid var(--line); border-radius: 14px; background: var(--surface); box-shadow: 0 8px 28px rgb(0 0 0 / .18); }
p { margin: 0 0 8px; overflow-wrap: anywhere; }
p:empty { display: none; }
.heard { color: var(--soft); }
.partial { font-style: italic; }
.answer { font-weight: 600; }
.choices { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
.choices:empty { display: none; }
.choice { padding: 6px 12px; border: 1px solid var(--line); border-radius: 8px; background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
.choice:hover { border-color: var(--accent); }
input { width: 100%; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; background: none; color: inherit; font: inherit; }
input::placeholder { color: var(--soft); opacity: 1; }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { .mic[aria-pressed=true] { animation: none; box-shadow: 0 0 0 6px color-mix(in srgb, var(--accent) 35%, transparent); } }
`;
