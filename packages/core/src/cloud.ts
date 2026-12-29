// Listens with a speech service instead of the browser. The site's own server holds the key: see packages/server.
// Live services get the sound as it is spoken. Others get one short recording per sentence.
import type { Ear } from "./assist.js";
import type { Listener, ListenerFactory, SpeechOptions } from "./speech.js";
import { STREAMS, type Heard, type Stream, type StreamSetup } from "./streams.js";

const RATE = 16_000;
/** Close the microphone when nobody has spoken for this long. */
const IDLE_LIMIT = 60_000;
const MOST_RETRIES = 3;
/** Most answers take well under a second. */
const PATIENCE = 1_500;
const MOST_TRIES = 3;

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

// How much quiet ends a sentence, in steps of 50 ms.
/** It may be finished: find out what was said so far. */
const MAYBE_DONE = 5;
/** Finished, when the words are a whole command. People pause for less than this between words. */
const DONE_WHOLE = 8;
/** Finished, when the words could be a whole command or the start of a longer one. */
const DONE = 10;
/** Finished, when the words sound like only the start of a command: "set the name to". Or are not known yet: waiting for them costs no time. */
const DONE_PART = 26;

/** Cuts the sound into sentences: from just before someone speaks until `end`. */
export class Clipper {
  #before: Int16Array[] = [];
  #clip: Int16Array[] = [];
  /** How loud the last 1.5 seconds were. Speech has gaps, so the quietest moment is the room. */
  #levels: number[] = [];
  #noise = 0.005;
  #loud = 0;
  #quiet = 0;

