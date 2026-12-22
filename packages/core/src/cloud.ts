// Listens with a speech service instead of the browser. The site's own server holds the key: see packages/server.
// Live services get the sound as it is spoken. Others get one short recording per sentence.
import type { Listener, ListenerFactory, SpeechOptions } from "./speech.js";
import { STREAMS, type Heard, type Stream } from "./streams.js";

const RATE = 16_000;
/** Close the microphone when nobody has spoken for this long. */
const IDLE_LIMIT = 60_000;
const MOST_RETRIES = 3;

declare const sampleRate: number;
declare const registerProcessor: ((name: string, processor: unknown) => void) | undefined;
declare const AudioWorkletProcessor: new () => { port: MessagePort };

// This file also runs on the browser's sound thread. A separate file, or one made on the fly, would be harder to host.
if (typeof registerProcessor === "function") {
  registerProcessor("webdive-mic", class extends AudioWorkletProcessor {
    #out = new Int16Array(RATE / 20); // 50 ms at a time.
    #size = 0;
    #sum = 0;
    #count = 0;
    #position = 0;
    process([input]: Float32Array[][]): boolean {
      for (const sample of input?.[0] ?? []) {
        this.#sum += sample;
        this.#count++;
        // Average the samples that fall in each step, to go from 48 kHz to 16 kHz.
        for (this.#position += RATE; this.#position >= sampleRate; this.#position -= sampleRate) {
          this.#out[this.#size++] = Math.max(-1, Math.min(1, this.#count ? this.#sum / this.#count : sample)) * 32_767;
          this.#sum = this.#count = 0;
          if (this.#size < this.#out.length) continue;
          this.port.postMessage(this.#out.slice());
          this.#size = 0;
        }
      }
      return true;
    }
  });
}

/** Cuts the sound into sentences: from just before someone speaks until they pause. */
export class Clipper {
  #before: Int16Array[] = [];
  #clip: Int16Array[] = [];
  #noise = 0.005;
  #loud = 0;
  #quiet = 0;

  get speaking(): boolean {
    return this.#clip.length > 0;
  }

  /** Takes 50 ms of sound. Returns a sentence when one has ended. */
  push(sound: Int16Array): Int16Array | undefined {
    let sum = 0;
    for (const s of sound) sum += (s / 32_768) ** 2;
    const level = Math.sqrt(sum / sound.length);
    const speech = level > Math.max(0.01, this.#noise * 3);
    if (!this.speaking) {
      this.#noise = Math.min(0.05, this.#noise * 0.95 + level * 0.05); // Follow the noise in the room.
      this.#before.push(sound);
      if (this.#before.length > 8) this.#before.shift();
      this.#loud = speech ? this.#loud + 1 : 0;
      if (this.#loud < 2) return undefined;
      this.#clip = this.#before;
      this.#before = [];
      this.#quiet = 0;
      return undefined;
    }
    this.#clip.push(sound);
    if (speech) this.#loud++;
    this.#quiet = speech ? 0 : this.#quiet + 1;
    if (this.#quiet < 12 && this.#clip.length < 300) return undefined; // 0.6 s of quiet, or 15 s in all.
    const clip = this.#clip;
    const enough = this.#loud >= 4; // Shorter is a knock or a click.
    this.#clip = [];
    this.#loud = 0;
    if (!enough) return undefined;
    const all = new Int16Array(clip.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of clip) {
      all.set(c, at);
      at += c.length;
    }
    return all;
  }
}

export function toWav(sound: Int16Array): Blob {
  const head = new DataView(new ArrayBuffer(44));
  const text = (at: number, value: string) => [...value].forEach((c, i) => head.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  head.setUint32(4, 36 + sound.byteLength, true);
  text(8, "WAVEfmt ");
  head.setUint32(16, 16, true);
  head.setUint16(20, 1, true);
  head.setUint16(22, 1, true);
  head.setUint32(24, RATE, true);
  head.setUint32(28, RATE * 2, true);
  head.setUint16(32, 2, true);
  head.setUint16(34, 16, true);
  text(36, "data");
  head.setUint32(40, sound.byteLength, true);
  return new Blob([head, sound as Int16Array<ArrayBuffer>], { type: "audio/wav" });
}

/** What our server answers when asked how to listen. */
interface Session { provider: string; token?: string; model?: string; hints?: boolean }

class CloudSpeech implements Listener {
  /** Set while listening. A new one each time, so late answers from an earlier one are ignored. */
  #run: AbortController | undefined;
  #lastHeard = 0;
  #retries = 0;
  #take: (sound: Int16Array) => void = () => {};

  constructor(private readonly server: string, private readonly file: string, private readonly options: SpeechOptions) {}

  get listening(): boolean {
    return this.#run !== undefined;
  }

  start(): void {
    if (this.#run) return;
    const run = (this.#run = new AbortController());
    this.#lastHeard = Date.now();
    this.#retries = 0;
    const idle = setInterval(() => { if (Date.now() - this.#lastHeard > IDLE_LIMIT) this.stop(); }, 5_000);
    run.signal.addEventListener("abort", () => clearInterval(idle));
    // Ask for the microphone first: without it there is no need for a paid session.
    this.#openMic(run).then(() => this.#connect(run)).catch((error: unknown) => {
      if (this.#run !== run) return;
      const name = error instanceof DOMException ? error.name : "";
      if (!name) console.warn("WebDive could not start its speech service:", error);
      this.stop(name === "NotAllowedError" ? "Allow the microphone to use voice" : name === "NotFoundError" ? "No microphone found" : "Voice could not start. Try again");
    });
  }

  stop(problem?: string): void {
    const run = this.#run;
    if (!run) return;
    this.#run = undefined;
    run.abort();
    this.options.onStop(problem);
  }

  async #openMic(run: AbortController): Promise<void> {
    if (!navigator.mediaDevices) throw new DOMException("Needs HTTPS", "NotAllowedError");
    const mic = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const context = new AudioContext();
    const close = () => {
      for (const track of mic.getTracks()) track.stop();
      void context.close();
    };
    if (run.signal.aborted) return close();
    run.signal.addEventListener("abort", close);
    await context.audioWorklet.addModule(this.file);
    if (run.signal.aborted) return;
    const node = new AudioWorkletNode(context, "webdive-mic", { numberOfOutputs: 0 });
    node.port.onmessage = ({ data }) => { if (!run.signal.aborted) this.#take(data); };
    context.createMediaStreamSource(mic).connect(node);
    // Browsers keep sound off until the visitor has used the page.
    void context.resume();
  }

  async #connect(run: AbortController): Promise<void> {
    const early: Int16Array[] = []; // Said while connecting.
    this.#take = (sound) => { if (early.push(sound) > 200) early.shift(); };
    const session: Session = await this.#ask({ method: "POST", headers: { "content-type": "application/json" }, body: "{}", signal: run.signal });
    if (this.#run !== run) return;
    const hints = session.hints === false ? [] : this.options.hints();
    const make = STREAMS[session.provider];
    if (make && session.token) this.#stream(run, make({ token: session.token, model: session.model, lang: this.options.lang, hints }), early);
    else this.#clips(run, hints, early);
  }

  async #ask(request: RequestInit): Promise<any> {
    const response = await fetch(this.server, request);
    if (!response.ok) throw new Error(`${this.server} answered ${response.status}`);
    return response.json();
  }

  #heard(run: AbortController, { partial, final, error }: Heard): void {
    if (this.#run !== run) return;
    if (error) console.warn("WebDive speech service:", error);
    if (partial?.trim() || final?.trim()) {
      this.#lastHeard = Date.now();
      this.#retries = 0;
    }
    if (final?.trim()) this.options.onFinal([final.trim()]);
    else if (partial?.trim()) this.options.onPartial(partial.trim());
  }

  #stream(run: AbortController, stream: Stream, early: Int16Array[]): void {
    const socket = new WebSocket(stream.url, stream.protocols ?? []);
    const send = (sound: Int16Array) => { if (socket.readyState === WebSocket.OPEN) socket.send(stream.audio?.(sound) ?? (sound as Int16Array<ArrayBuffer>)); };
    const go = () => {
      for (const sound of early) send(sound);
      this.#take = send;
    };
    const close = () => {
      if (socket.readyState === WebSocket.OPEN && stream.bye) socket.send(stream.bye());
      socket.close();
    };
    run.signal.addEventListener("abort", close);
    socket.onopen = () => {
      if (stream.hello) socket.send(stream.hello);
      if (!stream.waitFor) go();
    };
    socket.onmessage = ({ data }) => {
      let message: any;
      try {
        message = JSON.parse(data);
      } catch {
        return;
      }
      if (stream.waitFor && message.message === stream.waitFor) go();
      this.#heard(run, stream.read(message));
    };
    socket.onclose = ({ code }) => {
      run.signal.removeEventListener("abort", close);
      if (this.#run !== run) return;
      // Services end long sessions, and networks drop. Connect again, but not forever.
      if (++this.#retries > MOST_RETRIES) return this.stop("The speech service can't be reached");
      console.warn(`WebDive speech service closed (${code}). Connecting again.`);
      setTimeout(() => {
        if (this.#run === run) this.#connect(run).catch(() => { if (this.#run === run) this.stop("The speech service can't be reached"); });
      }, 300 * this.#retries);
    };
  }

  #clips(run: AbortController, hints: string[], early: Int16Array[]): void {
    const clipper = new Clipper();
    let last = Promise.resolve(); // One at a time, so commands stay in order.
    this.#take = (sound) => {
      const wasSpeaking = clipper.speaking;
      const clip = clipper.push(sound);
      if (!wasSpeaking && clipper.speaking) this.#heard(run, { partial: "…" });
      if (!clip) return;
      const body = new FormData();
      body.set("audio", toWav(clip), "speech.wav");
      body.set("lang", this.options.lang);
      body.set("hints", JSON.stringify(hints));
      const answer = this.#ask({ method: "POST", body, signal: run.signal });
      answer.catch(() => {}); // Handled below, in order.
      last = last.then(() => answer).then(({ versions }: { versions: string[] }) => {
        if (this.#run === run && versions.length) {
          this.#retries = 0;
          this.options.onFinal(versions);
        }
      }).catch(() => {
        if (this.#run === run && ++this.#retries >= MOST_RETRIES) this.stop("The speech service can't be reached");
      });
    };
    for (const sound of early) this.#take(sound);
  }
}

/** Listen through a speech service. `server` is the address on your site that runs `voiceHandler`. */
export const cloudSpeech = (server: string, file: string = import.meta.url): ListenerFactory => (options) => new CloudSpeech(server, file, options);
