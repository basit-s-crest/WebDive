// The browser's speech recognition, made steady: it restarts itself and explains its errors.

interface Alternative { transcript: string }
interface RecognitionResult { isFinal: boolean; length: number; [index: number]: Alternative }
interface Recognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  abort(): void;
  onresult: ((event: { resultIndex: number; results: { length: number; [index: number]: RecognitionResult } }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

export type Sense = "whole" | "part" | "unsure";

export interface SpeechOptions {
  lang: string;
  /** Names on this site that a speech service should expect. */
  hints(): string[];
  onPartial(text: string): void;
  /** What was said, most likely version first. */
  onFinal(versions: string[]): void;
  /** Whether this is a finished command, so there is no need to wait, or clearly only the start of one. */
  sense(versions: string[]): Sense;
  /** A sentence was said, but no text came back. */
  onLost(): void;
  /** Listening ended, with a message when something went wrong. */
  onStop(problem?: string): void;
}

/** Anything that turns speech into text: the browser, or a service. */
export interface Listener {
  readonly listening: boolean;
  start(): void;
  stop(problem?: string): void;
}
export type ListenerFactory = (options: SpeechOptions) => Listener;

const PROBLEMS: Record<string, string> = {
  "not-allowed": "Allow the microphone to use voice",
  "service-not-allowed": "Voice is turned off in this browser",
  "audio-capture": "No microphone found",
  "language-not-supported": "This language is not supported here",
  network: "The browser's speech service can't be reached",
};
/** Close the microphone when nobody has spoken for this long. */
const IDLE_LIMIT = 60_000;

const scope = globalThis as unknown as Record<string, (new () => Recognition) | undefined>;

export class Speech implements Listener {
  #recognition: Recognition | undefined;
  #lastHeard = 0;
  #quickEnds = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: SpeechOptions) {}

  static get supported(): boolean {
    return Boolean(scope["SpeechRecognition"] ?? scope["webkitSpeechRecognition"]);
  }

  get listening(): boolean {
    return this.#recognition !== undefined;
  }

  start(): void {
    if (this.listening) return;
    this.#lastHeard = Date.now();
    this.#quickEnds = 0;
    this.#open();
  }

  stop(problem?: string): void {
    const recognition = this.#recognition;
    if (!recognition) return;
    this.#recognition = undefined;
    clearTimeout(this.#timer);
    recognition.onresult = recognition.onerror = recognition.onend = null;
    recognition.abort();
    this.options.onStop(problem);
  }

  #open(): void {
    const recognition = new (scope["SpeechRecognition"] ?? scope["webkitSpeechRecognition"])!();
    this.#recognition = recognition;
    recognition.lang = this.options.lang;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 4;

    const opened = Date.now();
    recognition.onresult = ({ resultIndex, results }) => {
      this.#lastHeard = Date.now();
      let partial = "";
      for (let i = resultIndex; i < results.length; i++) {
        const result = results[i]!;
        if (!result.isFinal) partial += result[0]?.transcript ?? "";
        else {
          const versions = Array.from({ length: result.length }, (_, n) => result[n]!.transcript.trim()).filter(Boolean);
          if (versions.length) this.options.onFinal(versions);
          if (this.#recognition !== recognition) return; // The command stopped listening.
        }
      }
      if (partial.trim()) this.options.onPartial(partial.trim());
    };
    recognition.onerror = ({ error }) => {
      if (PROBLEMS[error]) this.stop(PROBLEMS[error]);
      // Others, such as "no-speech", are normal: onend follows and restarts.
    };
    recognition.onend = () => {
      if (this.#recognition !== recognition) return;
      if (Date.now() - this.#lastHeard > IDLE_LIMIT) return this.stop();
      this.#quickEnds = Date.now() - opened < 1_000 ? this.#quickEnds + 1 : 0;
      if (this.#quickEnds > 4) return this.stop("Voice stopped working. Try again");
      this.#timer = setTimeout(() => this.#open(), 150 * (this.#quickEnds + 1));
    };
    try {
      recognition.start();
    } catch {
      this.stop("Voice could not start. Try again");
    }
  }
}
