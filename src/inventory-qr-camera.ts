import type { InventoryLabelKind } from "./inventory-field-types";

export type InventoryQrCameraPhase = "idle" | "starting" | "scanning" | "error";
export type InventoryQrCameraErrorCode = "insecure" | "unsupported" | "permission" | "missing" | "busy" | "video" | "decode" | "disposed";
export type InventoryQrCameraStatus = { phase: InventoryQrCameraPhase; message: string; code?: InventoryQrCameraErrorCode };

export class InventoryQrCameraError extends Error {
  constructor(readonly code: InventoryQrCameraErrorCode, message: string) {
    super(message);
    this.name = "InventoryQrCameraError";
  }
}

type DecodedFrame = string | { text: string; kind: InventoryLabelKind } | null;
const heldCodeNoticeDelayMs = 1500;

/** A frame decoder receives local pixels only. It never owns the camera or uploads them. */
export interface InventoryQrFrameDecoder {
  decode(canvas: HTMLCanvasElement): DecodedFrame | Promise<DecodedFrame>;
  dispose?(): void;
}

type VisibilitySource = Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;
type PageSource = Pick<Window, "addEventListener" | "removeEventListener">;
export type InventoryQrCameraOptions = {
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  createDecoder?: () => InventoryQrFrameDecoder | Promise<InventoryQrFrameDecoder>;
  createCanvas?: () => HTMLCanvasElement;
  isSecureContext?: () => boolean;
  document?: VisibilitySource | null;
  window?: PageSource | null;
  observeRemoval?: (video: HTMLVideoElement, removed: () => void) => (() => void);
  frameDelayMs?: number;
};

type Session = {
  video: HTMLVideoElement;
  onDecoded: (value: string, kind?: InventoryLabelKind) => void | Promise<void>;
  continuous: boolean;
  productCodes: boolean;
  highDetail: boolean;
  refocus: (() => void) | null;
  frameTarget?: () => string | null;
  lastCode: string;
  onRepeatedCode?: (value: string) => void;
  heldRepeat: {
    deliveredTarget: string;
    candidate: { target: string; since: number } | null;
    reportedTargets: Set<string>;
  } | null;
  onStatus?: (status: InventoryQrCameraStatus) => void;
  cancelled: Promise<null>;
  cancel(): void;
  stream: MediaStream | null;
  decoder: InventoryQrFrameDecoder | null;
  canvas: HTMLCanvasElement | null;
  context: CanvasRenderingContext2D | null;
  timer: ReturnType<typeof setTimeout> | null;
  startupTimer: ReturnType<typeof setTimeout> | null;
  cleanup: (() => void)[];
  missedFrames: number;
};

const stopTracks = (stream: MediaStream | null) => {
  for (const track of stream?.getTracks() ?? []) {
    try { track.stop(); } catch { /* A disconnected device may already be stopped. */ }
  }
};

function startAutofocus(stream: MediaStream): (() => void) | null {
  const track = stream.getVideoTracks?.()[0];
  if (!track?.getCapabilities || !track.applyConstraints) return null;
  try {
    // Focus support is an Image Capture extension and varies by lens/browser.
    type FocusMode = "continuous" | "single-shot";
    const { focusMode } = track.getCapabilities() as MediaTrackCapabilities & { focusMode?: string[] };
    const mode: FocusMode | undefined = focusMode?.includes("continuous") ? "continuous" :
      focusMode?.includes("single-shot") ? "single-shot" : undefined;
    if (!mode) return null;
    const focus: MediaTrackConstraintSet & { focusMode: FocusMode } = { focusMode: mode };
    const constraints = track.getConstraints?.() ?? {};
    const settings = { ...constraints, advanced: [...(constraints.advanced ?? []), focus] };
    let lastFocus = -Infinity, pending = false, unsupported = false;
    const refocus = () => {
      if (pending || unsupported || track.readyState !== "live" || Date.now() - lastFocus < 3000) return;
      lastFocus = Date.now();
      pending = true;
      try {
        void track.applyConstraints(settings).catch(() => { unsupported = true; }).finally(() => { pending = false; });
      } catch { unsupported = true; }
    };
    refocus();
    return mode === "single-shot" ? refocus : null;
  } catch {
    return null;
  }
}

