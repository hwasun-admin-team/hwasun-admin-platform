import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { BrowserAudioCue } from "./browser-audio-cue";
import { InventoryQrCamera, readLibraryBarcodePhoto, type InventoryQrCameraStatus } from "./inventory-qr-camera";
import { opsUUID } from "./operations-model";
import "./library-field.css";

const prefix = "hwasun:library:v1:book";

export function physicalBarcodeError(value: string): string {
  if (/^(hwasun:|hwi1-)/i.test(value)) return "책에 인쇄된 출판사 바코드 또는 실물 바코드를 읽어 주세요.";
  if (!value || value.length > 160 || /[\u0000-\u001f\u007f]/.test(value)) return "바코드를 한 줄로 160자 이내로 입력하세요.";
  return "";
}

export function isbnFromBookBarcode(barcode: string): string {
  if (!/^(978|979)[0-9]{10}$/.test(barcode)) return "";
  const checksum = Array.from(barcode, (digit, index) => Number(digit) * (index % 2 === 0 ? 1 : 3))
    .reduce((total, digit) => total + digit, 0);
  return checksum % 10 === 0 ? barcode : "";
}

export function encodeLibraryQR(projectId: string, bookId: string): string {
  if (!opsUUID(projectId) || !opsUUID(bookId)) throw new Error("도서 QR의 기관과 도서 번호를 확인하세요.");
  return `${prefix}:${projectId.toLowerCase()}:${bookId.toLowerCase()}`;
}

export function parseLibraryQR(raw: string, projectId: string): string {
  const parts = raw.trim().toLowerCase().split(":");
  if (parts.length !== 6 || parts.slice(0, 4).join(":") !== prefix || !opsUUID(parts[4]) || !opsUUID(parts[5])) {
    throw new Error("책에 부착한 도서 QR을 스캔하세요.");
  }
  if (parts[4] !== projectId.toLowerCase()) throw new Error("현재 프로젝트에서 발급한 도서 QR을 스캔하세요.");
  return parts[5];
}

type LabelBook = {
  id: string; title: string; serial: number; bookNumber?: string; verified: boolean; author?: string; publisher?: string;
  classificationCode?: number | null; kdcClassification?: string | null; recommendationLevel?: 0 | 1 | 2;
};
export async function downloadLibraryLabels(projectId: string, books: readonly LabelBook[], signal?: AbortSignal): Promise<void> {
  if (books.some(book => !book.verified)) throw new Error("실물을 확인한 책을 선택하세요.");
  return printBookLabels(projectId, books, signal);
}

export function downloadLibraryInspectionLabel(projectId: string, book: LabelBook, signal?: AbortSignal): Promise<void> {
  return printBookLabels(projectId, [book], signal);
}

async function printBookLabels(projectId: string, books: readonly LabelBook[], signal?: AbortSignal): Promise<void> {
  const { downloadLibraryLabelSheets } = await import("./inventory-label-pdf");
  await downloadLibraryLabelSheets(books.map(book => {
    const { id, serial, bookNumber, title, author, publisher, classificationCode, kdcClassification, recommendationLevel } = book;
    return { serial, bookNumber, title, author, publisher, classificationCode, kdcClassification, recommendationLevel, payload: encodeLibraryQR(projectId, id) };
  }), { signal });
}

export type LibraryScannerHandle = { restartForRescan(discardedCode: string): void };

const cameraFeedbackKey = "hwasun.library.camera-feedback.v1";
// The last successful scan may close its scanner or complete a shelf walk.
// Share the cue for the page so that closing the scanner cannot cut it off.
const cameraCue = new BrowserAudioCue();
let cameraSoundFallback = true;

function readCameraSound(): boolean {
  try {
    const saved = window.localStorage.getItem(cameraFeedbackKey);
    return saved === null ? cameraSoundFallback : saved !== "off";
  } catch { return cameraSoundFallback; }
}

type ScannerProps = {
  label?: string;
  hideLabel?: boolean;
  cameraLabel?: string;
  disabled?: boolean;
  continuous?: boolean;
  paused?: boolean;
  targetKey?: string;
  controllerRef?: Ref<LibraryScannerHandle>;
  onRepeatedCameraCode?: (value: string) => void;
  onUnconfirmedChange?: (unconfirmed: boolean) => void;
  // A camera success cue requires explicit acceptance from the consumer.
  onScan: (value: string) => void | boolean | Promise<void | boolean>;
};

