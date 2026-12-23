import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, it, vi } from "vitest";
import { nodeHandler, PROVIDERS, voiceHandler, type Provider, type VoiceOptions } from "@webdive/server";

afterEach(() => vi.restoreAllMocks());

const SITE = "https://shop.example";
const ask = (init: RequestInit = {}, origin: string | null = SITE) =>
  new Request(`${SITE}/voice`, { method: "POST", ...init, headers: { ...(origin && { origin }), host: "shop.example", ...(init.headers as object) } });
function recording(lang = "en", hints = ["Pricing", "Red shoes"], type = "audio/wav") {
  const body = new FormData();
  body.set("audio", new Blob([new Uint8Array(3200)], { type }), "speech.wav");
  body.set("lang", lang);
  body.set("hints", JSON.stringify(hints));
  return ask({ body });
}
/** Stands in for the speech service, and keeps what it was sent. */
function service(answer: object, status = 200) {
  const sent: { url: string; headers: Headers; body: any }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    sent.push({ url: String(url), headers: new Headers(init!.headers), body: init!.body });
    return Response.json(answer, { status });
  });
  return sent;
}
const url = "https://speech.example/v1";

it.each<[Provider, object, string, string, string]>([
  ["deepgram", { access_token: "T" }, "https://api.deepgram.com/v1/auth/grant", "authorization", "Token KEY"],
  ["assemblyai", { token: "T" }, "https://token.assemblyai.com/v1/token", "authorization", "KEY"],
  ["elevenlabs", { token: "T" }, "https://api.elevenlabs.io/v1/single-use-token/realtime_scribe", "xi-api-key", "KEY"],
  ["soniox", { api_key: "T" }, "https://api.soniox.com/v1/auth/temporary-api-key", "authorization", "Bearer KEY"],
  ["speechmatics", { key_value: "T" }, "https://mp.speechmatics.com/v1/jwts?type=rt", "authorization", "Bearer KEY"],
])("%s: gives the browser a short-lived key, never the real one", async (provider, reply, address, header, value) => {
  const sent = service(reply);
  const response = await voiceHandler({ provider, key: "KEY" })(ask({ body: "{}" }));
  const text = await response.text();
  expect(JSON.parse(text)).toMatchObject({ provider, token: "T" });
  expect(text).not.toContain("KEY");
  expect(sent[0]!.url).toBe(address);
  expect(sent[0]!.headers.get(header)).toBe(value);
});

it.each<[Provider, object, string, string[]]>([
  ["openai", { text: "Open pricing." }, "https://api.openai.com/v1/audio/transcriptions", ["Open pricing."]],
  ["groq", { text: " open pricing" }, "https://api.groq.com/openai/v1/audio/transcriptions", ["open pricing"]],
  ["compatible", { text: "open pricing" }, "https://speech.example/v1/audio/transcriptions", ["open pricing"]],
  ["sarvam", { transcript: "open pricing" }, "https://api.sarvam.ai/speech-to-text", ["open pricing"]],
  ["azure", { RecognitionStatus: "Success", NBest: [{ Display: "Open pricing." }, { Display: "Open rising." }] }, `${url}/stt/speech/recognition/conversation/cognitiveservices/v1?format=detailed&language=en-US`, ["Open pricing.", "Open rising."]],
  ["google", { results: [{ alternatives: [{ transcript: "open pricing" }, { transcript: "open rising" }] }] }, "https://speech.googleapis.com/v1/speech:recognize", ["open pricing", "open rising"]],
])("%s: turns a recording into text", async (provider, reply, address, versions) => {
  const sent = service(reply);
  const handle = voiceHandler({ provider, key: "KEY", ...(provider !== "openai" && provider !== "groq" && { url }) });
  expect(await (await handle(ask({ body: "{}" }))).json()).toEqual({ provider: "clip", hints: true, opus: provider === "groq" });
  expect(await (await handle(recording())).json()).toEqual({ versions });
  expect(sent).toHaveLength(1);
  expect(sent[0]!.url).toBe(address);
});

it("deepgram: uses recordings when the key can't make short-lived ones, and asks only once", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const handle = voiceHandler({ provider: "deepgram", key: "KEY", model: "flux-general-en" });
  const sent = service({ err_msg: "Insufficient permissions." }, 403);
  for (let i = 0; i < 2; i++) expect(await (await handle(ask({ body: "{}" }))).json()).toEqual({ provider: "clip", hints: true, opus: true });
  expect(sent).toHaveLength(1);
  expect(warn).toHaveBeenCalledOnce();
  expect(warn.mock.calls.join()).not.toContain("KEY");
  vi.restoreAllMocks();
  const [clip] = [service({ results: { channels: [{ alternatives: [{ transcript: "Open pricing." }] }] } })];
  expect(await (await handle(recording())).json()).toEqual({ versions: ["Open pricing."] });
  const url = new URL(clip[0]!.url);
  expect([url.pathname, url.searchParams.get("model"), url.searchParams.getAll("keyterm")]).toEqual(["/v1/listen", "nova-3", ["Pricing", "Red shoes"]]);
});

