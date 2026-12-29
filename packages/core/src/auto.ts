// Entry for the script tag: <script src="/webdive.js" data-manifest="/webdive.manifest.json" defer></script>
import type { Manifest } from "@webdive/manifest";
import type { Assist, Ear } from "./assist.js";
import type { Engine } from "./engine.js";
import type { Listener, ListenerFactory } from "./speech.js";
import { createWidget, TAG } from "./ui.js";

const script = document.currentScript as HTMLScriptElement | null;
const { manifest: address, base, lang, log, stt, assist: helper, assistFirst, assistAudio } = script?.dataset ?? {};

/** With data-stt, a speech service does the listening. Its code loads on the first click of the mic. */
const cloud = (server: string): ListenerFactory => (options) => {
  let inner: Listener | undefined;
  let on = false;
  const stopped = (problem?: string) => {
    if (!on) return;
    on = false;
    options.onStop(problem);
  };
  return {
    get listening() { return on; },
    start() {
      on = true;
      const file = new URL("webdive-cloud.js", script!.src).href;
      const load = inner ? Promise.resolve(inner) : import(/* @vite-ignore */ file).then((m: typeof import("./cloud.js")) => (inner ??= m.cloudSpeech(server)({ ...options, onStop: stopped })));
      load.then((listener) => { if (on) listener.start(); }, () => stopped("Voice could not load. Type instead"));
    },
    stop(problem) {
      if (inner?.listening) inner.stop(problem);
      else stopped(problem);
    },
  };
};

/** With data-log, send each checkpoint to the developer's own address. Without it, nothing is sent. */
function send(entry: object): void {
  // With keepalive, it still arrives when the page is about to change.
  if (log) fetch(log, { method: "POST", mode: "no-cors", keepalive: true, body: JSON.stringify(entry) }).catch(() => {});
}

/** With data-assist, sentences the rules do not understand are sent to the site's own server. */
const assist: Assist | undefined = helper === undefined ? undefined : async (request) => {
  const response = await fetch(helper, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify(request) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
};

/** With data-assist-audio, the server can hear the sentence too. Phones let only one listener use the microphone. */
const ear = (): Ear | undefined => {
  if (assistAudio === undefined || /Android|iPhone|iPad/.test(navigator.userAgent)) return undefined;
  let inner: Ear | undefined;
  let on = false;
  const file = new URL("webdive-cloud.js", script!.src).href;
  return {
    open() {
      on = true;
      const load = inner ? Promise.resolve(inner) : import(/* @vite-ignore */ file).then((m: typeof import("./cloud.js")) => (inner ??= m.earOf(file)));
      load.then((found) => { if (on) found.open(); }, () => console.warn("WebDive could not load", file));
    },
    close() {
      on = false;
      inner?.close();
    },
    take: async (milliseconds) => inner?.take(milliseconds),
  };
};

async function loadManifest(url: string): Promise<Manifest | undefined> {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const manifest = (await response.json()) as Manifest;
    if (manifest.version !== 1 || !Array.isArray(manifest.routes)) throw new Error("not a version 1 site map");
    return manifest;
  } catch (error) {
    // Voice still works for what is on the current page.
    console.warn(`WebDive could not load its site map from ${url}:`, error);
    return undefined;
  }
}

async function begin(): Promise<void> {
  if (document.querySelector(TAG)) return;
  const manifest = address ? await loadManifest(address) : undefined;
  if (document.readyState === "loading") await new Promise((done) => document.addEventListener("DOMContentLoaded", done, { once: true }));
  const { element, engine } = createWidget({ manifest, base, lang, assist, assistFirst: assistFirst !== undefined, ear: ear(), speech: stt ? cloud(stt) : undefined });
  send({ time: new Date().toISOString(), page: location.pathname, loaded: { siteMap: address ?? null, pages: manifest?.routes.length ?? 0, speech: engine.canListen } });
  engine.on("log", send);
  engine.on("problem", (problem) => send({ time: new Date().toISOString(), page: location.pathname, problem }));
  document.body.append(element);
  (window as unknown as { webdive: Engine }).webdive = engine;
  window.dispatchEvent(new CustomEvent("webdive:ready", { detail: engine }));
}
void begin();