export function LibraryScanner({
  label = "바코드", hideLabel = false, cameraLabel = "카메라로 스캔", disabled = false, continuous = false, paused = false, targetKey,
  controllerRef, onRepeatedCameraCode, onUnconfirmedChange, onScan,
}: ScannerProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const photoTarget = useRef(targetKey);
  const video = useRef<HTMLVideoElement>(null);
  const camera = useRef<InventoryQrCamera | null>(null);
  const mounted = useRef(false);
  const pending = useRef(false);
  const latest = useRef({ onScan, onRepeatedCameraCode, disabled, paused, targetKey });
  useLayoutEffect(() => { latest.current = { onScan, onRepeatedCameraCode, disabled, paused, targetKey }; });
  const [soundEnabled, setSoundEnabled] = useState(readCameraSound);
  const sound = useRef(soundEnabled);
  const [raw, setRaw] = useState("");
  const [activity, setActivity] = useState<"scan" | "photo" | null>(null);
  const [fromPhoto, setFromPhoto] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<InventoryQrCameraStatus>({ phase: "idle", message: "" });
  const running = status.phase === "starting" || status.phase === "scanning";
  const blocked = disabled || paused || activity !== null;
  const hasInput = !!raw.trim();
  const unconfirmed = running || activity !== null || hasInput;

  useLayoutEffect(() => { setRaw(""); setFromPhoto(false); setError(""); }, [targetKey]);
  useLayoutEffect(() => { onUnconfirmedChange?.(unconfirmed); }, [onUnconfirmedChange, unconfirmed]);
  useEffect(() => {
    if (continuous && !blocked && window.matchMedia("(pointer: fine)").matches) inputRef.current?.focus({ preventScroll: true });
  }, [continuous, blocked, targetKey]);

  useEffect(() => {
    const field = inputRef.current;
    if (!continuous || !field) return;
    const doc = field.ownerDocument;
    const dialog = field.closest("dialog");
    let interrupted = false;
    // A keyboard scanner sends a series of keystrokes ending in Enter. Its first
    // characters may reach the body while the focused field is disabled for a save.
    function guardBurst(event: KeyboardEvent) {
      if (event.target !== field && event.target !== doc.body && event.target !== dialog) return;
      if (event.key === "Tab" || event.key === "Escape") { interrupted = false; return; }
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key.length !== 1 && event.key !== "Enter") return;
      const { disabled, paused } = latest.current;
      if ((pending.current || paused || disabled) && event.key !== "Enter") interrupted = true;
      if (!interrupted) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Enter") {
        interrupted = false;
        setRaw("");
        setFromPhoto(false);
        setError("처리 중에 읽은 바코드입니다. 현재 책을 다시 스캔하세요.");
      }
    }
    doc.addEventListener("keydown", guardBurst, true);
    return () => doc.removeEventListener("keydown", guardBurst, true);
  }, [continuous]);

  useEffect(() => {
    mounted.current = true;
    const scanner = new InventoryQrCamera();
    camera.current = scanner;
    return () => { mounted.current = false; scanner.dispose(); camera.current = null; };
  }, []);
  useEffect(() => { if (disabled) camera.current?.stop(); }, [disabled]);

  function setCameraSound(enabled: boolean) {
    cameraSoundFallback = enabled;
    sound.current = enabled;
    setSoundEnabled(enabled);
    try { window.localStorage.setItem(cameraFeedbackKey, enabled ? "on" : "off"); }
    catch { /* A setting is still available for this scanner session. */ }
    if (enabled) cameraCue.arm();
  }

  async function accept(input: string, source: "camera" | "input" = "input") {
    const value = input.trim();
    if (!value || pending.current || latest.current.disabled || latest.current.paused || !mounted.current) return;
    pending.current = true;
    if (!continuous) {
      camera.current?.stop();
      setStatus({ phase: "idle", message: "" });
    }
    setActivity("scan"); setError("");
    try {
      const accepted = await latest.current.onScan(value);
      if (source === "camera" && accepted === true && sound.current) cameraCue.play("scan-complete");
      if (mounted.current) { setRaw(""); setFromPhoto(false); }
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : "코드를 확인하고 다시 스캔하세요.");
    } finally {
      pending.current = false;
      if (mounted.current) setActivity(null);
    }
  }

  async function inspectPhoto(file: File) {
    const target = photoTarget.current;
    if (!mounted.current || blocked || running || pending.current || target !== latest.current.targetKey) return;
    pending.current = true;
    setActivity("photo");
    setRaw("");
    setFromPhoto(false);
    setError("");
    setStatus({ phase: "idle", message: "" });
    try {
      const code = await readLibraryBarcodePhoto(file);
      if (mounted.current && target === latest.current.targetKey && !latest.current.disabled && !latest.current.paused) {
        setRaw(code);
        setFromPhoto(true);
      }
    } catch {
      if (mounted.current && target === latest.current.targetKey && !latest.current.disabled && !latest.current.paused) {
        setError("사진에서 코드를 읽지 못했습니다. QR·바코드 전체가 보이도록 초점을 맞춰 다시 찍어 주세요.");
      }
    } finally {
      pending.current = false;
      if (mounted.current) setActivity(null);
    }
  }

  async function start(discardedCode?: string) {
    if (!camera.current || !video.current || latest.current.disabled || (latest.current.paused && discardedCode === undefined) || pending.current) return;
    setError("");
    const preferred = readCameraSound();
    sound.current = preferred;
    setSoundEnabled(preferred);
    if (preferred) cameraCue.arm();
    try {
      await camera.current.start(video.current, value => accept(value, "camera"), next => { if (mounted.current) setStatus(next); }, {
        continuous, productCodes: true, highDetail: true, discardedCode,
        onRepeatedCode: continuous && latest.current.onRepeatedCameraCode
          ? value => latest.current.onRepeatedCameraCode?.(value) : undefined,
        frameTarget: continuous ? () => {
          const current = latest.current;
          return current.disabled || current.paused || pending.current ? null : current.targetKey ?? "";
        } : undefined,
      });
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : "카메라를 다시 연결하거나 사진·직접 입력을 이용하세요.");
    }
  }

  useImperativeHandle(controllerRef, () => ({
    restartForRescan(discardedCode) {
      setRaw(""); setFromPhoto(false); setError("");
      const phase = camera.current?.status.phase;
      if (phase === "starting" || phase === "scanning") void start(discardedCode);
      else setStatus({ phase: "idle", message: "" });
    },
  }));

  const hint = activity === "photo" ? "사진 판독 중…" :
    running ? status.message :
    activity === "scan" && onUnconfirmedChange ? "입력한 코드를 확인 중입니다." :
    fromPhoto && hasInput ? "사진에서 읽은 코드를 확인한 뒤 확인 버튼을 눌러 주세요." :
    onUnconfirmedChange && hasInput ? "저장하기 전에 입력한 코드를 확인하거나 지워 주세요." : "";

  return <div className="lib-field-scanner">
    <div className="lib-field-scanner-tools"><label className={hideLabel ? "visually-hidden" : undefined} htmlFor={inputId}>{label}</label>
      <button type="button" disabled={disabled || (!running && blocked)} onClick={() => running ? camera.current?.stop() : void start()}>
        {running ? "카메라 끄기" : cameraLabel}</button>
      {!running && <button type="button" disabled={blocked} onClick={() => {
        photoTarget.current = latest.current.targetKey;
        photoInput.current?.click();
      }}>사진으로 스캔</button>}
    </div>
    <input hidden ref={photoInput} type="file" accept="image/*" capture="environment" onChange={event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = "";
      if (file) void inspectPhoto(file);
    }} />
    {running && <button type="button" className="lib-field-scan-sound" role="switch" aria-label="스캔 완료음"
      aria-checked={soundEnabled} onClick={() => setCameraSound(!sound.current)}>
      스캔 완료음 <strong aria-hidden="true">{soundEnabled ? "켜짐" : "꺼짐"}</strong>
    </button>}
    <div className="lib-field-video" hidden={!running}>
      <video ref={video} muted playsInline aria-label={`${label} 스캔 화면`} /><span aria-hidden="true" />
    </div>
    <div className="lib-field-input-row"><input ref={inputRef} id={inputId} autoComplete="off" spellCheck={false} maxLength={512}
      disabled={blocked} value={raw} placeholder="스캐너 또는 직접 입력" onChange={e => { setRaw(e.target.value); setFromPhoto(false); setError(""); }}
      onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); void accept(raw); } }} />
      <button type="button" disabled={blocked || !hasInput} onClick={() => void accept(raw)}>{label} 확인</button>
      {onUnconfirmedChange && hasInput && <button type="button" disabled={blocked} onClick={() => {
        setRaw(""); setFromPhoto(false); setError("");
        inputRef.current?.focus();
      }}>입력 지우기</button>}
    </div>
    {(error || status.phase === "error") && <p className="lib-field-error" role="alert">
      {error || status.message}{status.phase === "error" && " 사진으로 스캔할 수도 있습니다."}
    </p>}
    <p className="lib-field-hint" role={running ? "status" : undefined} aria-live="polite">{hint}</p>
  </div>;
}
