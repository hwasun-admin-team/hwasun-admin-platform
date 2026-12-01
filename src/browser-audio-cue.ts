type CueKind = "voice-start" | "voice-end" | "scan-complete";

export interface AudioCueBrowser {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

const tones: Record<CueKind, { first: number; second?: number; duration: number }> = {
  "voice-start": { first: 784, second: 1047, duration: 0.2 },
  "voice-end": { first: 698, second: 523, duration: 0.17 },
  "scan-complete": { first: 1320, duration: 0.1 },
};

function browserWindow(): AudioCueBrowser | undefined {
  return typeof window === "undefined" ? undefined : window;
}

export class BrowserAudioCue {
  private audio: AudioContext | null = null;

  constructor(private readonly browser: () => AudioCueBrowser | undefined = browserWindow) {}

  // Resume from the initiating gesture so audio remains available when an
  // asynchronous camera frame or speech event arrives.
  arm(): void {
    try {
      const host = this.browser();
      const Audio = host?.AudioContext ?? host?.webkitAudioContext;
      if (!Audio) return;
      if (!this.audio || this.audio.state === "closed") this.audio = new Audio();
      if (this.audio.state !== "running") void this.audio.resume().catch(() => {});
    } catch { /* The visual status remains available without sound. */ }
  }

  play(kind: CueKind): void {
    const audio = this.audio;
    if (!audio || audio.state !== "running") return;
    try {
      const { first, second, duration } = tones[kind];
      const note = audio.createOscillator();
      const volume = audio.createGain();
      const start = audio.currentTime;
      note.frequency.setValueAtTime(first, start);
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(0.1, start + 0.012);
      if (second !== undefined) {
        note.frequency.setValueAtTime(second, start + 0.075);
        volume.gain.exponentialRampToValueAtTime(0.002, start + 0.07);
        volume.gain.linearRampToValueAtTime(0.1, start + 0.086);
      }
      volume.gain.exponentialRampToValueAtTime(0.001, start + duration - 0.01);
      note.connect(volume);
      volume.connect(audio.destination);
      note.onended = () => { note.disconnect(); volume.disconnect(); };
      note.start(start);
      note.stop(start + duration);
    } catch { /* Optional feedback must never interrupt an operation. */ }
  }

  dispose(): void {
    const audio = this.audio;
    this.audio = null;
    if (audio && audio.state !== "closed") void audio.close().catch(() => {});
  }
}
