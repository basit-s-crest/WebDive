// How to talk to each live speech service. Each one gets sound as it is spoken and returns words at once.
// Sound is always 16 kHz, 16-bit, one channel. Checked against each service's documentation in December 2026.

export interface StreamSetup {
  /** A short-lived key from our server. The real key never reaches the browser. */
  token: string;
  model?: string | undefined;
  lang: string;
  /** Names on this site, so the service expects them. */
  hints: string[];
}

export interface Heard {
  partial?: string;
  /** Probably a finished sentence. The final one follows, and is the same unless they go on talking. */
  maybe?: string;
  /** A finished sentence. */
  final?: string;
  error?: string;
}

export interface Stream {
  url: string;
  protocols?: string[];
  /** Sent first. */
  hello?: string;
  /** Hold the sound back until this message arrives. */
  waitFor?: string;
  audio?(sound: Int16Array): string;
  read(message: any): Heard;
  /** Tells the service the names on the page changed. */
  update?(hints: string[]): string;
  /** Sent before closing, so the service stops charging. */
  bye?(): string;
}

const address = (base: string, query: Record<string, string | string[] | undefined>) => {
  const url = new URL(base);
  for (const [name, value] of Object.entries(query)) for (const v of [value ?? []].flat()) url.searchParams.append(name, v);
  return url.href;
};
const short = (lang: string) => lang.split("-")[0]!.toLowerCase();

/** Services that finish a sentence in pieces. */
function pieces() {
  let done = "";
  return {
    add(text: string): void { done = `${done} ${text}`.trim(); },
    with: (text: string): Heard => ({ partial: `${done} ${text}`.trim() }),
    end(): Heard {
      const final = done;
      done = "";
      return { final };
    },
  };
}

export const STREAMS: Record<string, (setup: StreamSetup) => Stream> = {
  deepgram({ token, model, lang, hints }) {
    // Flux knows when a sentence ends, but its main model is English only.
    const name = model ?? (short(lang) === "en" ? "flux-general-en" : "nova-3");
    const common = { model: name, encoding: "linear16", sample_rate: "16000", keyterm: hints };
    const bye = () => JSON.stringify({ type: "CloseStream" });
    const failed = (m: any): Heard => (m.type === "Error" ? { error: m.description ?? "error" } : {});
    if (name.startsWith("flux")) {
      return {
        url: address("wss://api.deepgram.com/v2/listen", { ...common, eager_eot_threshold: "0.5", eot_timeout_ms: "2000" }), protocols: ["bearer", token], bye,
        update: (names) => JSON.stringify({ type: "Configure", keyterms: names }),
        read: (m) => (m.type !== "TurnInfo" ? failed(m) : m.event === "EndOfTurn" ? { final: m.transcript } : m.event === "EagerEndOfTurn" ? { maybe: m.transcript } : { partial: m.transcript }),
      };
    }
    const text = pieces();
    return {
      url: address("wss://api.deepgram.com/v1/listen", { ...common, language: lang, interim_results: "true", endpointing: "300", smart_format: "true" }),
      protocols: ["bearer", token], bye,
      read(m) {
        if (m.type !== "Results") return failed(m);
        const said = m.channel?.alternatives?.[0]?.transcript ?? "";
        if (!m.is_final) return text.with(said);
        text.add(said);
        return m.speech_final ? text.end() : text.with("");
      },
    };
  },

  assemblyai: ({ token, model, hints }) => ({
    url: address("wss://streaming.assemblyai.com/v3/ws", {
      token, speech_model: model ?? "assemblyai-stt-3-7-realtime", encoding: "pcm_s16le", sample_rate: "16000", keyterms_prompt: hints.length ? JSON.stringify(hints) : undefined,
    }),
    read: (m) => (m.type === "Error" ? { error: m.error } : m.type !== "Turn" ? {} : m.end_of_turn && m.turn_is_formatted ? { final: m.transcript } : { partial: m.transcript }),
    bye: () => JSON.stringify({ type: "Terminate" }),
  }),

  elevenlabs: ({ token, model, lang, hints }) => ({
    url: address("wss://api.elevenlabs.io/v1/speech-to-text/realtime", {
      token, model_id: model ?? "scribe_v2_realtime", audio_format: "pcm_16000", commit_strategy: "vad", language_code: short(lang), keyterms: hints.filter((h) => h.length <= 20),
    }),
    audio: (sound) => JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: btoa(String.fromCharCode(...new Uint8Array(sound.buffer, sound.byteOffset, sound.byteLength))), commit: false, sample_rate: 16000 }),
    read: (m) => (m.message_type === "partial_transcript" ? { partial: m.text } : m.message_type === "committed_transcript" ? { final: m.text } : m.error ? { error: String(m.error) } : {}),
  }),

  soniox({ token, model, lang, hints }) {
    let finals = "";
    return {
      url: "wss://stt-rt.soniox.com/transcribe-websocket", protocols: ["soniox-api-key", token],
      hello: JSON.stringify({
        model: model ?? "stt-rt-v6", audio_format: "pcm_s16le", sample_rate: 16000, num_channels: 1, language_hints: [short(lang)], enable_endpoint_detection: true,
        ...(hints.length && { context: { terms: hints } }),
      }),
      read(m) {
        if (m.error_message) return { error: m.error_message };
        const tokens: { text: string; is_final?: boolean }[] = m.tokens ?? [];
        const join = (list: typeof tokens) => list.map((t) => t.text).join("");
        const end = tokens.findIndex((t) => t.text === "<end>");
        // Tokens are parts of words, so keep their own spaces.
        finals += join(tokens.filter((t, i) => t.is_final && (end < 0 || i < end)));
        if (end < 0) return { partial: (finals + join(tokens.filter((t) => !t.is_final))).trim() };
        const final = finals.trim();
        finals = join(tokens.filter((t, i) => t.is_final && i > end));
        return { final };
      },
      bye: () => "",
    };
  },

  speechmatics({ token, model, lang, hints }) {
    const text = pieces();
    let sent = 0;
    return {
      url: address("wss://global.rt.speechmatics.com/v2", { jwt: token }),
      hello: JSON.stringify({
        message: "StartRecognition", audio_format: { type: "raw", encoding: "pcm_s16le", sample_rate: 16000 },
        transcription_config: {
          language: short(lang), model: model ?? "enhanced", max_delay: 0.7, enable_partials: true, additional_vocab: hints.map((content) => ({ content })),
          conversation_config: { end_of_utterance_silence_trigger: 0.5 },
        },
      }),
      waitFor: "RecognitionStarted",
      read(m) {
        if (m.message === "AudioAdded") sent = m.seq_no;
        if (m.message === "AddPartialTranscript") return text.with(m.metadata?.transcript ?? "");
        if (m.message === "AddTranscript") {
          text.add(m.metadata?.transcript ?? "");
          return text.with("");
        }
        if (m.message === "EndOfUtterance") return text.end();
        return m.message === "Error" ? { error: m.reason ?? m.type ?? "error" } : {};
      },
      bye: () => JSON.stringify({ message: "EndOfStream", last_seq_no: sent }),
    };
  },
};
