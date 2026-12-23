/** Sites can set --webdive-top, --webdive-left, --webdive-size and --webdive-color. --x and --y are where a visitor dragged it. */
export const STYLE = `
:host { all: initial; --size: var(--webdive-size, 52px); --half: calc(var(--size) / 2 + 8px); --accent: var(--webdive-color, #1583cf);
  position: fixed; z-index: 2147483000; width: var(--size); height: var(--size); translate: -50% 0;
  left: clamp(var(--half), var(--x, var(--webdive-left, 50%)), calc(100% - var(--half))); top: clamp(8px, var(--y, var(--webdive-top, 16px)), calc(100% - var(--size) - 8px));
  color-scheme: light dark; font: 15px/1.45 system-ui, sans-serif; color: light-dark(#1b1b20, #f2f2f5); --line: light-dark(#dedee5, #3a3a43); }
@media print { :host { display: none; } }
* { box-sizing: border-box; }
[hidden] { display: none !important; }

.logo { display: block; width: 100%; height: 100%; padding: 0; border: 0; border-radius: 50%; background: none; cursor: pointer; touch-action: none; }
svg { display: block; width: 100%; height: 100%; overflow: visible; pointer-events: none; transition: filter .3s; filter: drop-shadow(0 2px 5px rgb(0 40 80 / .35)); }
svg * { transform-box: fill-box; transform-origin: center; }
.wave, .orbit { fill: none; opacity: 0; stroke-width: 7; stroke: #2bb8ea; }
.orbit { stroke: #55636f; stroke-width: 11; stroke-linecap: round; stroke-dasharray: 230 612; }
.dots { fill: #55636f; opacity: 0; }

/* Listening: blue, with waves going out. Hearing words: the waves and the logo move faster. */
[data-phase=listen] svg, [data-phase=ask] svg { animation: breathe 2.4s ease-in-out infinite; }
[data-phase=hear] svg { animation: breathe .5s ease-in-out infinite; }
[data-phase=listen] .wave { animation: wave 2.4s ease-out infinite; }
[data-phase=hear] .wave { animation: wave .9s ease-out infinite; }
[data-phase=listen] .late { animation-delay: 1.2s; }
[data-phase=hear] .late { animation-delay: .45s; }

/* Working: grey-white. */
[data-phase=go] svg, [data-phase=fill] svg, [data-phase=press] svg { filter: grayscale(1) brightness(1.22) drop-shadow(0 2px 6px rgb(0 0 0 / .45)); }
/* Going to a page: the pointer flies ahead and a trail circles the logo. */
[data-phase=go] .orbit { opacity: 1; animation: spin .9s linear infinite; }
[data-phase=go] .pointer { animation: fly .9s ease-in-out infinite; }
/* Filling in: typing dots. */
[data-phase=fill] .pointer { opacity: 0; }
[data-phase=fill] .dots { opacity: 1; }
[data-phase=fill] .dots * { animation: type .7s ease-in-out infinite; }
[data-phase=fill] .dots :nth-child(2) { animation-delay: .12s; }
[data-phase=fill] .dots :nth-child(3) { animation-delay: .24s; }
/* Pressing or scrolling: the pointer taps. */
[data-phase=press] .pointer { animation: tap .6s ease-in-out infinite; }
[data-phase=press] .wave:not(.late) { stroke: #55636f; animation: wave .6s ease-out infinite; }
/* Not understood: shakes its head. */
[data-phase=miss] svg { animation: shake .5s; }

@keyframes breathe { 50% { transform: scale(1.07); } }
@keyframes wave { from { opacity: .8; transform: scale(1); } to { opacity: 0; transform: scale(1.5); } }
@keyframes spin { to { transform: rotate(1turn); } }
@keyframes fly { 45% { opacity: 1; transform: translate(-45px, -45px); } 50% { opacity: 0; transform: translate(-55px, -55px); } 51% { opacity: 0; transform: translate(50px, 50px); } }
@keyframes type { 0%, 60%, 100% { transform: none; } 30% { transform: translateY(-26px); } }
@keyframes tap { 40% { transform: scale(.72); } }
@keyframes shake { 20%, 60% { transform: translateX(-7px); } 40%, 80% { transform: translateX(7px); } }

/* Only shown when the visitor has to answer or do something. Otherwise it is there for screen readers. */
.bubble { position: absolute; top: calc(100% + 14px); left: 50%; width: max-content; max-width: min(300px, 100vw - 24px); padding: 12px 14px; border: 1px solid var(--line); border-radius: 14px; background: light-dark(#fff, #1d1d22); box-shadow: 0 8px 28px rgb(0 0 0 / .18); }
.bubble.above { top: auto; bottom: calc(100% + 14px); }
.quiet { width: 1px; height: 1px; padding: 0; border: 0; overflow: hidden; clip-path: inset(50%); }
p { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
.choices { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.choices:empty { display: none; }
.choice { padding: 6px 12px; border: 1px solid var(--line); border-radius: 8px; background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
.choice:hover { border-color: var(--accent); }
input { width: 100%; margin-top: 10px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; background: none; color: inherit; font: inherit; }
input::placeholder { color: inherit; opacity: .7; }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }

/* The phases still look different without movement. */
@media (prefers-reduced-motion: reduce) {
  svg, svg * { animation: none !important; }
  [data-phase=listen] .wave:not(.late), [data-phase=hear] .wave { opacity: .7; transform: scale(1.14); }
  [data-phase=hear] .late { transform: scale(1.28); }
}
`;
