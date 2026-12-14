import type { ReactNode } from "react";
import { isQuickReceiveItemName } from "./smart-inventory-model";
import { ReceiptExpiryDate } from "./inventory-intake-flow";
import type { OpsItem } from "./operations-types";
import type { SmartInventoryWorkspace } from "./smart-inventory-workspace";
import type { InventoryLabelKind } from "./inventory-field-types";

export type QuickInventoryLine = {
  key: string; newId: string; itemId: string; expectedRevision: number;
  code: string; labelKind: InventoryLabelKind; manual?: { automatic: string; input: string; error?: string }; expanded?: boolean;
  name: string; originalName?: string; nameReviewed?: boolean; spec: string; unit: string; category: string; kind: OpsItem["kind"];
  location: string; quantity: string; quantityInvalid?: boolean; unitPrice: string; expiresOn: string;
};
export function quickNameCorrection(line: QuickInventoryLine) {
  const name = line.name.trim();
  return line.originalName !== undefined && name !== line.originalName.trim() ? name : undefined;
}

export function isReviewedQuickName(line: QuickInventoryLine) {
  // Previously registered items may still carry a legacy generated name.
  return (line.originalName !== undefined && quickNameCorrection(line) === undefined)
    || isQuickReceiveItemName(line.name, line.code);
}

export type InventoryFieldUI = {
  panel: "inspect" | "label" | null;
  raw: string; camera: string; cameraActive: boolean;
  capture: "inspect" | "label" | "quick" | null; continuous: boolean;
  checked: { itemId: string; name: string; checkedAt: string }[];
  seenCodes: Set<string>;
  label: { itemId: string; id: string; expectedRevision: number; kind: InventoryLabelKind; value: string; generate: boolean };
  quick: {
    open: boolean; id: string; date: string; notes: string; raw: string; pendingCode: string;
    lines: QuickInventoryLine[]; eachCategory: boolean; waitingKey: string | null;
    cameraFlow: boolean; keyboardScan: boolean; printProducts: boolean;
    voiceEnabled: boolean; voiceRow: string | null; voiceStatus: string;
  };
};
export const emptyInventoryLabel = (itemId = ""): InventoryFieldUI["label"] => ({ itemId, id: crypto.randomUUID(), expectedRevision: 0, kind: "qr", value: "", generate: true });
export const initialInventoryFieldUI = (): InventoryFieldUI => ({
  panel: null, raw: "", camera: "", cameraActive: false, capture: null, continuous: false,
  checked: [], seenCodes: new Set(), label: emptyInventoryLabel(),
  quick: { open: false, id: crypto.randomUUID(), date: "", notes: "", raw: "", pendingCode: "", lines: [], eachCategory: false, waitingKey: null, cameraFlow: false, keyboardScan: false, printProducts: false, voiceEnabled: false, voiceRow: null, voiceStatus: "" },
});
export const inspectionDate = (value?: string) => {
  if (!value || !Number.isFinite(Date.parse(value))) return "미검수";
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
};
const Field = ({ label, children }: { label: string; children: ReactNode }) => <label className="si-field"><span>{label}</span>{children}</label>;

export function ProductLabelOption({ w, id, local }: {
  w: SmartInventoryWorkspace; id: string; local?: { checked: boolean; onChange: (checked: boolean) => void };
}) {
  return <label className="admin-check-action">
    <input id={id} type="checkbox" disabled={w.locked()} checked={local?.checked ?? w.ui.includeProductLabels}
      onChange={event => {
        if (local) local.onChange(event.target.checked);
        else { w.ui.includeProductLabels = event.target.checked; w.notify(); }
      }} />
    제품 부착용 라벨도 인쇄
  </label>;
}

