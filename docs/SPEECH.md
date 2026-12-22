# Speech to text

By default the browser does the listening: free, nothing to set up, works in Chrome, Edge, Safari and new Firefox versions. Use a speech service for better accuracy, to work the same in every browser, or to choose who receives the sound.

## Choose

| Provider | How it listens | Default model | Notes |
|---|---|---|---|
| *(none)* | In the browser | | Free. Chrome sends sound to Google by default |
| `deepgram` | Live | `flux-general-en` for English, else `nova-3` | Flux is made to notice the end of a sentence |
| `soniox` | Live | `stt-rt-v6` | |
| `assemblyai` | Live | `assemblyai-stt-3-7-realtime` | Finds the language itself |
| `elevenlabs` | Live | `scribe_v2_realtime` | |
| `speechmatics` | Live | `enhanced` | |
| `openai` | One recording per sentence | `gpt-transcribe` | Finds the language itself |
| `groq` | One recording per sentence | `whisper-large-v3-turbo` | |
| `sarvam` | One recording per sentence | `saaras:v4` | Indian languages and Indian English |
| `azure` | One recording per sentence | | Needs `url`. Offers several versions of a sentence |
| `google` | One recording per sentence | `latest_short` | `key` must be an access token, so pass a function. Offers several versions |
| `compatible` | One recording per sentence | `whisper-1` | Any server with OpenAI's format, including your own Whisper. Needs `url` |
| your own function | One recording per sentence | | `async ({ audio, lang, hints }) => "text"` |

Live services show words as they are spoken and answer soonest, but usually charge while the mic is open, including silence. The others are only sent speech. The mic closes after a minute without speech.

## Set up

1. Copy `webdive-cloud.js` next to `webdive.js`. It loads only when someone clicks the mic.
2. Add one address to your server. The key stays there.

   ```ts
   // Next.js: app/voice/route.ts
   import { voiceHandler } from "@webdive/server";
   export const POST = voiceHandler({ provider: "deepgram", key: process.env.DEEPGRAM_API_KEY });
   ```
   ```ts
   // Express: before express.json()
   import { nodeHandler } from "@webdive/server";
   app.post("/voice", nodeHandler({ provider: "groq", key: process.env.GROQ_API_KEY }));
   ```
3. Point the script at it:

   ```html
   <script src="/webdive.js" data-manifest="/webdive.manifest.json" data-stt="/voice" defer></script>
   ```

If the site has a Content-Security-Policy, allow the live service's address in `connect-src`.

## Protect your account

Every request costs you money.

- Requests from other websites are refused. If your server sits behind a proxy that changes the `Host` header, list your site in `origins`.
- **A script can pretend to be your website, so limit requests yourself** with `allow: (request) => boolean`, for example by visitor or IP address. There is no limit by default.
- `hints: false` stops sending page and button names to the service. Some charge extra for them.

## Servers in other languages

Laravel, Django, Rails and others can answer the same two requests themselves:

| Request | Answer |
|---|---|
| `POST` with JSON `{}` | `{"provider": "clip"}`, or for a live service `{"provider": "deepgram", "token": "<short-lived key>"}` |
| `POST` with a form: `audio` (WAV, 16 kHz), `lang`, `hints` (JSON list) | `{"versions": ["open pricing"]}`, most likely first |

`packages/server/src/providers.ts` shows the request each service expects.

## How misheard words are fixed

This happens after any provider, in the browser:

1. **Several versions.** When the provider offers more than one, the first that means something on this page wins.
2. **Names as hints.** Services are told the site's page and button names.
3. **Letters, then sound.** "prising" is close to "pricing" by letters. "prior" and "Pryor" have the same sound code (`sound.ts`).
4. **Care.** The same sound is enough after "open" or "click". A similar sound is only offered as a choice. Numbers never match by sound: 41 is not 14.
5. **Spelling.** "open p r y o r" and "prior spelled p r y o r" both work.
6. **Choosing.** "The second one" or its name picks from the choices shown.

## Try one

Put these in a file called `.env` in the `web-dive` folder. It is not committed.

```
WEBDIVE_STT=deepgram
WEBDIVE_STT_KEY=your-key
```

Then run `npm run site html-shop`. Optional: `WEBDIVE_STT_MODEL`, `WEBDIVE_STT_URL`. Works with `html-shop` and `tasks-spa`.
