import { useEffect, useRef, useState, type FormEvent } from "react";
import { InventoryQrCamera, type InventoryQrCameraStatus } from "./inventory-qr-camera";

type Props = {
  organizing?: boolean;
  busy: boolean;
  paused: boolean;
  location: string;
  onRead: (code: string, review: boolean) => Promise<boolean>;
};
export function InventoryAuditScanner({ busy, paused, location, onRead, organizing = false }: Props) {
  const [mode, setMode] = useState<"camera" | "reader" | null>(null);
  const [review, setReview] = useState(false);
  const [retry, setRetry] = useState(0);
  const pausedCode = useRef("");
  const lastReadCode = useRef("");
  const [status, setStatus] = useState<InventoryQrCameraStatus | null>(null);
  const [raw, setRaw] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const reading = useRef(false);
  const latest = useRef({ busy, paused, review, onRead });
  latest.current = { busy, paused, review, onRead };

  async function read(code: string) {
    const action = latest.current;
    if (!code.trim() || reading.current || action.busy || action.paused) return true;
    reading.current = true;
    try { return await action.onRead(code, action.review); }
    finally { reading.current = false; }
  }

  useEffect(() => {
    if (mode === "reader" && !paused && !busy) input.current?.focus({ preventScroll: true });
  }, [mode, busy, paused]);

  useEffect(() => {
    if (mode !== "camera" || paused || !video.current) return;
    const camera = new InventoryQrCamera();
    let active = true;

    const close = () => { if (document.hidden) setMode(null); };
    document.addEventListener("visibilitychange", close);
    void camera.startContinuous(video.current, async code => {
      if (!active || document.hidden || latest.current.busy || latest.current.paused) return;
      if (pausedCode.current === code) return;
      pausedCode.current = ""; lastReadCode.current = code;
      const proceed = await read(code);
      if (!proceed && active) setMode(null);
    }, next => { if (active) setStatus(next); }).catch(() => { /* The camera reports its failure through onStatus. */ });
    return () => { active = false; document.removeEventListener("visibilitychange", close); camera.dispose(); };
  }, [mode, paused, retry]);

  useEffect(() => {
    if (paused) pausedCode.current = lastReadCode.current;
    if (!mode) { pausedCode.current = ""; lastReadCode.current = ""; }
  }, [paused, mode]);

  function readerSubmit(event: FormEvent) {
    event.preventDefault();
    if (!raw.trim() || busy || paused) return;
    setRaw("");
    void read(raw);
  }

  return <section className="si-audit-scan" aria-label={organizing ? "용도·위치 지정용 스캔" : "현장 검수"}>
    {!organizing && <div className="si-audit-scan-context">
      <strong>현장 검수</strong><span>검수 위치 · {location}</span>
    </div>}
    <div className="si-audit-scan-actions">
      <button type="button" className="si-primary" aria-pressed={mode === "camera"}
        disabled={busy || paused} onClick={() => { setStatus(null); setMode(mode === "camera" ? null : "camera"); }}>
        {mode === "camera" ? "카메라 종료" : "카메라 연속 스캔"}</button>
      <button type="button" disabled={busy || paused} aria-expanded={mode === "reader"}
        onClick={() => setMode(mode === "reader" ? null : "reader")}>바코드 리더기</button>
      {!organizing && <label className="si-check"><input type="checkbox" checked={review} disabled={busy || paused}
        onChange={event => setReview(event.target.checked)} />스캔 후 위치·수량 확인</label>}
    </div>
    {!organizing && <p className="si-audit-scan-mode">{review
      ? "현재 방식 · 라벨을 읽은 뒤 위치와 수량을 확인하고 저장합니다."
      : "현재 방식 · 라벨을 읽어 실물 확인을 기록합니다. 장부 수량이 0이거나 선택한 위치와 다르면 확인 화면이 열립니다."}</p>}
    {paused && <p className="si-audit-scan-mode">지금 입력을 저장하거나 취소하면 다음 라벨을 스캔할 수 있습니다.</p>}
    {mode && <div className="si-audit-read-area">
      {mode === "camera" && !paused && <>
        <video ref={video} playsInline muted autoPlay aria-label="현장 검수 카메라" hidden={status?.phase === "error"} />
        <p role="status">{status?.phase === "error" ? "카메라 연결과 사용 권한을 확인하세요. 바코드 리더기도 사용할 수 있습니다." :
          "QR 또는 바코드 전체가 카메라 화면에 들어오도록 맞춰 주세요."}</p>
        {status?.phase === "error" && <button type="button" onClick={() => setRetry(n => n + 1)}>카메라 다시 열기</button>}
      </>}
      {mode === "reader" && !paused && <form onSubmit={readerSubmit}>
        <label className="si-field"><span>리더기로 물품 라벨 스캔</span>
          <input ref={input} autoComplete="off" maxLength={512} value={raw} disabled={busy}
            onChange={e => setRaw(e.target.value)} /></label>
        <button type="submit" disabled={busy || !raw.trim()}>코드 확인</button>
      </form>}
    </div>}
  </section>;
}