function FieldCamera({ w, mode }: { w: SmartInventoryWorkspace; mode: "inspect" | "label" | "quick" }) {
  const f = w.ui.field, locked = w.locked() || !w.canWrite();
  const q = f.quick, last = q.lines.at(-1);
  const lastQueuedCode = f.cameraActive && !last?.manual ? last?.code : "";
  const cannotAdd = locked || !!q.waitingKey || !!q.pendingCode || !!q.voiceRow || q.lines.length >= 100;
  const displayedCode = f.quick.pendingCode || lastQueuedCode;
  return <div className="si-field-scanner">
    <div className="si-field-video"><video id="si-field-camera" muted playsInline aria-label="상품 QR·바코드 카메라" /><span aria-hidden="true" />
      {mode === "quick" && <>
        <button type="button" id={f.cameraActive ? "si-field-camera-stop" : "si-field-camera-start"}
          className="si-quick-camera-toggle" role="switch" aria-label="카메라" aria-checked={f.cameraActive}
          disabled={!f.cameraActive && cannotAdd}
          onClick={() => f.cameraActive ? w.stopCamera() : void w.startFieldCamera("quick")}>
          카메라 {f.cameraActive ? "ON" : "OFF"}
        </button>
        <button type="button" id="si-quick-add" disabled={cannotAdd} onClick={() => w.addQuickLine()}>입력해서 추가</button>
      </>}
      {mode === "quick" && <output className="si-quick-read-status" aria-live="polite" aria-atomic="true">{displayedCode &&
        <><strong>{f.quick.pendingCode ? "코드 확인 중" : "확정 대기 " + f.quick.lines.length + "품목"}</strong><code>{displayedCode}</code></>}</output>}
    </div>
    {mode !== "quick" && <div className="si-actions"><button type="button" id="si-field-camera-start" className="si-primary" disabled={locked || f.cameraActive} onClick={() => void w.startFieldCamera(mode)}>카메라로 QR·바코드 스캔</button>{f.cameraActive && <button id="si-field-camera-stop" type="button" onClick={() => w.stopCamera()}>카메라 닫기</button>}</div>}
    {f.camera && <p className="si-help" role="status">{f.camera}</p>}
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
    }}>연간·수시 물품 검수 열기</button>
    <FieldCamera w={w} mode="inspect" /><CodeInput w={w} mode="inspect" />
    <div className="si-check-summary"><strong>이번에 확인한 품목 {f.checked.length}종</strong><span>스캔 횟수는 물리적인 물품 개수가 아닙니다.</span></div>
    {!!f.checked.length && <ul className="si-inspection-list">{f.checked.map(row => <li key={row.itemId}><strong>{row.name}</strong><span>검수일 {inspectionDate(row.checkedAt)}</span></li>)}</ul>}
    <p className="si-help">등록되지 않은 코드는 검수 완료로 처리하지 않습니다. 신규 물품은 물품 등록에서 확인하세요.</p>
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
  const q = w.ui.field.quick, state = w.viewState();
  const saving = state.busy && !!state.pendingRequestId;
  const draftLocked = w.draftLocked(state) || !w.canWrite();
  const locked = draftLocked || !!state.resolving || !!q.pendingCode;
  const tracksExpiry = Array.isArray(w.snapshot()?.stockExpiries);
  function toggleDetails(line: QuickInventoryLine, button: HTMLButtonElement) {
    line.expanded = !line.expanded;
    w.notify();
    if (line.expanded || line !== q.lines.at(-1) || !window.matchMedia("(max-width: 640px)").matches) return;
    requestAnimationFrame(() => {
      const save = button.closest(".si-quick")?.querySelector("#si-quick-save");
      const bar = document.querySelector(".admin-mobile-nav")?.getBoundingClientRect();
      if (!save?.isConnected || line.expanded || !bar?.height) return;
      const { top, bottom } = save.getBoundingClientRect();
      // Only reveal the covered edge. Keep focus on the row the user just folded.
      if (top < bar.top && bottom > bar.top) window.scrollBy(0, bottom - bar.top + 8);
    });
  }
  const edit = (line: QuickInventoryLine, key: "spec" | "unit" | "category" | "location" | "unitPrice", label: string, type = "text") => <Field label={label}><input type={type} value={line[key]} readOnly={!!line.itemId && ["spec", "unit", "location"].includes(key)} min={key === "unitPrice" ? 0 : undefined} step={type === "number" ? 1 : undefined} maxLength={key === "category" ? 80 : 200} placeholder={key === "category" ? "관 > 항 > 목 또는 목 이름" : undefined} data-quick-category={key === "category" ? line.key : undefined} onChange={event => { line[key] = event.target.value; w.notify(); }} /></Field>;
  return <section className="si-quick" aria-label="스캔 간단 입고">
    <div className="si-panel-heading"><h2>간편 물품 등록</h2><button type="button" disabled={locked} onClick={() => w.closeQuickReceive()}>증빙 입고로 돌아가기</button></div>
    <div className="si-quick-toolbar">
      <label className="admin-switch-action">
        <span>연속 스캔</span><strong aria-hidden="true">{q.eachCategory ? "꺼짐" : "켜짐"}</strong>
        <input id="si-quick-category-toggle" type="checkbox" role="switch" disabled={locked} checked={!q.eachCategory} onChange={event => {
          w.stopCamera(false);
          q.eachCategory = !event.target.checked;
          q.waitingKey = null;
          w.notify();
        }} />
      </label>
      <label className="admin-switch-action">
        <span>물품명 음성 입력</span><strong aria-hidden="true">{q.voiceEnabled ? "켜짐" : "꺼짐"}</strong>
        <input id="si-quick-voice-toggle" type="checkbox" role="switch" disabled={!w.quickVoiceSupported || draftLocked}
          aria-describedby={!w.quickVoiceSupported ? "si-quick-voice-status" : undefined}
          checked={q.voiceEnabled} onChange={event => w.setQuickVoice(event.target.checked)} />
      </label>
    </div>
    <div className="si-quick-voice-feedback">
      <span id="si-quick-voice-status" role="status">{q.voiceStatus || (!w.quickVoiceSupported ? "이 브라우저에서는 음성 인식을 지원하지 않습니다." : "")}</span>
      {q.voiceRow && <button type="button" onClick={() => { w.cancelQuickVoiceForRow(q.voiceRow); w.notify(); }}>음성 입력 건너뛰기</button>}
    </div>
    <FieldCamera w={w} mode="quick" />
    <fieldset disabled={draftLocked || (!!q.pendingCode && q.lines.some(line => line.manual && line.code === q.pendingCode))}>
    {q.keyboardScan && <div className="si-code-entry">
      <Field label="다음 QR·바코드"><input id="si-quick-code" autoComplete="off" autoCapitalize="none" autoCorrect="off"
        spellCheck={false} enterKeyHint="go" value={q.raw} maxLength={512} disabled={locked || !!q.waitingKey || q.lines.length >= 100}
        onChange={event => { q.raw = event.target.value; w.notify(); }}
        onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          event.preventDefault(); void w.acceptFieldCode(q.raw, "quick");
        } }} /></Field>
      <button id="si-quick-code-confirm" type="button" disabled={locked || !!q.waitingKey}
        onClick={() => {
          if (q.raw.trim() && q.lines.length < 100) void w.acceptFieldCode(q.raw, "quick");
          else { q.raw = ""; q.keyboardScan = false; w.notify(); }
        }}>
        {q.raw.trim() ? q.lines.length >= 100 ? "입력 지우기" : "코드로 추가" : "입력 닫기"}
      </button>
    </div>}
    <div className="si-receipt-lines" role="group" aria-label={`확정 대기 ${q.lines.length}품목`}>{q.lines.map((line, index) => {
      const nameInvalid = line.nameReviewed && !isReviewedQuickName(line);
      const renaming = quickNameCorrection(line) !== undefined;
      const nameId = "si-quick-name-" + line.key;
      const quantityId = nameId + "-quantity";
      const quantity = line.quantity || "미입력";
      const unit = line.unit.trim() || "단위 미입력";
      return <article className="si-receipt-line si-quick-line" key={line.key} data-quick-code={line.code} data-awaiting-category={line.key === q.waitingKey}>
        <header className={line.manual ? "si-manual-header" : undefined}>
          <strong>{index + 1}행</strong>
          <div className="si-field si-quick-name">
            <label htmlFor={nameId}>{index + 1}행 물품명 (필수)</label>
            <input id={nameId} data-quick-name={line.key} value={line.name} required placeholder="물품명 (필수)" autoComplete="off"
              enterKeyHint="next" onKeyDown={event => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                w.nextQuickName(line);
              }}
              maxLength={200} aria-invalid={nameInvalid || undefined} aria-describedby={nameInvalid || renaming ? nameId + "-hint" : undefined}
              onBlur={event => {
                // Keep a clicked row action in place until its own click handler runs.
                if (!line.nameReviewed && !event.relatedTarget?.closest("button")) {
                  line.nameReviewed = true;
                  w.notify();
                }
              }}
              onChange={event => { w.cancelQuickVoiceForRow(line.key); line.name = event.target.value; w.notify(); }} />
            {nameInvalid ? <small id={nameId + "-hint"} className="si-quick-field-error">제품에 표시된 물품명을 입력하세요.</small>
              : renaming && <small id={nameId + "-hint"}>입고 확정 시 대장의 물품명도 변경됩니다.</small>}
          </div>
          {line.manual && <div className="si-field si-manual-code">
            <label htmlFor={nameId + "-code"}>{index + 1}행 코드 입력</label>
            <input id={nameId + "-code"} data-quick-manual-code={line.key} value={line.manual.input}
              placeholder="코드 입력 (비우면 자동 QR)" autoComplete="off" autoCapitalize="none" autoCorrect="off"
              spellCheck={false} enterKeyHint="go" maxLength={512} disabled={locked}
              aria-invalid={!!line.manual.error} aria-describedby={line.manual.error ? nameId + "-code-error" : undefined}
              onChange={event => w.changeManualCode(line, event.target.value)}
              onKeyDown={event => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault(); w.submitManualCode(line);
              }} />
            {line.manual.error && <small className="si-quick-field-error" id={nameId + "-code-error"}>{line.manual.error}</small>}
          </div>}
          <button type="button" className="si-quick-quantity" aria-label={`${index + 1}행 입고 수량 ${quantity} ${unit} 수정`}
            aria-controls={quantityId} aria-describedby={line.quantityInvalid ? quantityId + "-error" : undefined}
            disabled={locked} data-invalid={line.quantityInvalid || undefined}
            onClick={() => w.focusQuickQuantity(line)}>
            <span>수량</span><span className="si-quick-quantity-value">{quantity} {unit}</span>
            {line.quantityInvalid && <span aria-hidden="true">!</span>}
          </button>
          <button type="button" className="si-quick-details-toggle" aria-expanded={!!line.expanded}
            aria-controls={nameId + "-details"} aria-label={`${index + 1}행 세부정보`}
            onClick={event => toggleDetails(line, event.currentTarget)}>
            {line.expanded ? "접기" : "상세"}
          </button>
          <button type="button" disabled={locked} aria-label={String(index + 1) + "행 간단추가 삭제"} onClick={() => {
            w.cancelQuickVoiceForRow(line.key);
            q.lines = q.lines.filter(row => row.key !== line.key);
            if (q.waitingKey === line.key) q.waitingKey = null;
            w.notify();
          }} className="si-quick-delete" title="행 삭제">×</button>
        </header>
        <div id={nameId + "-details"} hidden={!line.expanded} className="si-quick-details">
          <div className="si-quick-code-value">
            <span className="si-badge">{line.itemId ? "등록 물품 연결" : "신규 물품"}</span>
            <span>{line.labelKind === "qr" ? "QR" : "바코드"}</span>
            {line.manual && !line.manual.input.trim() ? <span>자동 발급</span> : <code>{line.code}</code>}
          </div>
          <div className="si-line-grid">
            {edit(line, "category", "구분(분류)")}{edit(line, "spec", "규격(미기재 가능)")}
            <span className="si-quick-item-context" aria-hidden="true">{line.name.trim() || "물품명 미입력"}</span>
            <div className="si-field si-quick-quantity-field">
              <label htmlFor={quantityId}>입고 수량</label>
              <input id={quantityId} type="number" inputMode="numeric" required min={1} max={1_000_000} step={1} value={line.quantity}
                aria-invalid={line.quantityInvalid || undefined} aria-describedby={line.quantityInvalid ? quantityId + "-error" : undefined}
                onChange={event => { line.quantity = event.target.value; delete line.quantityInvalid; w.notify(); }} />
              {line.quantityInvalid && <small className="si-quick-field-error" id={quantityId + "-error"}>1~1,000,000 사이의 정수를 입력하세요.</small>}
            </div>
            {edit(line, "unit", "단위")}{edit(line, "unitPrice", "단가(선택)", "number")}
            {edit(line, "location", "보관 위치")}
            {tracksExpiry && <ReceiptExpiryDate value={line.expiresOn} onChange={value => {
              line.expiresOn = value; w.notify();
            }} />}
            {!line.manual && <Field label="라벨 종류"><select value={line.labelKind} onChange={event => { line.labelKind = event.target.value as InventoryLabelKind; w.notify(); }}>
              <option value="barcode">바코드</option><option value="qr">QR</option>
            </select></Field>}
          </div>
        </div>
        {line.key === q.waitingKey && <div className="si-actions">
          <button id="si-quick-category-next" className="si-primary" type="button" disabled={!!q.voiceRow} onClick={() => w.completeQuickCategory()}>품목 확인 · 다음 스캔</button>
        </div>}
      </article>;
    })}</div>
    {q.lines.length >= 100 && <p className="si-help">100품목까지 추가했습니다. 입고를 확정한 뒤 이어서 등록하세요.</p>}
    <div className="si-form-grid si-receive-meta"><Field label="입고일"><input id="si-quick-date" type="date" value={q.date} onChange={event => { q.date = event.target.value; w.notify(); }} /></Field><Field label="입고 메모"><input id="si-quick-notes" maxLength={1000} value={q.notes} onChange={event => { q.notes = event.target.value; w.notify(); }} /></Field></div>
    <div className="si-quick-confirmation">
      <label className="admin-check-action">
        <input id="si-quick-product-option" type="checkbox" checked={q.printProducts} disabled={locked}
          onChange={event => { q.printProducts = event.target.checked; w.notify(); }} />
        제품 부착용 라벨도 인쇄
      </label>
      {!q.lines.length && <span className="si-guide">스캔하거나 ‘입력해서 추가’로 물품을 넣으세요.</span>}
      <button id="si-quick-save" className="si-primary si-large" type="button" aria-busy={saving || undefined}
        disabled={locked || !q.lines.length || !!q.voiceRow} onClick={() => void w.saveQuickReceive()}>
        {saving ? "입고 저장 중…"
          : q.printProducts ? "입고 확정 · 인쇄 창 열기" : "입고 확정 · 라벨 PDF 받기"}
      </button>
    </div>
    </fieldset>
  </section>;
}