it("tells the service what kind of sound it gets, and trusts no other kind", async () => {
  const handle = voiceHandler({ provider: "deepgram", key: "KEY" });
  const sent = service({ results: { channels: [] } });
  for (const type of ["audio/ogg", "audio/wav", "text/html"]) await handle(recording("en", [], type));
  expect(sent.map((s) => s.headers.get("content-type"))).toEqual(["audio/ogg", "audio/wav", "audio/wav"]);
  await voiceHandler({ provider: "groq", key: "KEY" })(recording("en", [], "audio/ogg"));
  expect(sent.at(-1)!.body.get("file").name).toBe("speech.ogg");
});

it("opens the connection when someone starts talking, without sending the key", async () => {
  const sent = service({});
  expect(await (await voiceHandler({ provider: "groq", key: "KEY" })(ask({ body: '{"warm":true}' }))).json()).toEqual({ warm: true });
  expect(sent.map((s) => [s.url, [...s.headers]])).toEqual([["https://api.groq.com", []]]);
});

it("covers every provider above", () => expect(PROVIDERS).toHaveLength(11));

it("sends language and names in the way each service wants", async () => {
  let sent = service({ transcript: "x" });
  await voiceHandler({ provider: "sarvam", key: "KEY" })(recording("hi"));
  expect(Object.fromEntries(sent[0]!.body)).toMatchObject({ model: "saaras:v4", language_code: "hi-IN", keyterms: '["Pricing","Red shoes"]' });
  vi.restoreAllMocks();
  sent = service({ results: [] });
  await voiceHandler({ provider: "google", key: async () => "FRESH" })(recording("en-IN"));
  expect(sent[0]!.headers.get("authorization")).toBe("Bearer FRESH");
  expect(JSON.parse(sent[0]!.body)).toMatchObject({ config: { languageCode: "en-IN", speechContexts: [{ phrases: ["Pricing", "Red shoes"] }] }, audio: { content: expect.any(String) } });
});

it("works with your own function", async () => {
  const provider = vi.fn(async () => "open pricing");
  expect(await (await voiceHandler({ provider })(recording())).json()).toEqual({ versions: ["open pricing"] });
  expect(provider).toHaveBeenCalledWith({ audio: expect.any(Blob), lang: "en", hints: ["Pricing", "Red shoes"] });
});

it("refuses other websites, too many requests and long recordings", async () => {
  const provider = vi.fn(async () => "x");
  const status = async (request: Request, options: Partial<VoiceOptions> = {}) => (await voiceHandler({ provider, ...options })(request)).status;
  expect(await status(ask({ body: "{}" }, "https://evil.example"))).toBe(403);
  expect(await status(ask({ body: "{}" }, null))).toBe(403);
  expect(await status(ask({ body: "{}" }, "null"))).toBe(403);
  expect(await status(ask({ body: "{}" }, "https://www.shop.example"), { origins: ["https://www.shop.example"] })).toBe(200);
  expect(await status(recording(), { allow: () => false })).toBe(429);
  expect(await status(new Request(SITE))).toBe(405);
  const long = new FormData();
  long.set("audio", new Blob([new Uint8Array(1_100_000)]));
  expect(await status(ask({ body: long }))).toBe(413);
  expect(provider).not.toHaveBeenCalled();
});

it("hides account problems from visitors", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  service({ error: "account 991 has no credit" }, 402);
  const response = await voiceHandler({ provider: "groq", key: "KEY" })(recording());
  expect(response.status).toBe(502);
  expect(await response.text()).not.toContain("991");
  expect(log.mock.calls.join()).toMatch(/402.*991/);
  expect(log.mock.calls.join()).not.toContain("KEY");
});

it("explains a wrong setup at once", () => {
  expect(() => voiceHandler({ provider: "nope" as Provider })).toThrow(/Use one of: deepgram/);
  expect(() => voiceHandler({ provider: "groq" })).toThrow(/needs a key/);
});

it("runs on Node's own server", async () => {
  const server = createServer(nodeHandler({ provider: async ({ audio }) => `${audio.size} bytes` })).listen(0);
  const address = `http://localhost:${(server.address() as AddressInfo).port}`;
  const body = new FormData();
  body.set("audio", new Blob([new Uint8Array(3200)]));
  expect(await (await fetch(address, { method: "POST", headers: { origin: address }, body })).json()).toEqual({ versions: ["3200 bytes"] });
  server.closeAllConnections();
  server.close();
});
