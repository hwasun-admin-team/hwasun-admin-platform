import { useEffect, useRef, useState } from "react";
import { InventoryDialog } from "./inventory-dialog";
import { parseInventoryCode, parseInventoryScan } from "./inventory-field-model";
import type { InventoryCodeResolve } from "./inventory-field-types";
import { InventoryQrCamera, type InventoryQrCameraStatus } from "./inventory-qr-camera";
import { stockQuantity } from "./operations-model";
import type { OpsRecord } from "./operations-types";
import type { InventorySnapshot } from "./smart-inventory-types";
import "./inventory-stock-lookup.css";

export type StockCodeLookup = (code: string) => Promise<InventoryCodeResolve | null>;
type LookupResult =
  | { state: "registered"; code: string; item: OpsRecord<"item">; category: string; stock: number }
  | { state: "unregistered" | "inactive" | "error"; code?: string; message: string };

export async function lookupStockRegistration(
  snapshot: InventorySnapshot, input: string, lookupCode?: StockCodeLookup,
): Promise<LookupResult> {
  const unavailable: LookupResult = { state: "error", message: "현재 원장의 코드와 사용 상태를 다시 확인해 주세요." };
  if (!snapshot.permissions.read || snapshot.operations.projectId !== snapshot.projectId) return unavailable;
  let code, scan;
  try {
    code = parseInventoryCode(input);
    scan = parseInventoryScan(code, snapshot.projectId, "item");
  } catch (error) {
    return { state: "error", message: error instanceof Error ? error.message : "물품 QR이나 바코드를 확인해 주세요." };
  }
  const label = "code" in scan ? snapshot.labels?.find(entry => entry.value === code) : undefined;
  if (label && !label.active) return { state: "inactive", code, message: "사용 중지된 라벨" };
  const itemId = "code" in scan ? label?.itemId : scan.value;
  const item = itemId && snapshot.operations.items.find(row => row.id === itemId);
  if (item && !item.data.active) return { state: "inactive", code, message: "사용 중지된 물품" };

  if (!lookupCode) {
    // An older reader can still show positive matches from its authorized ledger.
    if (!item) return unavailable;
    const category = snapshot.itemMetadata.find(entry => entry.itemId === item.id)?.category ?? "";
    return { state: "registered", code, item, category, stock: stockQuantity(snapshot.operations, item.id) };
  }
  let resolved;
  try { resolved = await lookupCode(code); }
  catch { return unavailable; }
  if (!resolved || resolved.actorId !== snapshot.actorId || resolved.projectId !== snapshot.projectId || resolved.code !== code) return unavailable;
  if (resolved.kind === "unregistered") {
    if (itemId || /^(?:hwasun:|HWI1-)/i.test(code)) return unavailable;
    return { state: "unregistered", code, message: "미등록 코드" };
  }
  if (!resolved.item.data.active || (itemId && resolved.item.id !== itemId)) return unavailable;
  return { state: "registered", code, item: resolved.item, category: resolved.category, stock: resolved.stock };
}

function RegistrationResult({ result, snapshot }: { result: LookupResult; snapshot: InventorySnapshot }) {
  if (result.state !== "registered") return <>
    {result.state === "error" && <strong>코드를 확인할 수 없습니다</strong>}
    <p>{result.message}</p>
    {result.code && <code>{result.code}</code>}
  </>;
  const { item, stock, code, category } = result;
  const number = snapshot.itemNumbers?.find(entry => entry.itemId === item.id);
  return <>
    <strong>등록된 물품</strong>
    <h3>{item.data.name}</h3>
    <dl>
      <div><dt>현재 수량</dt><dd>{stock.toLocaleString("ko-KR")} {item.data.unit}</dd></div>
      <div><dt>보관 위치</dt><dd>{item.data.location || "기타 위치"}</dd></div>
      <div><dt>규격</dt><dd>{item.data.spec || "미기재"}</dd></div>
      <div><dt>고유번호</dt><dd>{number?.productCode || "미확인"}</dd></div>
      <div><dt>분류</dt><dd>{category || "미분류"}</dd></div>
      <div><dt>조회 코드</dt><dd><code>{code}</code></dd></div>
    </dl>
  </>;
}

