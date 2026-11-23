import type { ReactNode } from "react";
import { ReceiptExpiryDate } from "./inventory-intake-flow";
import type { OpsItem } from "./operations-types";
import type { SmartInventoryWorkspace } from "./smart-inventory-workspace";
import type { InventoryLabelKind } from "./inventory-field-types";

export type QuickInventoryLine = {
  key: string; newId: string; itemId: string; expectedRevision: number;
  code: string; labelKind: InventoryLabelKind;
  name: string; spec: string; unit: string; category: string; kind: OpsItem["kind"];
  location: string; quantity: string; unitPrice: string; expiresOn: string;
};
export type InventoryFieldUI = {
  panel: "inspect" | "label" | null;
  raw: string; camera: string; cameraActive: boolean;
  capture: "inspect" | "label" | "quick" | null; continuous: boolean;
  checked: { itemId: string; name: string; checkedAt: string }[];
  seenCodes: Set<string>;
  label: { itemId: string; id: string; expectedRevision: number; kind: InventoryLabelKind; value: string; generate: boolean };
  quick: {
    open: boolean; id: string; date: string; notes: string; raw: string;
    lines: QuickInventoryLine[]; eachCategory: boolean | null; waitingKey: string | null;
    cameraFlow: boolean; confirmed: boolean;
  };
};
export const emptyInventoryLabel = (itemId = ""): InventoryFieldUI["label"] => ({ itemId, id: crypto.randomUUID(), expectedRevision: 0, kind: "qr", value: "", generate: true });
export const initialInventoryFieldUI = (): InventoryFieldUI => ({
  panel: null, raw: "", camera: "", cameraActive: false, capture: null, continuous: false,
  checked: [], seenCodes: new Set(), label: emptyInventoryLabel(),
  quick: { open: false, id: crypto.randomUUID(), date: "", notes: "", raw: "", lines: [], eachCategory: null, waitingKey: null, cameraFlow: false, confirmed: false },
});
export const inspectionDate = (value?: string) => {
  if (!value || !Number.isFinite(Date.parse(value))) return "미검수";
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
};
const Field = ({ label, children }: { label: string; children: ReactNode }) => <label className="si-field"><span>{label}</span>{children}</label>;

export function ProductLabelOption({ w, id }: { w: SmartInventoryWorkspace; id: string }) {
  return <label className="si-product-print-option">
    <input id={id} type="checkbox" disabled={w.locked()} checked={w.ui.includeProductLabels}
      onChange={event => { w.ui.includeProductLabels = event.target.checked; w.notify(); }} />
    제품 부착용도 인쇄
  </label>;
}

function FieldCamera({ w, mode }: { w: SmartInventoryWorkspace; mode: "inspect" | "label" | "quick" }) {
  const f = w.ui.field, locked = w.locked() || !w.canWrite();
  return <div className="si-field-scanner">
    <div className="si-field-video"><video id="si-field-camera" muted playsInline aria-label="상품 QR·바코드 카메라" /><span aria-hidden="true" /></div>
    <div className="si-actions"><button type="button" id="si-field-camera-start" className="si-primary" disabled={locked || f.cameraActive || mode === "quick" && !!f.quick.waitingKey} onClick={() => void w.startFieldCamera(mode)}>카메라로 QR·바코드 스캔</button>{f.cameraActive && <button id="si-field-camera-stop" type="button" onClick={() => w.stopCamera()}>카메라 닫기</button>}</div>
    <p className="si-help" role="status">{f.camera || "카메라는 직접 시작하며 화면을 떠나거나 숨기면 종료됩니다. 키보드형 스캐너도 아래 입력칸에서 사용할 수 있습니다."}</p>
  </div>;
}
function CodeInput({ w, mode }: { w: SmartInventoryWorkspace; mode: "inspect" | "label" }) {
  const f = w.ui.field;
  return <div className="si-code-entry"><Field label="상품 QR·바코드 내용"><input id="si-field-code-input" autoComplete="off" maxLength={512} value={f.raw} onChange={event => { f.raw = event.target.value; w.notify(); }} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void w.acceptFieldCode(f.raw, mode); } }} /></Field><button id="si-field-code-confirm" type="button" disabled={w.locked() || !w.canWrite() || !f.raw.trim()} onClick={() => void w.acceptFieldCode(f.raw, mode)}>스캔 내용 확인</button></div>;
}

