// The one address a website adds to use a speech service. It keeps the key on the server.
import type { IncomingMessage, ServerResponse } from "node:http";
import { CLIPS, HOSTS, LIVE, OPUS, Refused, type Clip } from "./providers.js";

export type { Clip } from "./providers.js";
export type Provider = "deepgram" | "assemblyai" | "elevenlabs" | "soniox" | "speechmatics" | "openai" | "groq" | "sarvam" | "azure" | "google" | "compatible";
export const PROVIDERS = [...new Set([...Object.keys(LIVE), ...Object.keys(CLIPS)])] as Provider[];

export interface VoiceOptions {
  /** A service we know, or your own function that turns a recording into text. */
  provider: Provider | ((clip: Clip) => Promise<string | string[]>);
  /** The service's key. Use a function for keys that change, such as Google's access tokens. */
  key?: string | (() => string | Promise<string>) | undefined;
  model?: string | undefined;
  /** Needed by "azure" and "compatible". */
  url?: string | undefined;
  /** Say no to a request, for example when someone makes too many. Every request costs you money. */
  allow?: ((request: Request) => boolean | Promise<boolean>) | undefined;
  /** Other websites that may use this, such as "https://www.example.com". Your own is always allowed. */
  origins?: string[] | undefined;
  /** Tell the service your page and button names. Some charge extra for it. On by default. */
  hints?: boolean | undefined;
}

/** 15 seconds of sound is under half of this. */
const LARGEST = 1_000_000;

/** Answers with the standard Request and Response, as used by Next.js, Hono, Bun, Deno and Cloudflare. */
export function voiceHandler(options: VoiceOptions): (request: Request) => Promise<Response> {
  const { provider, hints = true } = options;
  if (typeof provider === "string" && !PROVIDERS.includes(provider)) throw new Error(`Unknown speech provider "${provider}". Use one of: ${PROVIDERS.join(", ")}`);
  if (typeof provider === "string" && provider !== "compatible" && !options.key) throw new Error(`The speech provider "${provider}" needs a key`);
  const settings = async () => ({ key: (typeof options.key === "function" ? await options.key() : options.key) ?? "", model: options.model, url: options.url });
  const opus = typeof provider === "string" && OPUS.has(provider);
  let live = true;

  return async (request) => {
    const origin = request.headers.get("origin");
    const listed = origin !== null && (options.origins ?? []).includes(origin);
    const headers: Record<string, string> = { "cache-control": "no-store", ...(listed && { "access-control-allow-origin": origin, "access-control-allow-headers": "content-type", vary: "origin" }) };
    const answer = (status: number, body: object) => Response.json(body, { status, headers });
    if (listed && request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return answer(405, { error: "Use POST" });
    // Browsers always send the origin, so this keeps other websites from spending your money.
    const host = request.headers.get("host") ?? new URL(request.url).host;
    if (!listed && (!origin || !URL.canParse(origin) || new URL(origin).host !== host)) return answer(403, { error: "Not allowed from this website" });
    if (options.allow && !(await options.allow(request))) return answer(429, { error: "Too many requests" });
    if (Number(request.headers.get("content-length")) > LARGEST) return answer(413, { error: "Recording too long" });

    try {
      if (!request.headers.get("content-type")?.startsWith("multipart/form-data")) {
        const { warm } = await request.json().catch(() => ({})) ?? {};
        if (warm) {
          // Someone started talking. Open the connection now, so the recording does not have to wait for it.
          const host = typeof provider === "string" ? HOSTS[provider] ?? options.url : undefined;
          if (host) await fetch(new URL(host).origin, { method: "HEAD", signal: AbortSignal.timeout(5_000) }).catch(() => {});
          return answer(200, { warm: true });
        }
        const grant = live && typeof provider === "string" ? LIVE[provider] : undefined;
        if (!grant) return answer(200, { provider: "clip", hints, opus });
        try {
          return answer(200, { provider, token: await grant(await settings()), model: options.model, hints });
        } catch (error) {
          if (!(error instanceof Refused && error.status === 403 && CLIPS[provider as string])) throw error;
          live = false;
          console.warn(`WebDive speech: this ${provider} key can't make the short-lived keys that live listening needs, so each sentence is sent as a recording. ${error.message}`);
          return answer(200, { provider: "clip", hints, opus });
        }
      }
      const clip = await readClip(request);
      if (!clip) return answer(400, { error: "Send a recording" });
      if (clip.audio.size > LARGEST) return answer(413, { error: "Recording too long" });
      if (typeof provider === "string" && !CLIPS[provider]) return answer(400, { error: "This service listens live" });
      const said = [await (typeof provider === "function" ? provider(clip) : CLIPS[provider]!(clip, await settings()))].flat();
      return answer(200, { versions: said.map((text) => text?.trim()).filter(Boolean) });
    } catch (error) {
      // The visitor's browser learns nothing about the account. The details are for your own log.
      console.error("WebDive speech:", error instanceof Error ? error.message : error);
      return answer(502, { error: "The speech service failed" });
    }
  };
}

async function readClip(request: Request): Promise<Clip | undefined> {
  const data = await request.formData().catch(() => undefined);
  const audio = data?.get("audio");
  if (!(audio instanceof Blob)) return undefined;
  const lang = String(data!.get("lang"));
  let hints: unknown;
  try {
    hints = JSON.parse(String(data!.get("hints")));
  } catch {
    hints = [];
  }
  return {
    audio: new Blob([audio], { type: audio.type.startsWith("audio/ogg") ? "audio/ogg" : "audio/wav" }), lang: /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(lang) ? lang : "en",
    hints: Array.isArray(hints) ? hints.filter((h): h is string => typeof h === "string" && h.length <= 40).slice(0, 50) : [],
  };
}

/** The same for Express and Node's own server. Put it before any middleware that reads the body. */
export function nodeHandler(options: VoiceOptions): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const handle = voiceHandler(options);
  return async (req, res) => {
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of req as AsyncIterable<Buffer>) {
      if ((size += part.length) > LARGEST) return void res.writeHead(413, { connection: "close" }).end();
      parts.push(part);
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) if (value !== undefined) headers.set(name, String(value));
    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    const response = await handle(new Request(`http://${req.headers.host ?? "localhost"}${req.url ?? "/"}`, { method: req.method ?? "GET", headers, ...(hasBody && { body: Buffer.concat(parts) }) }));
    res.writeHead(response.status, Object.fromEntries(response.headers)).end(Buffer.from(await response.arrayBuffer()));
  };
}