async function browserDecoder(): Promise<InventoryQrFrameDecoder> {
  const { BarcodeFormat, BrowserMultiFormatReader } = await import("@zxing/browser");
  const reader = new BrowserMultiFormatReader();
  // EAN-13 remains EAN-13 even when it begins with zero. Enabling UPC-A here
  // would let ZXing silently remove that zero from some supplier identifiers.
  reader.possibleFormats = [BarcodeFormat.QR_CODE, BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.CODE_128, BarcodeFormat.CODE_39];
  return {
    decode(canvas) {
      try {
        const result = reader.decodeFromCanvas(canvas);
        return { text: result.getText(), kind: result.getBarcodeFormat() === BarcodeFormat.QR_CODE ? "qr" : "barcode" };
      }
      catch (error) {
        // An absent/partial code in this frame is normal; other failures stop it.
        const kind = error && typeof error === "object" && "getKind" in error && typeof error.getKind === "function" ? String(error.getKind()) : "";
        const name = kind || (error instanceof Error ? error.name : "");
        if (["NotFoundException", "ChecksumException", "FormatException"].includes(name)) return null;
        throw error;
      }
    },
  };
}

export async function readLibraryBarcodePhoto(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  let decoder: InventoryQrFrameDecoder | undefined;
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("사진을 읽을 수 없습니다.");
    decoder = await browserDecoder();
    // Keep the bars sharp in the center before trying the full photo.
    for (const crop of [0.6, 1]) {
      const w = image.naturalWidth * crop, h = image.naturalHeight * crop;
      const scale = Math.min(1, 2560 / Math.max(w, h));
      for (const rotate of [false, true]) {
        const width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale));
        canvas.width = rotate ? height : width;
        canvas.height = rotate ? width : height;
        if (rotate) context.setTransform(0, 1, -1, 0, height, 0);
        context.drawImage(image, (image.naturalWidth - w) / 2, (image.naturalHeight - h) / 2, w, h, 0, 0, width, height);
        const result = await decoder.decode(canvas);
        if (result) return typeof result === "string" ? result : result.text;
      }
    }
    throw new Error("사진에서 바코드를 찾지 못했습니다.");
  } finally {
    URL.revokeObjectURL(url);
    decoder?.dispose?.();
  }
}

function cameraError(error: unknown): InventoryQrCameraError {
  if (error instanceof InventoryQrCameraError) return error;
  const name = error && typeof error === "object" && "name" in error ? String(error.name) : "";
  if (["NotAllowedError", "PermissionDeniedError"].includes(name))
    return new InventoryQrCameraError("permission", "카메라 사용을 허용해 주세요. 브라우저 설정에서 권한을 확인하거나 QR·바코드 내용을 직접 입력할 수 있습니다.");
  if (["NotFoundError", "DevicesNotFoundError"].includes(name))
    return new InventoryQrCameraError("missing", "사용할 카메라를 찾지 못했습니다. 카메라가 연결된 기기를 사용하거나 QR·바코드 내용을 직접 입력해 주세요.");
  if (["NotReadableError", "TrackStartError"].includes(name))
    return new InventoryQrCameraError("busy", "다른 앱이 카메라를 사용 중일 수 있습니다. 카메라를 사용하는 앱을 닫은 뒤 다시 스캔해 주세요.");
  if (name === "SecurityError")
    return new InventoryQrCameraError("insecure", "카메라는 HTTPS 주소에서 사용할 수 있습니다. 보안 연결을 확인하거나 QR·바코드 내용을 직접 입력해 주세요.");
  return new InventoryQrCameraError("video", "카메라를 시작하지 못했습니다. 연결과 권한을 확인한 뒤 다시 스캔하거나 QR·바코드 내용을 직접 입력해 주세요.");
}

/** Dispatch scans release the camera after one label. Physical inventory sessions
 * can keep it open until the operator pauses, closes, or leaves the scanner. */
export class InventoryQrCamera {
  private session: Session | null = null;
  private disposed = false;
  private value: InventoryQrCameraStatus = { phase: "idle", message: "스캔할 때만 카메라를 켭니다." };
  constructor(private readonly options: InventoryQrCameraOptions = {}) {}
  get status(): InventoryQrCameraStatus { return { ...this.value }; }

  startContinuous(video: HTMLVideoElement, onDecoded: (value: string) => Promise<void>, onStatus?: Session["onStatus"]) {
    return this.start(video, onDecoded, onStatus, { continuous: true });
  }