export function InventoryFieldPanel({ workspace: w }: { workspace: SmartInventoryWorkspace }) {
  const f = w.ui.field, s = w.snapshot(), locked = w.locked() || !w.canWrite();
  if (!f.panel || !s) return null;
  if (f.panel === "inspect") return <section className="si-editor si-field-panel" aria-label="실물 확인 기록">
    <p>실물의 QR·바코드를 읽으면 마지막 확인일이 기록됩니다.</p>
    <button type="button" disabled={locked} onClick={() => {
      w.closeFieldPanel();
      w.tab("quarterly");
      requestAnimationFrame(() => document.getElementById("si-tab-quarterly")?.focus());
    }}>연간·수시 재고 검수 열기</button>
    <FieldCamera w={w} mode="inspect" /><CodeInput w={w} mode="inspect" />
    <div className="si-check-summary"><strong>이번에 확인한 품목 {f.checked.length}종</strong><span>스캔 횟수는 물리적인 물품 개수가 아닙니다.</span></div>
    {!!f.checked.length && <ul className="si-inspection-list">{f.checked.map(row => <li key={row.itemId}><strong>{row.name}</strong><span>검수일 {inspectionDate(row.checkedAt)}</span></li>)}</ul>}
    <p className="si-help">등록되지 않은 코드는 검수 완료로 처리하지 않습니다. 신규 물품은 입고 검수의 간단추가에서 확인하세요.</p>
  </section>;
  const d = f.label, labels = (s.labels ?? []).filter(row => row.itemId === d.itemId);
  const selected = labels.find(row => row.id === d.id);
  return <section className="si-editor si-field-panel" aria-label="상품 라벨 추가·수정">
    <p>물품을 선택하고 QR·바코드를 연결하세요. 기존 코드를 교체하면 이전 코드는 사용 중지됩니다.</p>
    <fieldset disabled={locked}><div className="si-form-grid">
      <Field label="라벨을 연결할 상품"><select id="si-label-item" value={d.itemId} onChange={event => w.selectLabelItem(event.target.value)}><option value="">상품 선택</option>{s.operations.items.filter(item => item.data.active).map(item => <option key={item.id} value={item.id}>{item.data.name} · {item.data.spec || "규격 미기재"}</option>)}</select></Field>
      <Field label="수정할 라벨"><select id="si-label-existing" value={selected ? d.id : ""} onChange={event => w.selectSavedLabel(event.target.value)}><option value="">＋ 새 라벨 추가</option>{labels.map(row => <option key={row.id} value={row.id}>{row.kind === "qr" ? "QR" : "바코드"} · {row.active ? "사용 중" : "사용 중지"} · {row.value}</option>)}</select></Field>
    </div>
    <div className="si-label-kind" role="group" aria-label="라벨 종류"><button type="button" id="si-label-kind-qr" disabled={!d.itemId} aria-pressed={d.kind === "qr"} onClick={() => { if (d.generate && !d.expectedRevision) void w.saveFieldLabel("qr"); else { w.stopCamera(false); d.kind = "qr"; w.notify(); } }}>{d.generate && !d.expectedRevision ? "QR 라벨 추가" : "QR"}</button><button type="button" id="si-label-kind-barcode" disabled={!d.itemId} aria-pressed={d.kind === "barcode"} onClick={() => { if (d.generate && !d.expectedRevision) void w.saveFieldLabel("barcode"); else { w.stopCamera(false); d.kind = "barcode"; w.notify(); } }}>{d.generate && !d.expectedRevision ? "바코드 라벨 추가" : "바코드"}</button></div>
    <label className="si-check"><input type="checkbox" id="si-label-generate" checked={d.generate} onChange={event => { d.generate = event.target.checked; w.notify(); }} />새 코드 자동 발급</label>
    <p className="si-help">자동 발급 코드는 기관 내부 식별용입니다. 상품에 이미 있는 QR·바코드를 연결하려면 자동 발급을 끄고 스캔하거나 내용을 입력하세요.</p>
    {!d.generate && <><Field label="라벨 코드"><textarea id="si-label-value" rows={2} value={d.value} maxLength={d.kind === "barcode" ? 80 : 512} onChange={event => { d.value = event.target.value; w.notify(); }} /></Field><FieldCamera w={w} mode="label" /><CodeInput w={w} mode="label" /></>}
    {selected && <div className="si-label-saved"><span className={"si-badge " + (!selected.active ? "si-muted" : "")}>{selected.active ? "사용 중" : "사용 중지"}</span><code>{selected.value}</code><small>버전 {selected.revision} · 기존 기본 물품 QR은 계속 사용할 수 있습니다.</small></div>}
    <div className="si-actions"><button id="si-label-save" className="si-primary" type="button" disabled={!d.itemId || !d.generate && !d.value.trim() || !!selected && !selected.active} onClick={() => void w.saveFieldLabel()}>{selected ? "라벨 변경 저장 · A4 받기" : "라벨 추가 · A4 받기"}</button>{selected?.active && <><button id="si-label-print" type="button" onClick={() => void w.printFieldLabel(selected.id)}>현재 라벨 A4 받기</button><button id="si-label-revoke" type="button" onClick={() => void w.revokeFieldLabel()}>라벨 사용 중지</button></>}</div>
    </fieldset>
  </section>;
}

