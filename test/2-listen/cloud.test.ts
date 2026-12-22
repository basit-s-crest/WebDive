// The browser side of speech services. The microphone is Chrome's test one, which beeps, so real sound flows.
// The services are stand-ins that answer with the messages in their documentation.
import type { Browser, Page, WebSocketRoute } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
      await route.fulfill({ json: { versions: clips === 1 ? ["open crisis", "open pricing"] : [] } });
    }));
    // The test beeps are shorter than a word, so play a steady tone as a voice would sound, then stop.
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        const context = new AudioContext();
        const tone = context.createOscillator();
        const out = context.createMediaStreamDestination();
        tone.connect(out);
        tone.start(context.currentTime + 0.4);
        tone.stop(context.currentTime + 1.4);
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
