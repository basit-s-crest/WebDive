// What each speech service needs from our server. Checked against their documentation in December 2026.

export interface Clip {
  /** One sentence: WAV, 16 kHz, 16-bit, one channel. */
  audio: Blob;
  lang: string;
  /** Names on the site that are likely to be said. */
  hints: string[];
}

export interface Settings {
  key: string;
  model?: string | undefined;
  url?: string | undefined;
}

/** The versions of what was said, most likely first. */
export type Transcribe = (clip: Clip, settings: Settings) => Promise<string[]>;
/** A short-lived key, so the browser can talk to a live service itself. */
export type Grant = (settings: Settings) => Promise<string>;

async function call(url: string, init: RequestInit): Promise<any> {
  const response = await fetch(url, { method: "POST", signal: AbortSignal.timeout(20_000), ...init });
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
  return response.json();
}
const json = (body: object, headers: Record<string, string>): RequestInit => ({ body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });
const form = (clip: Clip, fields: Record<string, string | undefined>): FormData => {
  const data = new FormData();
  data.set("file", clip.audio, "speech.wav");
  for (const [name, value] of Object.entries(fields)) if (value) data.set(name, value);
  return data;
};
const short = (lang: string) => lang.split("-")[0]!.toLowerCase();
/** Some services want the country too: "hi" is "hi-IN". */
const full = (lang: string) => {
  const { language, region } = new Intl.Locale(lang).maximize();
  return `${language}-${region}`;
};
const bearer = (key: string): Record<string, string> => (key ? { authorization: `Bearer ${key}` } : {});
const expect = (hints: string[]) => (hints.length ? `Website voice command. Names: ${hints.join(", ")}`.slice(0, 600) : undefined);

export const LIVE: Record<string, Grant> = {
  deepgram: async ({ key }) => (await call("https://api.deepgram.com/v1/auth/grant", json({ ttl_seconds: 30 }, { authorization: `Token ${key}` }))).access_token,
  assemblyai: async ({ key }) => (await call("https://token.assemblyai.com/v1/token", json({ product: "streaming", expires_in_seconds: 60 }, { authorization: key }))).token,
  elevenlabs: async ({ key }) => (await call("https://api.elevenlabs.io/v1/single-use-token/realtime_scribe", { headers: { "xi-api-key": key } })).token,
  soniox: async ({ key }) => (await call("https://api.soniox.com/v1/auth/temporary-api-key", json({ usage_type: "transcribe_websocket", expires_in_seconds: 60, single_use: true }, bearer(key)))).api_key,
  speechmatics: async ({ key }) => (await call("https://mp.speechmatics.com/v1/jwts?type=rt", json({ ttl: 60 }, bearer(key)))).key_value,
};

/** OpenAI's format, which Groq and most servers you can run yourself also use. */
const openaiStyle = (base: string | undefined, usual: string | undefined): Transcribe => async (clip, { key, model = usual, url = base }) => {
  if (!url) throw new Error('Set "url" to your speech server, such as http://localhost:8000/v1');
  // OpenAI's newer model finds the language itself and rejects this field.
  const lang = model === "gpt-transcribe" ? undefined : short(clip.lang);
  const { text } = await call(`${url.replace(/\/+$/, "")}/audio/transcriptions`, { headers: bearer(key), body: form(clip, { model, language: lang, prompt: expect(clip.hints) }) });
  return [text];
};

export const CLIPS: Record<string, Transcribe> = {
  openai: openaiStyle("https://api.openai.com/v1", "gpt-transcribe"),
  groq: openaiStyle("https://api.groq.com/openai/v1", "whisper-large-v3-turbo"),
  compatible: openaiStyle(undefined, "whisper-1"),

  async sarvam(clip, { key, model = "saaras:v4" }) {
    const body = form(clip, { model, language_code: `${short(clip.lang)}-IN`, keyterms: clip.hints.length && model === "saaras:v4" ? JSON.stringify(clip.hints) : undefined });
    return [(await call("https://api.sarvam.ai/speech-to-text", { headers: { "api-subscription-key": key }, body })).transcript];
  },

  async azure(clip, { key, url }) {
    if (!url) throw new Error('Set "url" to your Azure resource, such as https://my-name.cognitiveservices.azure.com');
    const result = await call(`${url.replace(/\/+$/, "")}/stt/speech/recognition/conversation/cognitiveservices/v1?format=detailed&language=${full(clip.lang)}`, {
      headers: { "ocp-apim-subscription-key": key, "content-type": "audio/wav; codecs=audio/pcm; samplerate=16000", accept: "application/json" }, body: clip.audio,
    });
    return result.RecognitionStatus === "Success" ? (result.NBest ?? []).map((v: { Display: string }) => v.Display) : [];
  },

  async google(clip, { key, model = "latest_short" }) {
    const { results = [] } = await call("https://speech.googleapis.com/v1/speech:recognize", json({
      config: { encoding: "LINEAR16", sampleRateHertz: 16000, languageCode: full(clip.lang), model, maxAlternatives: 4, ...(clip.hints.length && { speechContexts: [{ phrases: clip.hints }] }) },
      audio: { content: Buffer.from(await clip.audio.arrayBuffer()).toString("base64") },
    }, bearer(key)));
    if (results.length === 1) return results[0].alternatives.map((a: { transcript: string }) => a.transcript);
    return [results.map((r: { alternatives: { transcript: string }[] }) => r.alternatives[0]?.transcript ?? "").join(" ")];
  },
};