  get speaking(): boolean { return this.#clip.length > 0; }
  /** Steps of quiet since the last word. */
  get quiet(): number { return this.#quiet; }
  /** 15 seconds: nobody gives such a long command. */
  get full(): boolean { return this.#clip.length >= 300; }

  /** Takes 50 ms of sound. */
  push(sound: Int16Array): void {
    let sum = 0;
    for (const s of sound) sum += (s / 32_768) ** 2;
    const level = Math.sqrt(sum / sound.length);
    if (this.#levels.push(level) > 30) this.#levels.shift();
    // A fan that starts is loud without gaps.
    const steady = this.speaking && this.#levels.length === 30 ? Math.min(...this.#levels) : 0;
    const speech = level > Math.max(0.01, this.#noise * 3, steady * 2);
    if (this.speaking) {
      this.#clip.push(sound);
      if (speech) this.#loud++;
      this.#quiet = speech ? 0 : this.#quiet + 1;
      return;
    }
    this.#noise = Math.min(0.05, this.#noise * 0.95 + level * 0.05); // Follow the noise in the room.
    this.#before.push(sound);
    if (this.#before.length > 8) this.#before.shift();
    this.#loud = speech ? this.#loud + 1 : 0;
    if (this.#loud < 2) return;
    this.#clip = this.#before;
    this.#before = [];
    this.#levels = [];
    this.#quiet = 0;
  }

  /** The sentence so far. Undefined for a knock or a click. */
  sound(): Int16Array | undefined {
    if (this.#loud < 4) return undefined;
    const all = new Int16Array(this.#clip.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of this.#clip) {
      all.set(c, at);
      at += c.length;
    }
    return all;
  }

  end(): void {
    if (this.#levels.length === 30) this.#noise = Math.min(0.05, Math.max(this.#noise, Math.min(...this.#levels)));
    this.#clip = [];
    this.#loud = this.#quiet = 0;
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

/** Opus is about a tenth of the size, which matters on a weak connection. Undefined where the browser can't make it. */
export async function toOpus(sound: Int16Array): Promise<Blob | undefined> {
  if (typeof AudioEncoder === "undefined") return undefined;
  try {
    const config = { codec: "opus", sampleRate: RATE, numberOfChannels: 1, bitrate: 32_000 };
    if (!(await AudioEncoder.isConfigSupported(config)).supported) return undefined;
    const packets: Uint8Array[] = [];
    let problem: unknown;
    const encoder = new AudioEncoder({
      output: (chunk) => {
        const packet = new Uint8Array(chunk.byteLength);
        chunk.copyTo(packet);
        packets.push(packet);
      },
      error: (error) => { problem = error; },
    });
    encoder.configure(config);
    const data = new AudioData({ format: "s16", sampleRate: RATE, numberOfFrames: sound.length, numberOfChannels: 1, timestamp: 0, data: sound as Int16Array<ArrayBuffer> });
    encoder.encode(data);
    data.close();
    await encoder.flush();
    encoder.close();
    return problem || !packets.length ? undefined : toOgg(packets);
  } catch {
    return undefined;
  }
}

/** Puts Opus packets of 20 ms in an Ogg file (RFC 3533 and 7845), the form speech services accept. */
function toOgg(packets: Uint8Array[]): Blob {
  const text = (value: string) => [...value].map((c) => c.charCodeAt(0));
  const pages: Uint8Array<ArrayBuffer>[] = [];
  const page = (kind: number, position: number, content: Uint8Array[]) => {
    // A packet's length is written as 255s and a rest.
    const sizes = content.flatMap((p) => [...Array<number>(Math.floor(p.length / 255)).fill(255), p.length % 255]);
    const bytes = new Uint8Array(27 + sizes.length + content.reduce((n, p) => n + p.length, 0));
    const view = new DataView(bytes.buffer);
    bytes.set([...text("OggS"), 0, kind]);
    view.setUint32(6, position, true);
    view.setUint32(14, 1, true);
    view.setUint32(18, pages.length, true);
    bytes[26] = sizes.length;
    bytes.set(sizes, 27);
    let at = 27 + sizes.length;
    for (const p of content) {
      bytes.set(p, at);
      at += p.length;
    }
    let sum = 0;
    for (const byte of bytes) {
      sum ^= byte << 24;
      for (let i = 0; i < 8; i++) sum = (sum << 1) ^ (sum < 0 ? 0x04c11db7 : 0);
    }
    view.setUint32(22, sum >>> 0, true);
    pages.push(bytes);
  };
  // Version 1, one channel, 312 samples to skip, 16 kHz.
  page(2, 0, [new Uint8Array([...text("OpusHead"), 1, 1, 0x38, 1, 0x80, 0x3e, 0, 0, 0, 0, 0])]);
  page(0, 0, [new Uint8Array([...text("OpusTags"), 7, 0, 0, 0, ...text("WebDive"), 0, 0, 0, 0])]);
  for (let i = 0; i < packets.length; i += 50) {
    const end = Math.min(i + 50, packets.length);
    page(end === packets.length ? 4 : 0, end * 960, packets.slice(i, end)); // Positions always count at 48 kHz.
  }
  return new Blob(pages, { type: "audio/ogg" });
}

/** Connections stall or drop now and then. Ask again when that happens, and use whichever answer comes first. */
function insist<T>(ask: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    let tries = 0;
    let failures = 0;
    const go = () => {
      if (tries === MOST_TRIES) return;
      tries++;
      ask().then((answer) => {
        clearInterval(timer);
        resolve(answer);
      }, (error) => {
        if (++failures < MOST_TRIES) return go();
        clearInterval(timer);
        reject(error);
      });
    };
    const timer = setInterval(go, PATIENCE);
    go();
  });
}

/** Gives 50 ms of sound at a time, until the signal is aborted. */
async function openMic(file: string, signal: AbortSignal, take: (sound: Int16Array) => void): Promise<void> {
  if (!navigator.mediaDevices) throw new DOMException("Needs HTTPS", "NotAllowedError");
  const mic = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const context = new AudioContext();
  const close = () => {
    for (const track of mic.getTracks()) track.stop();
    void context.close();
  };
  if (signal.aborted) return close();
  signal.addEventListener("abort", close);
  await context.audioWorklet.addModule(file);
  if (signal.aborted) return;
  const node = new AudioWorkletNode(context, "webdive-mic", { numberOfOutputs: 0 });
  node.port.onmessage = ({ data }) => { if (!signal.aborted) take(data); };
  context.createMediaStreamSource(mic).connect(node);
  // Browsers keep sound off until the visitor has used the page.
  void context.resume();
}

/** Remembers the last 15 seconds of sound while the browser listens, so a language model can hear the sentence itself. */
export function earOf(file: string): Ear {
  let run: AbortController | undefined;
  let kept: Int16Array[] = [];
  return {
    open() {
      if (run) return;
      const mine = (run = new AbortController());
      openMic(file, mine.signal, (sound) => { if (kept.push(sound) > 300) kept.shift(); }).catch((error) => {
        console.warn("WebDive works without a recording:", error);
        mine.abort();
      });
    },
    close() {
      run?.abort();
      run = undefined;
      kept = [];
    },
    async take(milliseconds) {
      const parts = kept.slice(-Math.ceil(milliseconds / 50));
      if (parts.length < 6) return undefined;
      const all = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
      parts.reduce((at, p) => (all.set(p, at), at + p.length), 0);
      const bytes = new Uint8Array(await toWav(all).arrayBuffer());
      let text = "";
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(text);
    },
  };
}

/** What our server answers when asked how to listen. */
interface Session { provider: string; token?: string; model?: string; hints?: boolean; /** The service takes compressed sound. */ opus?: boolean }

class CloudSpeech implements Listener {
  /** Set while listening. A new one each time, so late answers from an earlier one are ignored. */
  #run: AbortController | undefined;
  #lastHeard = 0;
  #retries = 0;
  #take: (sound: Int16Array) => void = () => {};
  /** Done already, before the service was certain the sentence was finished. */
  #acted = "";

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

  #openMic(run: AbortController): Promise<void> {
    return openMic(this.file, run.signal, (sound) => this.#take(sound));
  }

  async #connect(run: AbortController): Promise<void> {
    const early: Int16Array[] = []; // Said while connecting.
    this.#take = (sound) => { if (early.push(sound) > 200) early.shift(); };
    const session: Session = await this.#ask({ method: "POST", headers: { "content-type": "application/json" }, body: "{}", signal: run.signal });
    if (this.#run !== run) return;
    const hints = () => (session.hints === false ? [] : this.options.hints());
    const make = STREAMS[session.provider];
    if (make && session.token) this.#stream(run, make, session as Session & { token: string }, hints, early);
    else this.#clips(run, hints, early, session.opus === true);
  }

  async #ask(request: RequestInit): Promise<any> {
    const response = await fetch(this.server, request);
    if (!response.ok) throw new Error(`${this.server} answered ${response.status}`);
    return response.json();
  }

  #heard(run: AbortController, { partial, maybe, final, error }: Heard): void {
    if (this.#run !== run) return;
    if (error) console.warn("WebDive speech service:", error);
    const said = (final ?? maybe ?? partial ?? "").trim();
    if (!said) return;
    this.#lastHeard = Date.now();
    this.#retries = 0;
    if (final !== undefined) {
      // What was done already is not done again. Only what they said after it is new.
      const rest = this.#acted ? said.split(/\s+/).slice(this.#acted.split(/\s+/).length).join(" ") : said;
      this.#acted = "";
      if (rest) this.options.onFinal([rest]);
    } else if (maybe !== undefined && !this.#acted && this.options.sense([said]) === "whole") {
      this.#acted = said;
      this.options.onFinal([said]);
    } else if (!this.#acted) this.options.onPartial(said);
  }

  #stream(run: AbortController, make: (setup: StreamSetup) => Stream, { token, model }: Session & { token: string }, hints: () => string[], early: Int16Array[]): void {
    let names = hints();
    const stream = make({ token, model, lang: this.options.lang, hints: names });
    this.#acted = "";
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
      const heard = stream.read(message);
      this.#heard(run, heard);
      // A command may have opened another page or a form, with other names on it.
      if (stream.update && heard.final !== undefined) setTimeout(() => {
        if (run.signal.aborted || socket.readyState !== WebSocket.OPEN) return;
        const now = hints();
        if (now.join() !== names.join()) socket.send(stream.update!((names = now)));
      }, 1_000);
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

  #clips(run: AbortController, hints: () => string[], early: Int16Array[], opus: boolean): void {
    const clipper = new Clipper();
    let last = Promise.resolve(); // One at a time, so commands stay in order.
    /** The sentence so far, sent while it may still go on. */
    let draft: { answer: Promise<{ versions: string[] }>; cancel: AbortController; ends: number } | undefined;
    let used = 0;
    // Idle connections close, and opening one takes a while. Do that before the sentence is ready.
    const warm = () => void this.#ask({ method: "POST", headers: { "content-type": "application/json" }, body: '{"warm":true}', signal: run.signal }).catch(() => {});
    warm();
    const send = (clip: Int16Array) => {
      const names = JSON.stringify(hints()); // Of the page as it is now.
      const body = (opus ? toOpus(clip) : Promise.resolve(undefined)).then((small) => {
        const form = new FormData();
        form.set("audio", small ?? toWav(clip), small ? "speech.ogg" : "speech.wav");
        form.set("lang", this.options.lang);
        form.set("hints", names);
        return form;
      });
      const cancel = new AbortController();
      run.signal.addEventListener("abort", () => cancel.abort(), { signal: cancel.signal });
      const answer = body.then((form) => insist(() => this.#ask({ method: "POST", body: form, signal: cancel.signal })));
      const sent = { answer, cancel, ends: DONE_PART };
      answer.then(({ versions }) => {
        if (draft !== sent || this.#run !== run) return;
        const sense = versions.length ? this.options.sense(versions) : "unsure";
        sent.ends = sense === "whole" ? DONE_WHOLE : sense === "part" ? DONE_PART : DONE;
        if (clipper.quiet >= sent.ends) finish();
      }).catch(() => {}); // Handled in `finish`, in order.
      used = Date.now();
      return sent;
    };
    const finish = () => {
      clipper.end();
      if (!draft) return;
      const { answer } = draft;
      draft = undefined;
      last = last.then(() => answer).then(({ versions }) => {
        if (this.#run === run && versions.length) {
          this.#retries = 0;
          this.options.onFinal(versions);
        }
      }).catch(() => {
        if (this.#run !== run) return;
        if (++this.#retries >= MOST_RETRIES) this.stop("The speech service can't be reached");
        else this.options.onLost();
      });
    };
    this.#take = (sound) => {
      const wasSpeaking = clipper.speaking;
      clipper.push(sound);
      if (!clipper.speaking) return;
      if (!wasSpeaking) {
        this.#heard(run, { partial: "…" });
        if (Date.now() - used > 3_000) warm();
      }
      if (clipper.quiet === 0 && draft) {
        draft.cancel.abort(); // They went on talking, so what was sent is not the whole sentence.
        draft = undefined;
      }
      if (clipper.quiet === MAYBE_DONE || clipper.full) {
        const clip = clipper.sound();
        if (clip) draft ??= send(clip);
      }
      if (clipper.full || clipper.quiet >= (draft?.ends ?? DONE)) finish();
    };
    for (const sound of early) this.#take(sound);
  }
}

/** Listen through a speech service. `server` is the address on your site that runs `voiceHandler`. */
export const cloudSpeech = (server: string, file: string = import.meta.url): ListenerFactory => (options) => new CloudSpeech(server, file, options);
