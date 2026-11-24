import { useEffect, useId, useRef, useState } from "react";
import { InventoryQrCamera, type InventoryQrCameraStatus } from "./inventory-qr-camera";
import { opsUUID } from "./operations-model";
import "./library-field.css";

const prefix = "hwasun:library:v1:book";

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

type LabelBook = { id: string; title: string; serial: number; verified: boolean };
export async function downloadLibraryLabels(projectId: string, books: readonly LabelBook[], signal?: AbortSignal): Promise<void> {
  if (books.some(book => !book.verified)) throw new Error("실물을 확인한 책을 선택하세요.");
  const { downloadLibraryLabelSheets } = await import("./inventory-label-pdf");
  await downloadLibraryLabelSheets(books.map(book => ({ serial: book.serial, title: book.title, payload: encodeLibraryQR(projectId, book.id) })), { signal });
}

type ScannerProps = {
  label?: string;
  disabled?: boolean;
  onScan: (value: string) => void | Promise<void>;
};

export function LibraryScanner({ label = "바코드", disabled = false, onScan }: ScannerProps) {
  const inputId = useId();
  const video = useRef<HTMLVideoElement>(null);
  const camera = useRef<InventoryQrCamera | null>(null);
  const mounted = useRef(false);
  const pending = useRef(false);
  const latest = useRef({ onScan, disabled });
  latest.current = { onScan, disabled };
  const [raw, setRaw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<InventoryQrCameraStatus>({ phase: "idle", message: "" });
  const running = status.phase === "starting" || status.phase === "scanning";

  useEffect(() => {
    mounted.current = true;
    const scanner = new InventoryQrCamera();
    camera.current = scanner;
    return () => { mounted.current = false; scanner.dispose(); camera.current = null; };
  }, []);
  useEffect(() => { if (disabled) camera.current?.stop(); }, [disabled]);

  async function accept(input: string) {
    const value = input.trim();
    if (!value || pending.current || latest.current.disabled || !mounted.current) return;
    pending.current = true;
    camera.current?.stop();
    setBusy(true); setError(""); setStatus({ phase: "idle", message: "" });
    try {
      await latest.current.onScan(value);
      if (mounted.current) setRaw("");
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : "코드를 확인하고 다시 스캔하세요.");
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function start() {
    if (!camera.current || !video.current || latest.current.disabled || pending.current) return;
    setError("");
    try {
      await camera.current.start(video.current, accept, next => { if (mounted.current) setStatus(next); }, { productCodes: true });
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : "카메라를 다시 연결하거나 스캐너로 입력하세요.");
    }
  }
  return <div className="lib-field-scanner">
    <div className="lib-field-scanner-tools"><label htmlFor={inputId}>{label}</label>
      <button type="button" disabled={disabled || busy} onClick={() => running ? camera.current?.stop() : void start()}>
        {running ? "카메라 끄기" : "카메라로 스캔"}</button></div>
    <div className="lib-field-video" hidden={!running}>
      <video ref={video} muted playsInline aria-label={`${label} 스캔 화면`} /><span aria-hidden="true" />
    </div>
    <div className="lib-field-input-row"><input id={inputId} autoComplete="off" spellCheck={false} maxLength={512}
      disabled={disabled || busy} value={raw} placeholder="스캐너 또는 직접 입력" onChange={e => { setRaw(e.target.value); setError(""); }}
      onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); void accept(raw); } }} />
      <button type="button" disabled={disabled || busy || !raw.trim()} onClick={() => void accept(raw)}>{label} 확인</button></div>
    {(error || status.phase === "error") && <p className="lib-field-error" role="alert">{error || status.message}</p>}
    {running && <p className="lib-field-hint" role="status">{status.message}</p>}
  </div>;
}
