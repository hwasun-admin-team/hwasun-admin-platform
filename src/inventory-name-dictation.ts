import { BrowserAudioCue, type AudioCueBrowser } from "./browser-audio-cue";

export type NameDictationResult =
  | { status: "recognized"; text: string }
  | { status: "cancelled" | "denied" | "empty" | "error" | "unavailable" };

// Some browsers still expose only the prefixed constructor. TypeScript's DOM
// library includes recognition results but does not declare this API.
interface NameRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: { results: ArrayLike<{ isFinal: boolean; 0?: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

interface SpeechBrowser extends AudioCueBrowser {
  isSecureContext?: boolean;
  SpeechRecognition?: new () => NameRecognition;
  webkitSpeechRecognition?: new () => NameRecognition;
}

function browserWindow(): SpeechBrowser | undefined {
  return typeof window === "undefined" ? undefined : window;
}

function recognitionError(reason: string): NameDictationResult {
  switch (reason) {
    case "not-allowed":
    case "service-not-allowed":
    case "NotAllowedError":
    case "SecurityError": return { status: "denied" };
    case "no-speech": return { status: "empty" };
    case "aborted": return { status: "cancelled" };
    case "language-not-supported": return { status: "unavailable" };
    default: return { status: "error" };
  }
}

export class InventoryNameDictation {
  private readonly cue: BrowserAudioCue;
  private cancelCurrent: (() => void) | null = null;
  private clearEndCue: (() => void) | null = null;

  constructor(private readonly browser: () => SpeechBrowser | undefined = browserWindow) {
    this.cue = new BrowserAudioCue(browser);
  }

  private get recognizer() {
    const host = this.browser();
    if (host?.isSecureContext === false) return undefined;
    return host?.SpeechRecognition ?? host?.webkitSpeechRecognition;
  }

  get supported(): boolean { return !!this.recognizer; }

  // Call within the switch or camera-start gesture; resuming later when the
  // barcode is detected may be blocked by the mobile audio autoplay policy.
  armCue(): void { if (this.supported) this.cue.arm(); }

  listen(onListening?: () => void, { endCue = false } = {}): Promise<NameDictationResult> {
    this.cancel();
    this.clearEndCue?.();
    const Recognition = this.recognizer;
    if (!Recognition) return Promise.resolve({ status: "unavailable" });
    let speech: NameRecognition;
    try { speech = new Recognition(); }
    catch (error) { return Promise.resolve(recognitionError(error instanceof Error ? error.name : "")); }

    return new Promise(resolve => {
      let timer: ReturnType<typeof setTimeout>;
      let started = false;
      const finish = (result: NameDictationResult, ended = false) => {
        if (this.cancelCurrent !== cancel) return;
        this.cancelCurrent = null;
        clearTimeout(timer);
        speech.onstart = speech.onresult = speech.onend = speech.onerror = null;
        if (endCue && started) {
          // Wait for the microphone to close before playing the end tone. A
          // bounded fallback covers engines that omit the event after abort.
          if (ended) this.cue.play("voice-end");
          else {
            const clear = () => {
              clearTimeout(endTimer);
              speech.onend = null;
              if (this.clearEndCue === clear) this.clearEndCue = null;
            };
            const play = () => {
              if (this.clearEndCue !== clear) return;
              clear();
              this.cue.play("voice-end");
            };
            const endTimer = setTimeout(play, 350);
            this.clearEndCue = clear;
            speech.onend = play;
          }
        }
        try { speech.abort(); } catch { /* The browser may already have ended capture. */ }
        resolve(result);
      };
      const cancel = () => finish({ status: "cancelled" });
      this.cancelCurrent = cancel;
      speech.lang = "ko-KR";
      speech.continuous = false;
      speech.interimResults = false;
      speech.maxAlternatives = 1;
      speech.onstart = () => {
        if (this.cancelCurrent !== cancel) return;
        clearTimeout(timer);
        started = true;
        this.cue.play("voice-start");
        // Give a spoken product name a short turn. stop() requests a final
        // transcript; abort() bounds even a stalled browser speech service.
        timer = setTimeout(() => {
          timer = setTimeout(() => finish({ status: "empty" }), 1500);
          try { speech.stop(); } catch { finish({ status: "empty" }); }
        }, 8000);
        onListening?.();
      };
      speech.onresult = event => {
        const text = Array.from(event.results)
          .filter(result => result.isFinal)
          .map(result => result[0]?.transcript.trim() ?? "")
          .filter(Boolean).join(" ");
        if (text) finish({ status: "recognized", text });
      };
      speech.onerror = event => finish(recognitionError(event.error));
      speech.onend = () => finish({ status: "empty" }, true);
      timer = setTimeout(() => finish({ status: "error" }), 15000);
      try { speech.start(); }
      catch (error) { finish(recognitionError(error instanceof Error ? error.name : "")); }
    });
  }

  cancel(): void { this.cancelCurrent?.(); }

  dispose(): void {
    this.cancel();
    this.clearEndCue?.();
    this.cue.dispose();
  }
}
