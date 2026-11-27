import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InventoryQrCamera, type InventoryQrCameraOptions, type InventoryQrCameraStatus, type InventoryQrFrameDecoder } from "../src/inventory-qr-camera";

const open: InventoryQrCamera[] = [];
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function media() {
  const track = { readyState: "live", stop: vi.fn(() => { track.readyState = "ended"; }) };
  return { track, stream: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream };
}
function fixture(extra: InventoryQrCameraOptions = {}) {
  const source = media();
  const drawImage = vi.fn(), setTransform = vi.fn();
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage, setTransform }) } as unknown as HTMLCanvasElement;
  const video = {
    srcObject: null, isConnected: true, videoWidth: 1920, videoHeight: 1080, readyState: 2,
    muted: false, autoplay: false, playsInline: false, setAttribute: vi.fn(),
    play: vi.fn(async () => {}), pause: vi.fn(), ownerDocument: { documentElement: null },
  } as unknown as HTMLVideoElement;
  const decode = vi.fn<InventoryQrFrameDecoder["decode"]>(() => null);
  const dispose = vi.fn();
  const getUserMedia = vi.fn(async (_constraints: MediaStreamConstraints) => source.stream);
  const camera = new InventoryQrCamera({
    isSecureContext: () => true, document: null, window: null,
    getUserMedia, createCanvas: () => canvas, createDecoder: () => ({ decode, dispose }), ...extra,
  });
  open.push(camera);
  return { camera, video, canvas, source, decode, dispose, getUserMedia, drawImage, setTransform };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  for (const camera of open.splice(0)) camera.dispose();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("inventory camera lifecycle", () => {
  it("requests no camera before explicit start, uses bounded rear-camera constraints, and decodes at most four frames per second", async () => {
    const f = fixture();
    expect(f.getUserMedia).not.toHaveBeenCalled();
    await f.camera.start(f.video, vi.fn());
    expect(f.getUserMedia).toHaveBeenCalledWith({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 10, max: 15 } } });
    expect(f.video.muted && f.video.playsInline).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.decode).toHaveBeenCalledTimes(1);
    expect(f.canvas.width).toBe(640);
    expect(f.canvas.height).toBe(360);
    await vi.advanceTimersByTimeAsync(249);
    expect(f.decode).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.decode).toHaveBeenCalledTimes(2);
    f.camera.stop();
    expect(f.source.track.readyState).toBe("ended");
    expect(f.video.srcObject).toBeNull();
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.decode).toHaveBeenCalledTimes(2);
  });

  it("tries a rotated frame after two misses without cropping or increasing decode frequency", async () => {
    const f = fixture();
    await f.camera.start(f.video, vi.fn());
    await vi.advanceTimersByTimeAsync(500);
    expect(f.decode).toHaveBeenCalledTimes(3);
    expect(f.setTransform).toHaveBeenLastCalledWith(0, 1, -1, 0, 360, 0);
    expect([f.canvas.width, f.canvas.height]).toEqual([360, 640]);
    expect(f.drawImage).toHaveBeenLastCalledWith(f.video, 0, 0, 640, 360);
    await vi.advanceTimersByTimeAsync(250);
    expect(f.decode).toHaveBeenCalledTimes(4);
    expect(f.setTransform).toHaveBeenLastCalledWith(1, 0, 0, 1, 0, 0);
    expect([f.canvas.width, f.canvas.height]).toEqual([640, 360]);
  });

  it("retains fine supplier bars in the visible guide and falls back to both full-frame orientations", async () => {
    const f = fixture(), read = vi.fn(async () => {});
    Object.assign(f.video, { videoWidth: 720, videoHeight: 1280, clientWidth: 360, clientHeight: 180 });
    await f.camera.start(f.video, read, undefined, { continuous: true, productCodes: true });
    expect(f.getUserMedia).toHaveBeenCalledWith({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 15, max: 15 } } });
    await vi.advanceTimersByTimeAsync(0);
    expect(f.canvas.width).toBe(662);
    expect(f.canvas.height).toBe(259);
    expect(f.drawImage.mock.lastCall?.[2]).toBeCloseTo(510.4);
    await vi.advanceTimersByTimeAsync(110);
    expect(f.drawImage).toHaveBeenLastCalledWith(f.video, 0, 0, 270, 480);
    await vi.advanceTimersByTimeAsync(220);
    expect(f.setTransform).toHaveBeenLastCalledWith(0, 1, -1, 0, 480, 0);
    f.decode.mockReturnValue("0123456789012");
    await vi.advanceTimersByTimeAsync(550);
    expect(read).toHaveBeenCalledExactlyOnceWith("0123456789012");
    expect(f.getUserMedia).toHaveBeenCalledTimes(1);
    expect(f.source.track.readyState).toBe("live");
  });

  it("reports the physical barcode or QR format even when both contain plain text", async () => {
    const f = fixture(), read = vi.fn();
    f.decode.mockReturnValueOnce({ text: "CAT-01", kind: "qr" }).mockReturnValueOnce({ text: "CAT-02", kind: "barcode" });
    await f.camera.start(f.video, read, undefined, { continuous: true, productCodes: true });
    await vi.advanceTimersByTimeAsync(110);
    expect(read.mock.calls).toEqual([["CAT-01", "qr"], ["CAT-02", "barcode"]]);
  });

  it("requests a sharp library preview, keeps guide pixels, and enables supported continuous autofocus", async () => {
    const f = fixture();
    const applyConstraints = vi.fn(async () => {});
    Object.assign(f.source.track, {
      getCapabilities: () => ({ focusMode: ["single-shot", "continuous"] }),
      getConstraints: () => ({ width: { ideal: 1920 }, height: { ideal: 1080 } }),
      applyConstraints,
    });
    await f.camera.start(f.video, vi.fn(), undefined, { productCodes: true, highDetail: true });
    expect(f.getUserMedia).toHaveBeenCalledExactlyOnceWith({
      audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 24 } },
    });
    expect(applyConstraints).toHaveBeenCalledExactlyOnceWith({
      width: { ideal: 1920 }, height: { ideal: 1080 }, advanced: [{ focusMode: "continuous" }],
    });
    await vi.advanceTimersByTimeAsync(0);
    expect([f.canvas.width, f.canvas.height]).toEqual([1766, 778]);
    await vi.advanceTimersByTimeAsync(160);
    expect([f.canvas.width, f.canvas.height]).toEqual([1280, 720]);
    await vi.advanceTimersByTimeAsync(3500);
    expect(applyConstraints).toHaveBeenCalledTimes(1);
  });

  it("retries single-shot focus only after misses and stops refocusing when the camera closes", async () => {
    const f = fixture();
    const applyConstraints = vi.fn(async () => {});
    Object.assign(f.source.track, { getCapabilities: () => ({ focusMode: ["single-shot"] }), applyConstraints });
    await f.camera.start(f.video, vi.fn(), undefined, { productCodes: true, highDetail: true, continuous: true });
    await vi.advanceTimersByTimeAsync(2900);
    expect(applyConstraints).toHaveBeenCalledExactlyOnceWith({ advanced: [{ focusMode: "single-shot" }] });
    await vi.advanceTimersByTimeAsync(500);
    expect(applyConstraints).toHaveBeenCalledTimes(2);
    f.camera.stop();
    await vi.advanceTimersByTimeAsync(6000);
    expect(applyConstraints).toHaveBeenCalledTimes(2);
  });

  it("falls back to the device-selected rear camera size when the high-detail preference is rejected", async () => {
    const f = fixture();
    f.getUserMedia.mockRejectedValueOnce(new DOMException("width", "OverconstrainedError"));
    const read = vi.fn();
    await f.camera.start(f.video, read, undefined, { productCodes: true, highDetail: true });
    expect(f.getUserMedia).toHaveBeenNthCalledWith(2, { audio: false, video: { facingMode: { ideal: "environment" } } });
    f.decode.mockReturnValue("0123456789012");
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledExactlyOnceWith("0123456789012");
  });

  it("scans normally when a camera advertises focus controls that fail", async () => {
    const f = fixture(), read = vi.fn();
    const applyConstraints = vi.fn(async () => { throw new DOMException("focusMode", "OverconstrainedError"); });
    Object.assign(f.source.track, { getCapabilities: () => ({ focusMode: ["single-shot"] }), applyConstraints });
    await f.camera.start(f.video, read, undefined, { productCodes: true, highDetail: true });
    await vi.advanceTimersByTimeAsync(3500);
    expect(applyConstraints).toHaveBeenCalledTimes(1);
    f.decode.mockReturnValue("9788999999810");
    await vi.advanceTimersByTimeAsync(160);
    expect(read).toHaveBeenCalledExactlyOnceWith("9788999999810");
  });

  it("accepts one QR then stops, and requires a new explicit start even for the same QR", async () => {
    const f = fixture();
    f.decode.mockReturnValue("  hwasun:item:synthetic  ");
    const decoded = vi.fn();
    await f.camera.start(f.video, decoded);
    await vi.advanceTimersByTimeAsync(2000);
    expect(decoded).toHaveBeenCalledExactlyOnceWith("hwasun:item:synthetic");
    expect(f.source.track.readyState).toBe("ended");
    expect(f.dispose).toHaveBeenCalledTimes(1);
    expect(f.camera.status.phase).toBe("idle");
    await f.camera.start(f.video, decoded);
    await vi.advanceTimersByTimeAsync(0);
    expect(decoded).toHaveBeenCalledTimes(2);
  });

  it("keeps one stream for successive inventory labels and waits for each save", async () => {
    const f = fixture(), saving = deferred<void>();
    const read = vi.fn(async (_code: string) => {}).mockImplementationOnce(() => saving.promise);
    f.decode.mockReturnValue("A");
    await f.camera.startContinuous(f.video, read);
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.decode).toHaveBeenCalledTimes(1);
    saving.resolve();
    await vi.advanceTimersByTimeAsync(1000);
    expect(read.mock.calls).toEqual([["A"]]);
    f.decode.mockReturnValue("B");
    await vi.advanceTimersByTimeAsync(500);
    f.decode.mockReturnValue(null);
    await vi.advanceTimersByTimeAsync(1000);
    f.decode.mockReturnValue("B");
    await vi.advanceTimersByTimeAsync(500);
    expect(read.mock.calls).toEqual([["A"], ["B"], ["B"]]);
    expect(f.getUserMedia).toHaveBeenCalledTimes(1);
    expect(f.source.track.readyState).toBe("live");
    f.camera.stop();
    expect(f.source.track.readyState).toBe("ended");
  });

  it("settles a stopped pending permission request and stops a stream granted later", async () => {
    const pending = deferred<MediaStream>();
    const f = fixture({ getUserMedia: () => pending.promise });
    const decoded = vi.fn();
    const starting = f.camera.start(f.video, decoded);
    f.camera.stop();
    await starting;
    const late = media();
    pending.resolve(late.stream);
    await vi.advanceTimersByTimeAsync(0);
    expect(late.track.readyState).toBe("ended");
    expect(f.video.srcObject).toBeNull();
    expect(decoded).not.toHaveBeenCalled();
  });

  it("drops a delayed shelf decode across a skip and holds that label until replaced or removed", async () => {
    const f = fixture(), oldFrame = deferred<string | null>(), read = vi.fn();
    let target = "book-1";
    f.decode.mockReturnValue("A").mockReturnValueOnce(oldFrame.promise);
    await f.camera.start(f.video, read, undefined, { continuous: true, productCodes: true, frameTarget: () => target });
    await vi.advanceTimersByTimeAsync(0);
    target = "book-2";
    oldFrame.resolve("A");
    await vi.advanceTimersByTimeAsync(550);
    expect(read).not.toHaveBeenCalled();
    f.decode.mockReturnValue("B");
    await vi.advanceTimersByTimeAsync(220);
    target = "book-3";
    await vi.advanceTimersByTimeAsync(550);
    expect(read.mock.calls).toEqual([["B"]]);
    f.decode.mockReturnValue(null);
    await vi.advanceTimersByTimeAsync(550);
    f.decode.mockReturnValue("B");
    await vi.advanceTimersByTimeAsync(220);
    expect(read.mock.calls).toEqual([["B"], ["B"]]);
    expect(f.getUserMedia).toHaveBeenCalledTimes(1);
    expect(f.source.track.readyState).toBe("live");
  });

  it("never delivers a label already visible while awaiting a shelf decision", async () => {
    const f = fixture(), read = vi.fn();
    let target: string | null = null;
    f.decode.mockReturnValue("waiting-label");
    await f.camera.start(f.video, read, undefined, { continuous: true, productCodes: true, frameTarget: () => target });
    await vi.advanceTimersByTimeAsync(220);
    target = "next-book";
    await vi.advanceTimersByTimeAsync(550);
    expect(read).not.toHaveBeenCalled();
    f.decode.mockReturnValue("next-label");
    await vi.advanceTimersByTimeAsync(220);
    expect(read).toHaveBeenCalledExactlyOnceWith("next-label");
  });

  it("disposes a late frame decoder after navigation without reviving video", async () => {
    const pending = deferred<InventoryQrFrameDecoder>();
    const f = fixture({ createDecoder: () => pending.promise });
    const starting = f.camera.start(f.video, vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    expect(f.video.srcObject).toBe(f.source.stream);
    f.camera.stop();
    await starting;
    const dispose = vi.fn();
    pending.resolve({ decode: () => "late-code", dispose });
    await vi.advanceTimersByTimeAsync(0);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(f.video.srcObject).toBeNull();
    expect(f.source.track.readyState).toBe("ended");
  });

  it("cannot attach an old permission grant over a newer active camera", async () => {
    const pending = deferred<MediaStream>();
    const newest = media(), old = media();
    let requests = 0;
    const f = fixture({ getUserMedia: () => ++requests === 1 ? pending.promise : Promise.resolve(newest.stream) });
    const oldRead = vi.fn();
    const first = f.camera.start(f.video, oldRead);
    await f.camera.start(f.video, vi.fn());
    await first;
    pending.resolve(old.stream);
    await vi.advanceTimersByTimeAsync(0);
    expect(old.track.readyState).toBe("ended");
    expect(newest.track.readyState).toBe("live");
    expect(f.video.srcObject).toBe(newest.stream);
    expect(oldRead).not.toHaveBeenCalled();
    expect(f.camera.status.phase).toBe("scanning");
  });

  it("ignores an old delayed decode after a newer scan starts on the same video", async () => {
    const oldDecode = deferred<string | null>();
    const first = media(), second = media();
    let attempt = 0;
    const f = fixture({
      getUserMedia: async () => attempt === 0 ? first.stream : second.stream,
      createDecoder: () => ++attempt === 1 ? { decode: () => oldDecode.promise } : { decode: () => "second-stage-code" },
    });
    const oldRead = vi.fn(), newRead = vi.fn();
    await f.camera.start(f.video, oldRead);
    await vi.advanceTimersByTimeAsync(0);
    await f.camera.start(f.video, newRead);
    expect(first.track.readyState).toBe("ended");
    expect(f.video.srcObject).toBe(second.stream);
    oldDecode.resolve("stale-first-stage-code");
    await vi.advanceTimersByTimeAsync(0);
    expect(oldRead).not.toHaveBeenCalled();
    expect(newRead).toHaveBeenCalledExactlyOnceWith("second-stage-code");
    expect(second.track.readyState).toBe("ended");
  });

  it("stops for pagehide and hidden document, removes listeners, and does not silently restart", async () => {
    const visibility = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState });
    const page = new EventTarget();
    const removed = vi.spyOn(visibility, "removeEventListener");
    const f = fixture({ document: visibility, window: page });
    await f.camera.start(f.video, vi.fn());
    visibility.visibilityState = "hidden";
    visibility.dispatchEvent(new Event("visibilitychange"));
    expect(f.source.track.readyState).toBe("ended");
    expect(removed).toHaveBeenCalled();
    visibility.visibilityState = "visible";
    visibility.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.getUserMedia).toHaveBeenCalledTimes(1);
    await f.camera.start(f.video, vi.fn());
    page.dispatchEvent(new Event("pagehide"));
    expect(f.video.srcObject).toBeNull();
    expect(f.camera.status.phase).toBe("idle");
  });

  it("releases active tracks as soon as its video is removed", async () => {
    let detach!: () => void;
    const unobserve = vi.fn();
    const f = fixture({ observeRemoval: (_video, removed) => { detach = removed; return unobserve; } });
    await f.camera.start(f.video, vi.fn());
    detach();
    expect(f.source.track.readyState).toBe("ended");
    expect(f.video.srcObject).toBeNull();
    expect(unobserve).toHaveBeenCalledTimes(1);
  });

  it("does not request camera permission on insecure pages", async () => {
    const f = fixture({ isSecureContext: () => false });
    await expect(f.camera.start(f.video, vi.fn())).rejects.toMatchObject({ code: "insecure" });
    expect(f.getUserMedia).not.toHaveBeenCalled();
    expect(f.camera.status).toMatchObject({ phase: "error", code: "insecure" });
  });

  it("reports permission failure without exposing raw hardware details and does not retain camera state", async () => {
    const f = fixture({ getUserMedia: async () => { throw new DOMException("private-device-information", "NotAllowedError"); } });
    const status: InventoryQrCameraStatus[] = [];
    await expect(f.camera.start(f.video, vi.fn(), value => status.push(value))).rejects.toMatchObject({ code: "permission" });
    expect(status.at(-1)).toMatchObject({ phase: "error", code: "permission" });
    expect(status.at(-1)?.message).not.toContain("private-device-information");
    expect(f.video.srcObject).toBeNull();
    expect(f.camera.status.message).toContain("직접 입력");
  });

  it("stops a broken decoder instead of looping indefinitely", async () => {
    const f = fixture();
    f.decode.mockImplementation(() => { throw new Error("unexpected decoder failure"); });
    await f.camera.start(f.video, vi.fn());
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.decode).toHaveBeenCalledTimes(1);
    expect(f.source.track.readyState).toBe("ended");
    expect(f.camera.status).toMatchObject({ phase: "error", code: "decode" });
  });

  it("settles an interrupted video startup and rejects reuse after disposal", async () => {
    const play = deferred<void>();
    const f = fixture();
    f.video.play = () => play.promise;
    const starting = f.camera.start(f.video, vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    f.camera.dispose();
    await starting;
    expect(f.source.track.readyState).toBe("ended");
    play.resolve();
    await vi.advanceTimersByTimeAsync(0);
    await expect(f.camera.start(f.video, vi.fn())).rejects.toMatchObject({ code: "disposed" });
    expect(f.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it("bounds stalled video playback and releases media before reporting startup failure", async () => {
    const play = deferred<void>();
    const f = fixture();
    f.video.play = () => play.promise;
    const starting = f.camera.start(f.video, vi.fn());
    const failed = expect(starting).rejects.toMatchObject({ code: "video" });
    await vi.advanceTimersByTimeAsync(10000);
    await failed;
    expect(f.source.track.readyState).toBe("ended");
    expect(f.video.srcObject).toBeNull();
    expect(f.camera.status).toMatchObject({ phase: "error", code: "video" });
  });
});
