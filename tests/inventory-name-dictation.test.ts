import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InventoryNameDictation } from "../src/inventory-name-dictation";

type TranscriptEvent = { results: { isFinal: boolean; 0: { transcript: string } }[] };
class Speech {
  lang = "";
  continuous = true;
  interimResults = true;
  maxAlternatives = 0;
  onstart: (() => void) | null = null;
  onresult: ((event: TranscriptEvent) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn();
  abort = vi.fn();
}

function transcript(text: string, isFinal = true): TranscriptEvent {
  return { results: [{ isFinal, 0: { transcript: text } }] };
}

function fixture(prefixed = false) {
  const microphones: Speech[] = [];
  class Recognition extends Speech { constructor() { super(); microphones.push(this); } }
  const oscillator = { start: vi.fn(), stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), frequency: { setValueAtTime: vi.fn() } };
  const gain = { connect: vi.fn(), disconnect: vi.fn(), gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() } };
  const resume = vi.fn(), close = vi.fn();
  class Audio {
    currentTime = 2;
    state = "suspended";
    resume = async () => { resume(); this.state = "running"; };
    close = async () => { close(); this.state = "closed"; };
    createOscillator = () => oscillator;
    createGain = () => gain;
  }
  vi.stubGlobal("window", prefixed
    ? { webkitSpeechRecognition: Recognition, webkitAudioContext: Audio, isSecureContext: true }
    : { SpeechRecognition: Recognition, AudioContext: Audio, isSecureContext: true });
  const engine = new InventoryNameDictation();
  return { engine, microphones, oscillator, resume, close };
}

describe("Korean product name dictation", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it.each([false, true])("arms only the cue before an accepted scan, then listens for a final product name (prefixed=%s)", async prefixed => {
    const { engine, microphones, oscillator, resume } = fixture(prefixed);
    expect(engine.supported).toBe(true);
    engine.armCue();
    expect(resume).toHaveBeenCalledOnce();
    expect(microphones).toHaveLength(0);
    const started = vi.fn();
    const result = engine.listen(started);
    const speech = microphones[0];
    expect(speech.start).toHaveBeenCalledOnce();
    expect(speech).toMatchObject({ lang: "ko-KR", interimResults: false, continuous: false, maxAlternatives: 1 });
    expect(oscillator.start).not.toHaveBeenCalled();
    speech.onstart!();
    expect(oscillator.start).toHaveBeenCalledOnce();
    expect(started).toHaveBeenCalledOnce();
    speech.onresult!(transcript("중간", false));
    expect(speech.abort).not.toHaveBeenCalled();
    speech.onresult!(transcript("  보석십자수 사슴  "));
    expect(await result).toEqual({ status: "recognized", text: "보석십자수 사슴" });
    expect(speech.abort).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("invalidates a superseded recognizer and closes the last one when the panel is dismissed", async () => {
    const { engine, microphones, close, oscillator } = fixture();
    engine.armCue();
    const previous = engine.listen();
    const lateResult = microphones[0].onresult!;
    const lateStart = microphones[0].onstart!;
    const next = engine.listen();
    expect(await previous).toEqual({ status: "cancelled" });
    lateStart();
    lateResult(transcript("이전 물품"));
    expect(oscillator.start).not.toHaveBeenCalled();
    microphones[1].onstart!();
    const lateFinal = microphones[1].onresult!;
    engine.dispose();
    lateFinal(transcript("닫힌 물품"));
    expect(await next).toEqual({ status: "cancelled" });
    expect(close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("requests the final transcript on timeout, then aborts a stalled listener", async () => {
    const { engine, microphones } = fixture();
    const idle = engine.listen();
    await vi.advanceTimersByTimeAsync(15000);
    expect(await idle).toEqual({ status: "error" });
    const heard = engine.listen();
    microphones[1].onstart!();
    await vi.advanceTimersByTimeAsync(8000);
    expect(microphones[1].stop).toHaveBeenCalledOnce();
    microphones[1].onresult!(transcript("연필 세트"));
    expect(await heard).toEqual({ status: "recognized", text: "연필 세트" });
    const silent = engine.listen();
    microphones[2].onstart!();
    await vi.advanceTimersByTimeAsync(9500);
    expect(await silent).toEqual({ status: "empty" });
    expect(microphones[2].abort).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([["not-allowed", "denied"], ["network", "error"], ["no-speech", "empty"], ["language-not-supported", "unavailable"]])(
    "keeps microphone or service failure %s separate from a usable transcript", async (error, status) => {
      const { engine, microphones } = fixture();
      const result = engine.listen();
      microphones[0].onerror!({ error });
      expect(await result).toEqual({ status });
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("reports missing support and catches browsers rejecting an automatic start", async () => {
    vi.stubGlobal("window", {});
    const engine = new InventoryNameDictation();
    expect(engine.supported).toBe(false);
    expect(await engine.listen()).toEqual({ status: "unavailable" });
    vi.stubGlobal("window", { SpeechRecognition: class extends Speech {
      start = vi.fn(() => { throw new DOMException("microphone denied", "NotAllowedError"); });
    } });
    expect(await engine.listen()).toEqual({ status: "denied" });
    expect(vi.getTimerCount()).toBe(0);
  });
});