export function QuickInventoryPanel({ workspace: w }: { workspace: SmartInventoryWorkspace }) {
  const q = w.ui.field.quick, locked = w.locked() || !w.canWrite();
  const edit = (line: QuickInventoryLine, key: "name" | "spec" | "unit" | "category" | "location" | "quantity" | "unitPrice", label: string, type = "text") => <Field label={label}><input type={type} value={line[key]} readOnly={!!line.itemId && ["name", "spec", "unit", "location"].includes(key)} min={key === "quantity" ? 1 : key === "unitPrice" ? 0 : undefined} step={type === "number" ? 1 : undefined} maxLength={key === "category" ? 80 : 200} placeholder={key === "category" ? "관 > 항 > 목 또는 목 이름" : undefined} data-quick-category={key === "category" ? line.key : undefined} onChange={event => { line[key] = event.target.value; q.confirmed = false; w.notify(); }} /></Field>;
  return <section className="si-quick" aria-label="스캔 간단 입고">
    <div className="si-panel-heading"><div><p className="si-eyebrow">서류 없이 코드로 모으기</p><h2>신규상품 간단추가</h2><p>코드를 읽어 검수 목록에 모은 뒤 확정합니다. 같은 코드를 다시 읽어도 수량은 늘지 않습니다.</p></div><button type="button" disabled={locked} onClick={() => w.closeQuickReceive()}>증빙 입고로 돌아가기</button></div>
    <fieldset disabled={locked}>
    <div className="si-quick-toolbar"><label className="si-quick-switch"><input id="si-quick-category-toggle" type="checkbox" role="switch" checked={q.eachCategory === true} onChange={event => { w.stopCamera(false); q.eachCategory = event.target.checked; q.waitingKey = null; w.notify(); }} /><span>스캔마다 구분 입력</span><strong>{q.eachCategory ? "ON" : "OFF"}</strong></label><p>{q.eachCategory ? "한 품목을 읽고 구분을 확인하면 다음 스캔으로 진행합니다." : "기타로 모아 연속으로 스캔합니다. 구분은 나중에 한 번에 수정할 수 있습니다."}</p></div>
    <FieldCamera w={w} mode="quick" />
    <div className="si-code-entry"><Field label="상품 QR·바코드 내용"><input id="si-quick-code" autoComplete="off" value={q.raw} maxLength={512} disabled={!!q.waitingKey} onChange={event => { q.raw = event.target.value; w.notify(); }} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void w.acceptFieldCode(q.raw, "quick"); } }} /></Field><button id="si-quick-code-confirm" type="button" disabled={!q.raw.trim() || !!q.waitingKey || q.lines.length >= 100} onClick={() => void w.acceptFieldCode(q.raw, "quick")}>스캔 목록에 추가</button></div>
    {q.waitingKey && <div className="si-quick-prompt" role="status"><p>아래 강조된 품목의 구분을 확인하세요.</p><button id="si-quick-category-next" className="si-primary" type="button" onClick={() => w.completeQuickCategory()}>구분 확인·다음 스캔</button></div>}
    <div className="si-form-grid si-receive-meta"><Field label="간단추가 입고일"><input id="si-quick-date" type="date" value={q.date} onChange={event => { q.date = event.target.value; q.confirmed = false; w.notify(); }} /></Field><Field label="간단추가 메모"><input id="si-quick-notes" maxLength={1000} value={q.notes} onChange={event => { q.notes = event.target.value; q.confirmed = false; w.notify(); }} /></Field></div>
    <div className="si-row-heading"><h3>확정 대기 {q.lines.length}품목</h3><small>입고 수량은 실제 개수를 확인해 수정하세요.</small></div>
    <div className="si-receipt-lines">{q.lines.map((line, index) => <article className="si-receipt-line si-quick-line" key={line.key} data-quick-code={line.code} data-awaiting-category={line.key === q.waitingKey}><header><strong>{index + 1}행</strong><span className="si-badge">{line.itemId ? "등록 물품 연결" : "품명 미확인 · 검수 필요"}</span><button type="button" aria-label={String(index + 1) + "행 간단추가 삭제"} onClick={() => { q.lines = q.lines.filter(row => row.key !== line.key); if (q.waitingKey === line.key) q.waitingKey = null; q.confirmed = false; w.notify(); }}>행 삭제</button></header><div className="si-quick-code-value"><span>{line.labelKind === "qr" ? "QR" : "바코드"}</span><code>{line.code}</code></div><div className="si-line-grid">{edit(line, "category", "구분(분류)")}{edit(line, "name", "물품명")}{edit(line, "spec", "규격(미기재 가능)")}{edit(line, "quantity", "입고 수량", "number")}{edit(line, "unit", "단위")}{edit(line, "unitPrice", "단가(선택)", "number")}{edit(line, "location", "보관 위치")}<Field label="라벨 종류"><select value={line.labelKind} onChange={event => { line.labelKind = event.target.value as InventoryLabelKind; q.confirmed = false; w.notify(); }}><option value="barcode">바코드</option><option value="qr">QR</option></select></Field></div>
      {w.snapshot()?.stockExpiries && <ReceiptExpiryDate value={line.expiresOn} collapsible onChange={value => {
        line.expiresOn = value; q.confirmed = false; w.notify();
      }} />}
    </article>)}</div>
    {!q.lines.length && <p className="si-empty">상품 QR 또는 바코드를 스캔하세요. 미등록 코드는 기타·수량 1·단가 미기재로 제안하며, 확정 전에는 저장하지 않습니다.</p>}
    <div className="si-confirm-block"><label className="si-check"><input id="si-quick-confirm" type="checkbox" checked={q.confirmed} onChange={event => { q.confirmed = event.target.checked; w.notify(); }} />코드·입고일·품목과 실제 수량을 확인했습니다. 미확인 품명과 규격은 이후 물품 수정에서 보완합니다.</label><p>확정하면 물품·입고·코드 연결을 함께 저장합니다. 같은 바코드만으로 개별 제품 수량을 추정하지 않습니다.</p><ProductLabelOption w={w} id="si-quick-product-option" /><button id="si-quick-save" className="si-primary si-large" type="button" disabled={!q.confirmed || !q.lines.length || !!q.waitingKey} onClick={() => void w.saveQuickReceive()}>간단 입고 확정 · 라벨 받기</button></div>
    </fieldset>
  </section>;
}
