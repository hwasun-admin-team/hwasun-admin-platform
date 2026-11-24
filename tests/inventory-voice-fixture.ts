import type { Page } from "@playwright/test";

type VoiceEvent = "start" | "result" | "error" | "end";
type ProbeState = { starts: number; tones: number; aborts: number; languages: string[] };
type SpeechProbe = ProbeState & { fire(index: number, event: VoiceEvent, value: string): void };

declare global {
  interface Window { inventoryVoiceProbe: SpeechProbe }
}

// The scanner and the audio oscillator remain real. Only the transcription
// service is synthetic so the browser never records or sends microphone audio.
export async function installInventoryVoiceProbe(page: Page) {
  await page.addInitScript(() => {
    type Callback = ((event: unknown) => void) | null;
    const sessions: { start: Callback; result: Callback; error: Callback; end: Callback }[] = [];
    const probe: SpeechProbe = {
      starts: 0, tones: 0, aborts: 0, languages: [],
      fire(index, event, value) {
        // Deliberately deliver even callbacks queued before abort.
        const callback = sessions[index][event];
        if (event === "result") callback?.({ resultIndex: 0, results: [{ 0: { transcript: value }, length: 1, isFinal: true }] });
        else if (event === "error") callback?.({ error: value });
        else callback?.({});
      },
    };
    class SyntheticKoreanRecognition {
      lang = "";
      onstart: Callback = null;
      onresult: Callback = null;
      onerror: Callback = null;
      onend: Callback = null;
      start() {
        sessions.push({ start: this.onstart, result: this.onresult, error: this.onerror, end: this.onend });
        probe.starts++;
        probe.languages.push(this.lang);
      }
      stop() { this.onend?.({}); }
      abort() { probe.aborts++; this.onend?.({}); }
    }
    Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: SyntheticKoreanRecognition });
    const play = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (when?: number) {
      probe.tones++;
      return play.call(this, when);
    };
    window.inventoryVoiceProbe = probe;
  });
}

export function speechStats(page: Page): Promise<ProbeState> {
  return page.evaluate(() => {
    const { starts, tones, aborts, languages } = window.inventoryVoiceProbe;
    return { starts, tones, aborts, languages };
  });
}

export function speechEvent(page: Page, index: number, event: VoiceEvent, value = "") {
  return page.evaluate(args => window.inventoryVoiceProbe.fire(args.index, args.event, args.value), { index, event, value });
}
