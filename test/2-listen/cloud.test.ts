// The browser side of speech services. The microphone is Chrome's test one, which beeps, so real sound flows.
// The services are stand-ins that answer with the messages in their documentation.
import type { Browser, Page, WebSocketRoute } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Clipper } from "../../packages/core/src/cloud.js";
import { launch, TEST_MIC } from "../support/browser.ts";
import { serveCopy } from "../support/sites.ts";

let browser: Browser;
let site: { url: string; stop(): void };
beforeAll(async () => {
  [browser, site] = await Promise.all([launch(TEST_MIC), serveCopy("html-shop", undefined, "/voice")]);
});
afterAll(async () => {
  await browser?.close();
  site?.stop();
});

type Message = string | Buffer;
interface Fake {
  /** Messages the service sends once it has some sound. */
  says: object[];
  host: string;
  check(first: { url: URL; messages: Message[] }): void;
  greets?: [string, object];
  sound?: (m: Message) => boolean;
}
const isSound = (m: Message) => typeof m !== "string" && m.length === 1600; // 50 ms

const SERVICES: Record<string, Fake> = {
  deepgram: {
    host: "api.deepgram.com",
    says: [{ type: "Connected" }, { type: "TurnInfo", event: "Update", transcript: "open" }, { type: "TurnInfo", event: "EndOfTurn", transcript: "Open pricing." }],
    check: ({ url }) => {
      expect(url.pathname).toBe("/v2/listen");
      expect(Object.fromEntries(url.searchParams)).toMatchObject({ model: "flux-general-en", encoding: "linear16", sample_rate: "16000" });
      expect(url.searchParams.getAll("keyterm")).toContain("Pricing");
    },
  },
  "deepgram nova-3": {
    host: "api.deepgram.com",
    says: [["ope", false, false], ["open", true, false], ["pricing", true, true]].map(([transcript, is_final, speech_final]) => ({ type: "Results", is_final, speech_final, channel: { alternatives: [{ transcript }] } })),
    check: ({ url }) => {
      expect(url.pathname).toBe("/v1/listen");
      expect(Object.fromEntries(url.searchParams)).toMatchObject({ model: "nova-3", language: "en", interim_results: "true" });
    },
  },
  assemblyai: {
    host: "streaming.assemblyai.com",
    says: [{ type: "Begin" }, { type: "Turn", end_of_turn: false, turn_is_formatted: true, transcript: "open" }, { type: "Turn", end_of_turn: true, turn_is_formatted: true, transcript: "Open pricing." }],
    check: ({ url }) => {
      expect(url.searchParams.get("token")).toBe("TEMPORARY");
      expect(JSON.parse(url.searchParams.get("keyterms_prompt")!)).toContain("Pricing");
    },
  },
  elevenlabs: {
    host: "api.elevenlabs.io",
    says: [{ message_type: "session_started" }, { message_type: "partial_transcript", text: "open" }, { message_type: "committed_transcript", text: "Open pricing." }],
    sound: (m) => typeof m === "string" && Buffer.from(JSON.parse(m).audio_base_64, "base64").length === 1600,
    check: ({ url }) => expect(Object.fromEntries(url.searchParams)).toMatchObject({ token: "TEMPORARY", model_id: "scribe_v2_realtime", audio_format: "pcm_16000", commit_strategy: "vad" }),
  },
  soniox: {
    host: "stt-rt.soniox.com",
    says: [{ tokens: [{ text: "Op", is_final: true }, { text: "en", is_final: false }] }, { tokens: [{ text: "en", is_final: true }, { text: " pricing", is_final: true }, { text: "<end>", is_final: true }] }],
    check: ({ messages }) => expect(JSON.parse(messages[0] as string)).toMatchObject({ model: "stt-rt-v6", audio_format: "pcm_s16le", enable_endpoint_detection: true, context: { terms: expect.arrayContaining(["Pricing"]) } }),
  },
  speechmatics: {
    host: "global.rt.speechmatics.com",
    greets: ["StartRecognition", { message: "RecognitionStarted", id: "1" }],
    says: [{ message: "AudioAdded", seq_no: 1 }, { message: "AddPartialTranscript", metadata: { transcript: "open" } }, { message: "AddTranscript", metadata: { transcript: "Open " } }, { message: "AddTranscript", metadata: { transcript: "pricing." } }, { message: "EndOfUtterance", metadata: {} }],
    check: ({ url, messages }) => {
      expect(url.searchParams.get("jwt")).toBe("TEMPORARY");
      expect(JSON.parse(messages[0] as string)).toMatchObject({ message: "StartRecognition", transcription_config: { language: "en", enable_partials: true } });
      expect(typeof messages[1]).not.toBe("string"); // No sound before RecognitionStarted.
    },
  },
};