  async start(
    video: HTMLVideoElement,
    onDecoded: Session["onDecoded"],
    onStatus?: Session["onStatus"],
    { continuous = false, productCodes = false, highDetail = false, frameTarget, onRepeatedCode, discardedCode }: {
      continuous?: boolean; productCodes?: boolean; highDetail?: boolean; frameTarget?: () => string | null;
      onRepeatedCode?: (value: string) => void; discardedCode?: string;
    } = {},
  ): Promise<void> {
    this.stop();
    if (this.disposed) throw new InventoryQrCameraError("disposed", "닫힌 카메라입니다. 스캔 화면을 다시 열어 주세요.");
    let cancel!: () => void;
    const cancelled = new Promise<null>(resolve => { cancel = () => resolve(null); });
    const session: Session = {
      video, onDecoded, onStatus, continuous, productCodes, highDetail, refocus: null, frameTarget, onRepeatedCode,
      lastCode: continuous ? discardedCode?.trim() ?? "" : "", heldRepeat: null,
      cancelled, cancel, stream: null, decoder: null, canvas: null, context: null, timer: null, startupTimer: null, cleanup: [], missedFrames: 0,
    };
    this.session = session;
    this.notify(session, { phase: "starting", message: "카메라 권한과 연결을 확인합니다." });
    try {
      if (!(this.options.isSecureContext?.() ?? globalThis.isSecureContext === true))
        throw new InventoryQrCameraError("insecure", "카메라는 HTTPS 주소에서 사용할 수 있습니다. 보안 연결을 확인하거나 QR·바코드 내용을 직접 입력해 주세요.");
      if (!video.isConnected) throw new InventoryQrCameraError("video", "카메라 화면을 연 뒤 스캔을 시작해 주세요.");
      const visibility = this.options.document === undefined ? (typeof document === "undefined" ? null : document) : this.options.document;
      if (visibility?.visibilityState === "hidden") throw new InventoryQrCameraError("video", "현재 화면으로 돌아온 뒤 다시 스캔해 주세요.");
      this.watchLifecycle(session, visibility);
      const acquire = this.options.getUserMedia ?? ((constraints: MediaStreamConstraints) => {
        if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia)
          throw new InventoryQrCameraError("unsupported", "이 브라우저에서 카메라를 사용할 수 없습니다. 다른 브라우저를 사용하거나 QR·바코드 내용을 직접 입력해 주세요.");
        return navigator.mediaDevices.getUserMedia(constraints);
      });
      const facingMode = { ideal: "environment" };
      const standardVideo = { facingMode, width: { ideal: productCodes ? 1280 : 640 }, height: { ideal: productCodes ? 720 : 480 }, frameRate: { ideal: productCodes ? 15 : 10, max: 15 } };
      const detailVideo = { facingMode, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 24 } };
      const acquisition = Promise.resolve(acquire({ audio: false, video: highDetail ? detailVideo : standardVideo })).catch(error => {
        // Older drivers can reject even a preferred size. Retry without a
        // size preference while keeping permission and device errors intact.
        if (!highDetail || !this.current(session) || !["OverconstrainedError", "ConstraintNotSatisfiedError"].includes(error?.name)) throw error;
        return acquire({ audio: false, video: { facingMode } });
      });
      // Permission prompts cannot be cancelled by the page. A late granted stream
      // must still be stopped after navigation, stop(), or a newer start().
      void acquisition.then(stream => { if (!this.current(session)) stopTracks(stream); }, () => {});
      const stream = await Promise.race([acquisition, cancelled]);
      if (!stream) return;
      if (!this.current(session)) { stopTracks(stream); return; }
      session.stream = stream;
      video.muted = true; video.autoplay = true; video.playsInline = true;
      video.setAttribute("playsinline", "");
      video.srcObject = stream;
      if (highDetail) session.refocus = startAutofocus(stream);
      const factory = Promise.resolve((this.options.createDecoder ?? browserDecoder)());
      void factory.then(decoder => { if (!this.current(session)) decoder.dispose?.(); }, () => {});
      const decoder = await Promise.race([factory, cancelled]);
      if (!decoder) return;
      if (!this.current(session)) { decoder.dispose?.(); return; }
      session.decoder = decoder;
      session.canvas = this.options.createCanvas?.() ?? video.ownerDocument.createElement("canvas");
      session.context = session.canvas.getContext("2d", { willReadFrequently: true });
      if (!session.context) throw new InventoryQrCameraError("unsupported", "이 브라우저에서 QR·바코드 화면을 읽을 수 없습니다. 다른 브라우저를 사용하거나 QR·바코드 내용을 직접 입력해 주세요.");
      const playbackTimeout = new Promise<never>((_resolve, reject) => {
        session.startupTimer = setTimeout(() => reject(new InventoryQrCameraError("video", "카메라 화면을 재생하지 못했습니다. 다시 스캔하거나 QR·바코드 내용을 직접 입력해 주세요.")), 10000);
      });
      await Promise.race([Promise.resolve(video.play()), cancelled, playbackTimeout]);
      if (!this.current(session)) return;
      if (session.startupTimer !== null) clearTimeout(session.startupTimer);
      session.startupTimer = null;
      this.notify(session, { phase: "scanning", message: "QR 또는 바코드 전체가 화면에 들어오도록 맞춰 주세요." });
      session.timer = setTimeout(() => { void this.scanFrame(session); }, 0);
    } catch (error) {
      if (!this.current(session)) return;
      const failure = cameraError(error);
      this.fail(session, failure);
      throw failure;
    }
  }

  stop(): void {
    if (this.session) this.finish(this.session, { phase: "idle", message: "카메라를 중지했습니다. 다시 스캔할 때 켜집니다." });
  }
  dispose(): void { this.stop(); this.disposed = true; }

  private current(session: Session) { return this.session === session && !this.disposed; }
  private notify(session: Session, status: InventoryQrCameraStatus) {
    this.value = status;
    session.onStatus?.({ ...status });
  }
  private finish(session: Session, status: InventoryQrCameraStatus) {
    if (this.session !== session) return;
    this.session = null;
    session.cancel();
    if (session.timer !== null) clearTimeout(session.timer);
    if (session.startupTimer !== null) clearTimeout(session.startupTimer);
    for (const remove of session.cleanup.splice(0)) { try { remove(); } catch { /* Continue releasing owned media if a view was already destroyed. */ } }
    stopTracks(session.stream);
    try { session.decoder?.dispose?.(); } catch { /* Decoder disposal must not prevent video detachment. */ }
    if (session.video.srcObject === session.stream) {
      try { session.video.pause(); } catch { /* The video may already be detached. */ }
      session.video.srcObject = null;
    }
    this.notify(session, status);
  }
  private fail(session: Session, error: InventoryQrCameraError) {
    this.finish(session, { phase: "error", message: error.message, code: error.code });
  }
  private watchLifecycle(session: Session, visibility: VisibilitySource | null) {
    if (visibility) {
      const hidden = () => { if (visibility.visibilityState === "hidden") this.finish(session, { phase: "idle", message: "다른 화면으로 이동해 카메라를 껐습니다. 돌아온 뒤 다시 스캔해 주세요." }); };
      visibility.addEventListener("visibilitychange", hidden);
      session.cleanup.push(() => visibility.removeEventListener("visibilitychange", hidden));
    }
    const page = this.options.window === undefined ? (typeof window === "undefined" ? null : window) : this.options.window;
    if (page) {
      const leaving = () => this.finish(session, { phase: "idle", message: "화면을 닫아 카메라를 껐습니다." });
      page.addEventListener("pagehide", leaving);
      session.cleanup.push(() => page.removeEventListener("pagehide", leaving));
    }
    if (this.options.observeRemoval) session.cleanup.push(this.options.observeRemoval(session.video, () => this.finish(session, { phase: "idle", message: "스캔 화면을 닫아 카메라를 껐습니다." })));
    else if (typeof MutationObserver !== "undefined" && session.video.ownerDocument.documentElement) {
      const observer = new MutationObserver(() => { if (!session.video.isConnected) this.finish(session, { phase: "idle", message: "스캔 화면을 닫아 카메라를 껐습니다." }); });
      observer.observe(session.video.ownerDocument.documentElement, { childList: true, subtree: true });
      session.cleanup.push(() => observer.disconnect());
    }
  }
  private async scanFrame(session: Session): Promise<void> {
    if (!this.current(session)) return;
    if (!session.video.isConnected) { this.stop(); return; }
    try {
      const { video, canvas, context, decoder } = session;
      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0 && canvas && context && decoder) {
        const target = session.frameTarget?.();
        const rotate = session.missedFrames === (session.productCodes ? 3 : 2);
        // In receiving, preserve the thin bars under the visible guide before
        // trying the entire frame. The camera preview uses object-fit: cover.
        const guided = session.productCodes && session.missedFrames % 2 === 0;
        let sourceWidth = video.videoWidth, sourceHeight = video.videoHeight;
        if (guided) {
          const previewAspect = video.clientWidth && video.clientHeight ? video.clientWidth / video.clientHeight : sourceWidth / sourceHeight;
          sourceWidth = Math.min(video.videoWidth, video.videoHeight * previewAspect) * 0.92;
          sourceHeight = Math.min(video.videoHeight, video.videoWidth / previewAspect) * 0.72;
        }
        const scale = session.highDetail
          ? Math.min(1, (guided ? 1920 : 1280) / Math.max(sourceWidth, sourceHeight), (guided ? 1080 : 960) / Math.min(sourceWidth, sourceHeight))
          : Math.min(1, (guided ? 1280 : 640) / sourceWidth, (guided ? 720 : 480) / sourceHeight);
        const width = Math.max(1, Math.round(sourceWidth * scale)), height = Math.max(1, Math.round(sourceHeight * scale));
        const frameWidth = rotate ? height : width, frameHeight = rotate ? width : height;
        if (canvas.width !== frameWidth) canvas.width = frameWidth;
        if (canvas.height !== frameHeight) canvas.height = frameHeight;
        if (rotate) context.setTransform(0, 1, -1, 0, height, 0);
        else context.setTransform(1, 0, 0, 1, 0, 0);
        if (guided) context.drawImage(video, (video.videoWidth - sourceWidth) / 2, (video.videoHeight - sourceHeight) / 2, sourceWidth, sourceHeight, 0, 0, width, height);
        else context.drawImage(video, 0, 0, width, height);
        const frame = await decoder.decode(canvas);
        if (!this.current(session)) return;
        const value = typeof frame === "string" ? frame : frame?.text;

        const code = typeof value === "string" && value.length <= 8192 ? value.trim() : "";
        if (code) {
          const kind = session.productCodes && frame && typeof frame === "object" ? frame.kind : undefined;
          const scanned: [string, InventoryLabelKind?] = kind ? [code, kind] : [code];
          if (!session.continuous) {
            this.finish(session, { phase: "idle", message: "코드를 확인하고 카메라를 껐습니다." });
            try { await session.onDecoded(...scanned); }
            catch { this.notify(session, { phase: "error", code: "decode", message: "코드 확인 결과를 처리하지 못했습니다. 다시 스캔해 주세요." }); }
            return;
          }
          session.missedFrames = 0;
          if (code !== session.lastCode) {
            session.lastCode = code;
            session.heldRepeat = null;
            // A frame captured before a skip, or while the desk is paused,
            // still latches the visible code so it cannot affect the next book.
            if (target !== null && target === session.frameTarget?.()) {
              if (target && session.onRepeatedCode) {
                session.heldRepeat = { deliveredTarget: target, candidate: null, reportedTargets: new Set() };
              }
              await session.onDecoded(...scanned);
            }
          } else {
            this.reportHeldCode(session, target);
          }
        } else {
          // Re-arm a held label only after a full cycle of missed views. A
          // different label can be accepted on the immediately following frame.
          if (rotate) {
            session.lastCode = "";
            session.heldRepeat = null;
          } else if (session.heldRepeat?.candidate && target !== session.heldRepeat.candidate.target) {
            session.heldRepeat.candidate = null;
          }
          session.missedFrames = rotate ? 0 : session.missedFrames + 1;
          if (rotate && target !== null) session.refocus?.();
        }
      }
      if (this.current(session)) {
        const delay = session.highDetail ? 160 :
          Math.max(session.productCodes ? 110 : 200, Math.min(1000, this.options.frameDelayMs ?? (session.productCodes ? 110 : 250)));
        session.timer = setTimeout(() => { void this.scanFrame(session); }, delay);
      }
    } catch {
      if (this.current(session)) this.fail(session, new InventoryQrCameraError("decode", "QR·바코드 화면을 읽지 못했습니다. 카메라를 다시 열거나 QR·바코드 내용을 직접 입력해 주세요."));
    }
  }

  private reportHeldCode(session: Session, target: string | null | undefined): void {
    const repeat = session.heldRepeat;
    if (!repeat) return;
    if (!target || target === repeat.deliveredTarget || target !== session.frameTarget?.()) {
      repeat.candidate = null;
      return;
    }
    if (repeat.reportedTargets.has(target)) return;
    if (repeat.candidate?.target !== target) {
      repeat.candidate = { target, since: Date.now() };
      return;
    }
    if (Date.now() - repeat.candidate.since < heldCodeNoticeDelayMs) return;
    repeat.reportedTargets.add(target);
    // A newer book may carry the same printed code. Only the operator can
    // decide whether this is a second copy or the last label still in view.
    session.onRepeatedCode?.(session.lastCode);
  }
}
