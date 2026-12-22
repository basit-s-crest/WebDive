import { chromium, type Browser } from "playwright-core";

export const launch = (args: string[] = []): Promise<Browser> => chromium.launch({ channel: "chrome", args }).catch(() => chromium.launch({ channel: "msedge", args }));
/** Chrome's test microphone, which beeps once a second. */
export const TEST_MIC = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"];

/** Runs in the page: stands in for the browser's speech recognition, so tests can "speak". */
export function fakeSpeech(): void {
  class Fake extends EventTarget {
    static current: Fake | undefined;
    static starts = 0;
    onresult: ((e: unknown) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    onend: (() => void) | null = null;
    start() { Fake.current = this; Fake.starts++; }
    abort() { Fake.current = undefined; }
  }
  const w = window as unknown as Record<string, unknown>;
  w["SpeechRecognition"] = w["webkitSpeechRecognition"] = Fake;
  w["fake"] = Fake;
  w["speak"] = (...versions: string[]) =>
    Fake.current?.onresult?.({ resultIndex: 0, results: [Object.assign(versions.map((transcript) => ({ transcript })), { isFinal: true })] });
}