async function open(session: object, prepare: (page: Page) => Promise<void> = async () => {}): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.route("**/voice", (route) => route.fulfill({ json: session }));
  await prepare(page);
  await page.goto(site.url);
  await page.waitForFunction(() => "webdive" in window);
  return page;
}
const mic = (page: Page) => page.getByRole("button", { name: "Voice control" });
const answer = (page: Page) => page.locator("webdive-voice .answer");
const listening = (page: Page) => page.evaluate(() => (window as any).webdive.listening as boolean);

it("tells a voice from a fan that starts, and from a knock", () => {
  const clipper = new Clipper();
  let steps = 0;
  const sound = (seconds: number, level: number) => {
    for (let i = 0; i < seconds * 20; i++) {
      clipper.push(Int16Array.from({ length: 800 }, (_, n) => (n % 2 ? 1 : -1) * level * 32_768));
      if (clipper.speaking) steps++;
      if (clipper.quiet >= 10) clipper.end();
    }
  };
  sound(1, 0.002);
  sound(0.1, 0.3);
  expect([clipper.speaking, clipper.sound()]).toEqual([true, undefined]); // A knock.
  sound(2, 0.002);
  steps = 0;
  sound(60, 0.03); // The fan.
  expect(steps).toBeLessThan(80);
  sound(1, 0.2);
  expect(clipper.speaking).toBe(true); // A voice over the fan.
  expect(clipper.sound()!.length / 16_000).toBeGreaterThan(1);
});

