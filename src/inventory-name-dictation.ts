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

interface SpeechBrowser {
  isSecureContext?: boolean;
  SpeechRecognition?: new () => NameRecognition;
  webkitSpeechRecognition?: new () => NameRecognition;
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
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
  private audio: AudioContext | null = null;
  private cancelCurrent: (() => void) | null = null;

  constructor(private readonly browser: () => SpeechBrowser | undefined = browserWindow) {}

  private get recognizer() {
    const host = this.browser();
    if (host?.isSecureContext === false) return undefined;
    return host?.SpeechRecognition ?? host?.webkitSpeechRecognition;
  }

  get supported(): boolean { return !!this.recognizer; }

  // Call within the switch or camera-start gesture; resuming later when the
  // barcode is detected may be blocked by the mobile audio autoplay policy.
  armCue(): void {
    try {
      const host = this.browser();
      const Audio = host?.AudioContext ?? host?.webkitAudioContext;
      if (!Audio || !this.supported) return;
      if (!this.audio || this.audio.state === "closed") this.audio = new Audio();
      if (this.audio.state !== "running") void this.audio.resume().catch(() => {});
    } catch { /* The listening indicator also works when audio is unavailable. */ }
  }

  private playCue(): void {
    const audio = this.audio;
    if (!audio || audio.state !== "running") return;
    try {
      const note = audio.createOscillator();
      const volume = audio.createGain();
      const start = audio.currentTime;
      note.frequency.setValueAtTime(784, start);
      note.frequency.setValueAtTime(1047, start + 0.075);
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(0.1, start + 0.012);
      volume.gain.exponentialRampToValueAtTime(0.002, start + 0.07);
      volume.gain.linearRampToValueAtTime(0.1, start + 0.086);
      volume.gain.exponentialRampToValueAtTime(0.001, start + 0.19);
      note.connect(volume);
      volume.connect(audio.destination);
      note.onended = () => { note.disconnect(); volume.disconnect(); };
      note.start(start);
      note.stop(start + 0.2);
    } catch { /* Optional feedback must not interrupt speech capture. */ }
  }

  listen(onListening?: () => void): Promise<NameDictationResult> {
    this.cancel();
    const Recognition = this.recognizer;
    if (!Recognition) return Promise.resolve({ status: "unavailable" });
    let speech: NameRecognition;
    try { speech = new Recognition(); }
    catch (error) { return Promise.resolve(recognitionError(error instanceof Error ? error.name : "")); }

    return new Promise(resolve => {
      let timer: ReturnType<typeof setTimeout>;
      const finish = (result: NameDictationResult) => {
        if (this.cancelCurrent !== cancel) return;
        this.cancelCurrent = null;
        clearTimeout(timer);
        speech.onstart = speech.onresult = speech.onend = speech.onerror = null;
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
        this.playCue();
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
      speech.onend = () => finish({ status: "empty" });
      timer = setTimeout(() => finish({ status: "error" }), 15000);
      try { speech.start(); }
      catch (error) { finish(recognitionError(error instanceof Error ? error.name : "")); }
    });
  }

  cancel(): void { this.cancelCurrent?.(); }

  dispose(): void {
    this.cancel();
    const audio = this.audio;
    this.audio = null;
    if (audio && audio.state !== "closed") void audio.close().catch(() => {});
  }
}