export function StockLookupDialog({ snapshot, currentSnapshot, lookupCode, onClose, onHistory }: {
  snapshot: InventorySnapshot;
  currentSnapshot: () => InventorySnapshot | null | undefined;
  lookupCode?: StockCodeLookup;
  onClose: () => void;
  onHistory?: (itemId: string) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraStatus, setCameraStatus] = useState<InventoryQrCameraStatus | null>(null);
  const [raw, setRaw] = useState("");
  const [result, setResult] = useState<LookupResult | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);

  function hasAccess() {
    const current = currentSnapshot();
    return !document.hidden && current?.permissions.read && current.projectId === snapshot.projectId &&
      current.actorId === snapshot.actorId && current.revision === snapshot.revision;
  }

  async function read(value: string) {
    if (!hasAccess()) return;
    const id = ++request.current;
    setBusy(true);
    setResult(null);
    setRaw("");
    const next = await lookupStockRegistration(snapshot, value, lookupCode);
    setBusy(false);
    if (id === request.current && hasAccess()) setResult(next);
  }

  useEffect(() => {
    if (!window.matchMedia("(pointer: coarse)").matches) input.current?.focus();
    const hide = () => { if (document.hidden) onClose(); };
    document.addEventListener("visibilitychange", hide);
    return () => { request.current++; document.removeEventListener("visibilitychange", hide); };
  }, []);

  useEffect(() => {
    if (!cameraOn || !video.current) return;
    const camera = new InventoryQrCamera();
    let active = true;
    void camera.start(video.current, async value => {
      if (active && !document.hidden) await read(value);
    }, status => {
      if (!active) return;
      setCameraStatus(status);
      if (status.phase === "idle" || status.phase === "error") setCameraOn(false);
    }, { continuous: true, productCodes: true }).catch(() => {
      // The camera delivers permission and device errors through its status callback.
    });
    return () => { active = false; camera.dispose(); };
  }, [cameraOn]);

  return <InventoryDialog title="QR·바코드 등록 확인" onClose={onClose}>
    <div className="si-stock-lookup">
      <button type="button" id="si-stock-lookup-camera" aria-pressed={cameraOn} disabled={!cameraOn && busy}
        onClick={() => {
          request.current++;
          setCameraStatus(null);
          if (!cameraOn) { setRaw(""); setResult(null); }
          setCameraOn(!cameraOn);
        }}>
        {cameraOn ? "카메라 끄기" : "카메라 켜기"}
      </button>
      {cameraOn && <video id="si-stock-lookup-video" ref={video} muted playsInline aria-label="물품 코드 카메라" />}
      {cameraStatus && <p role="status">{cameraStatus.message}</p>}
      {!cameraOn && <form onSubmit={event => {
        event.preventDefault();
        if (busy || !raw.trim()) return;
        input.current?.focus();
        void read(raw);
      }}>
        <label htmlFor="si-stock-lookup-code">물품 QR·바코드</label>
        <input id="si-stock-lookup-code" ref={input} value={raw} autoComplete="off"
          autoCorrect="off" autoCapitalize="none" spellCheck={false} enterKeyHint="search"
          readOnly={busy} placeholder="스캐너로 읽거나 직접 입력"
          onChange={event => { setRaw(event.target.value); setResult(null); }} />
        <button type="submit" id="si-stock-lookup-submit" className="si-primary" disabled={busy || !raw.trim()}>조회</button>
      </form>}
      <div id="si-stock-lookup-result" role="status" aria-atomic="true" data-lookup-state={result?.state}>
        {busy && "등록 정보를 확인하고 있습니다."}
        {result && <RegistrationResult result={result} snapshot={snapshot} />}
      </div>
      {result && <div className="si-actions si-stock-lookup-actions">
        {result.state === "registered" && onHistory && snapshot.operations.items.some(row => row.id === result.item.id) &&
          <button type="button" className="si-primary" onClick={() => {
            if (hasAccess()) onHistory(result.item.id);
          }}>이 물품 입출고 이력</button>}
        <button type="button" id="si-stock-lookup-clear"
          onClick={() => { setResult(null); input.current?.focus(); }}>다시 조회</button>
      </div>}
    </div>
  </InventoryDialog>;
}