describe.concurrent("speech services", () => {
  it.each(Object.entries(SERVICES))("%s: sound goes out, words come back, and the page opens", async (name, fake) => {
    const messages: Message[] = [];
    let address = "";
    const [provider, model] = name.split(" ");
    const page = await open({ provider, token: "TEMPORARY", model }, (p) => p.routeWebSocket(new RegExp(fake.host), (socket: WebSocketRoute) => {
      address ||= socket.url();
      let told = false;
      socket.onMessage((m) => {
        messages.push(m);
        if (fake.greets && typeof m === "string" && m.includes(fake.greets[0])) socket.send(JSON.stringify(fake.greets[1]));
        if (told || !(fake.sound ?? isSound)(m)) return;
        told = true;
        for (const say of fake.says) socket.send(JSON.stringify(say));
      });
    }));
    await mic(page).click();
    await page.waitForURL("**/pricing");
    fake.check({ url: new URL(address), messages });
    await page.context().close();
  });

  it("records one sentence at a time for services that are not live", async () => {
    let clips = 0;
    let wav: Buffer | undefined;
    const page = await open({ provider: "clip" }, (p) => p.route("**/voice", async (route) => {
      const body = route.request().postDataBuffer()!;
      const at = body.indexOf("RIFF");
      if (at < 0) return route.fallback();
      clips++;
      wav ??= body.subarray(at);
      if (clips === 1) return route.abort(); // A dropped connection: the same sentence is sent again.
      await route.fulfill({ json: { versions: clips === 2 ? ["open crisis", "open pricing"] : [] } });
    }));
    // The test beeps are shorter than a word, so play a steady tone as a voice would sound, then stop.
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        const context = new AudioContext();
        const tone = context.createOscillator();
        const out = context.createMediaStreamDestination();
        tone.connect(out);
        tone.start(context.currentTime + 1); // After the microphone is ready, so none of it is missed.
        tone.stop(context.currentTime + 2);
        return out.stream;
      };
    });
    await mic(page).click();
    await page.waitForURL("**/pricing");
    expect(wav!.toString("latin1", 8, 12)).toBe("WAVE");
    expect(wav!.readUInt32LE(24)).toBe(16_000);
    const seconds = wav!.readUInt32LE(40) / 32_000;
    expect(seconds).toBeGreaterThan(1.3);
    expect(seconds).toBeLessThan(2.6);
    await page.context().close();
  });

  it("answers soon after a sentence, sends it again when the first try stalls, and waits for the whole sentence", async () => {
    let clips = 0;
    const lengths: number[] = [];
    const page = await open({ provider: "clip" }, (p) => p.route("**/voice", async (route) => {
      const body = route.request().postDataBuffer()!;
      if (body.indexOf("RIFF") < 0) return route.fallback();
      lengths.push(body.length);
      if (++clips === 2) return; // The whole sentence, and this try never gets an answer.
      await route.fulfill({ json: { versions: [clips === 1 ? "open contact us" : "open pricing"] } }).catch(() => {}); // The first was given up.
    }));
    // A pause of 0.35 s in the middle: long enough to send a first part, too short to end the sentence.
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        const context = new AudioContext();
        const out = context.createMediaStreamDestination();
        for (const [from, to] of [[0.4, 1], [1.35, 2]] as const) {
          const tone = context.createOscillator();
          tone.connect(out);
          tone.start(context.currentTime + from);
          tone.stop(context.currentTime + to);
        }
        return out.stream;
      };
    });
    await mic(page).click();
    await page.waitForURL("**/pricing");
    expect(clips).toBeGreaterThanOrEqual(3);
    expect(lengths[1]).toBeGreaterThan(lengths[0]! * 1.5);
    expect(lengths[2]).toBe(lengths[1]);
    await page.context().close();
  });

  /** Plays a voice-like tone at these times, in seconds, instead of the microphone. */
  const talk = (page: Page, ...times: [number, number][]) => page.evaluate((list) => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      const out = context.createMediaStreamDestination();
      for (const [from, to] of list) {
        const tone = context.createOscillator();
        tone.connect(out);
        tone.start(context.currentTime + from);
        tone.stop(context.currentTime + to);
      }
      return out.stream;
    };
  }, times);

  it("waits for someone who stops to think, and sends small recordings when the service takes them", async () => {
    const sent: Buffer[] = [];
    const page = await open({ provider: "clip", opus: true }, (p) => p.route("**/voice", async (route) => {
      const body = route.request().postDataBuffer()!;
      const at = body.indexOf("OggS");
      if (at < 0) return route.fallback();
      sent.push(body.subarray(at));
      // The first part ends in the middle of a command.
      await route.fulfill({ json: { versions: [sent.length === 1 ? "Open the" : "Open the pricing."] } }).catch(() => {});
    }));
    await talk(page, [1, 1.8], [2.7, 3.5]); // A pause of 0.9 s.
    await mic(page).click();
    await page.waitForURL("**/pricing");
    expect(sent).toHaveLength(2);
    expect(sent[1]!.length).toBeLessThan(20_000); // About 90,000 as WAV.
    // Any player can read it, and it has both parts with the pause between them.
    const seconds = await page.evaluate(async (base64) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      return (await new AudioContext().decodeAudioData(bytes.buffer)).duration;
    }, sent[1]!.toString("base64"));
    expect(seconds).toBeGreaterThan(2.5);
    expect(seconds).toBeLessThan(4);
    await page.context().close();
  });

  it("acts before a live service is certain, does nothing twice, and keeps what was said after", async () => {
    const messages: Message[] = [];
    let socket: WebSocketRoute | undefined;
    const page = await open({ provider: "deepgram", token: "T" }, (p) => p.routeWebSocket(/deepgram/, (s) => { socket = s; s.onMessage((m) => void messages.push(m)); }));
    await page.evaluate(() => {
      history.replaceState(null, "", "/pricing");
      document.body.insertAdjacentHTML("beforeend", '<button onclick="window.n = (window.n ?? 0) + 1; this.insertAdjacentHTML(\'afterend\', \'<button>Brand new thing</button>\')">Count sheep</button><button onclick="document.title = \'second\'">Second thing</button>');
    });
    await mic(page).click();
    await expect.poll(() => messages.length).toBeGreaterThan(0);
    const say = (event: string, transcript: string) => socket!.send(JSON.stringify({ type: "TurnInfo", event, transcript }));
    const count = () => page.evaluate(() => (window as any).n);
    say("EagerEndOfTurn", "Click the"); // Only the start.
    say("EagerEndOfTurn", "Click count sheep");
    await expect.poll(count).toBe(1);
    say("EndOfTurn", "Click count sheep.");
    say("EagerEndOfTurn", "Click count sheep");
    await expect.poll(count).toBe(2);
    say("TurnResumed", "Click count sheep");
    say("EndOfTurn", "Click count sheep click second thing");
    await expect.poll(() => page.title()).toBe("second");
    expect(await count()).toBe(2);
    // The new button's name is passed on.
    await expect.poll(() => messages.some((m) => typeof m === "string" && m.includes('"Configure"') && m.includes("Brand new thing"))).toBe(true);
    await page.context().close();
  });

  it("connects again when the service hangs up, then gives up with a message", async () => {
    let connections = 0;
    const page = await open({ provider: "deepgram", token: "T" }, (p) => p.routeWebSocket(/deepgram/, (socket) => { connections++; void socket.close(); }));
    await mic(page).click();
    await answer(page).getByText("can't be reached").waitFor();
    expect(connections).toBe(4);
    expect(await listening(page)).toBe(false);
    await page.context().close();
  });

  it("says so when the site's own server fails, and typing still works", async () => {
    const page = await open({}, (p) => p.route("**/voice", (route) => route.fulfill({ status: 502, json: {} })));
    await mic(page).click();
    await answer(page).getByText("Voice could not start").waitFor();
    await page.getByLabel("Type a command").fill("open pricing");
    await page.keyboard.press("Enter");
    await page.waitForURL("**/pricing");
    await page.context().close();
  });

  it("closes the microphone and the connection when stopped", async ({ expect }) => {
    let closed = false;
    const got: Message[] = [];
    const page = await open({ provider: "assemblyai", token: "T" }, async (p) => {
      await p.addInitScript(() => {
        const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = async (c) => ((window as any).stream = await real(c));
      });
      await p.routeWebSocket(/assemblyai/, (socket) => { socket.onMessage((m) => void got.push(m)); socket.onClose(() => { closed = true; }); });
    });
    await mic(page).click();
    await expect.poll(() => got.length).toBeGreaterThan(2);
    await mic(page).click();
    await expect.poll(() => closed).toBe(true);
    expect(got.at(-1)).toBe('{"type":"Terminate"}');
    expect(await page.evaluate(() => (window as any).stream.getTracks().map((t: MediaStreamTrack) => t.readyState))).toEqual(["ended"]);
    await page.context().close();
  });

  it("asks for nothing until the mic is clicked", async () => {
    const asked: string[] = [];
    const page = await open({}, async (p) => { p.on("request", (r) => asked.push(new URL(r.url()).pathname)); });
    await page.waitForTimeout(300);
    expect(asked).not.toContain("/voice");
    expect(asked).not.toContain("/webdive-cloud.js");
    await page.context().close();
  });
});
