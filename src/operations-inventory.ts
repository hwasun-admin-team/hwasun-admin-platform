import QRCode from "qrcode";
import type { OpsCommand, OpsItem, OpsMovement, OpsPurchase, OpsRecord, OpsSnapshot, OpsWorkspacePort, ReceiptDraft, ReceiptDraftLine, ReceiptOCRService } from "./operations-types";
import { stockQuantity, itemLoanBalance } from "./operations-model";
import type { AccessPermissions } from "./account-access-types";

const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
const won = (value: number) => value.toLocaleString("ko-KR") + "원";
const uuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= "1900-01-01" && value <= "2200-12-31" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const number = (value: string, minimum: number, maximum: number) => { const parsed = Number(value); if (!value.trim() || !Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) throw new Error("수량·금액은 허용 범위의 정수로 입력하세요."); return parsed; };
const csvCell = (value: unknown) => '"' + String(value ?? "").replace(/^[\s]*[=+@\-\t\r]/, match => "'" + match).replace(/"/g, '""') + '"';
const sourceNames = { receipt: "영수증", statement: "거래명세서", manual: "직접 입력" };
const movementNames = { issue: "배부·대여", return: "반납", adjust: "재고 정정" };
export type InventoryOptions = { ocr: ReceiptOCRService; uploadEvidence?: (file: File, operationId: string) => Promise<string>; permissions?: () => AccessPermissions | null; canUploadEvidence?: () => boolean };
type DraftLine = { key: string; proposedId: string; itemId: string; name: string; spec: string; unit: string; kind: OpsItem["kind"]; location: string; quantity: string; unitPrice: string; raw: string };
type PurchaseEditor = { id: string; revision: number; date: string; vendor: string; documentType: OpsPurchase["documentType"]; evidenceId: string | null; evidenceOperationId: string; reference: string; notes: string; lines: DraftLine[] };
type ItemEditor = { id: string; revision: number; data: OpsItem };
type MovementEditor = { id: string; revision: number; data: OpsMovement };

/** A bounded, literal spreadsheet import. Formula cells are never executed. */
export function parseInventorySheet(text: string): ReceiptDraft {
  if (!text.trim() || text.length > 512 * 1024 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) throw new Error("표 내용은 512KB 이내의 일반 텍스트로 붙여 넣으세요.");
  const delimiter = text.includes("\t") ? "\t" : ",";
  const rows: string[][] = []; let row: string[] = [], cell = "", quoted = false, closed = false;
  for (let index = 0; index <= text.length; index++) {
    const c = text[index] ?? "\n";
    if (quoted) { if (c === '"' && text[index + 1] === '"') { cell += '"'; index++; } else if (c === '"') { quoted = false; closed = true; } else cell += c; }
    else if (c === '"' && !cell && !closed) quoted = true;
    else if (c === delimiter || c === "\n" || c === "\r") {
      row.push(cell.trim()); cell = ""; closed = false;
      if (c !== delimiter) { if (row.some(value => value)) rows.push(row); row = []; if (c === "\r" && text[index + 1] === "\n") index++; }
    } else { if (closed && c.trim()) throw new Error("따옴표로 묶인 표 형식을 확인하세요."); cell += c; }
    if (cell.length > 2000 || row.length > 20 || rows.length > 101) throw new Error("표는 최대 100행·20열, 셀당 2,000자까지 입력할 수 있습니다.");
  }
  if (quoted) throw new Error("표의 닫히지 않은 따옴표를 확인하세요.");
  const normalize = (value: string) => value.replace(/\s/g, "").toLowerCase();
  const header = rows[0]?.map(normalize) || [];
  const aliases: Record<string, string[]> = { name: ["품명", "물품명", "제품", "제품명", "name"], spec: ["규격", "spec"], unit: ["단위", "unit"], quantity: ["수량", "개수", "quantity"], unitPrice: ["단가", "unitprice"], date: ["날짜", "일자", "date"], vendor: ["거래처", "공급처", "vendor"] };
  const indices = Object.fromEntries(Object.entries(aliases).map(([key, names]) => [key, header.findIndex(value => names.includes(value))]));
  const hasHeader = indices.name >= 0;
  const body = hasHeader ? rows.slice(1) : rows;
  if (!body.length || body.length > 100) throw new Error("물품 행을 1~100개 입력하세요.");
  const get = (values: string[], key: string, fallback: number) => values[hasHeader ? indices[key] : fallback] || "";
  const parseAmount = (value: string) => { const cleaned = value.replace(/,/g, "").replace(/원$/, "").trim(); return /^\d+$/.test(cleaned) && Number.isSafeInteger(Number(cleaned)) ? Number(cleaned) : null; };
  const lines = body.map(values => ({ name: get(values, "name", 0), spec: get(values, "spec", 1), quantity: parseAmount(get(values, "quantity", 2)), unitPrice: parseAmount(get(values, "unitPrice", 3)), unit: get(values, "unit", 4) || "개", raw: values.join(" | ") }));
  if (lines.some(line => !line.name)) throw new Error("물품명이 없는 행을 확인하세요.");
  const dates = [...new Set(body.map(values => get(values, "date", -1)).filter(Boolean))];
  const vendors = [...new Set(body.map(values => get(values, "vendor", -1)).filter(Boolean))];
  return { date: dates.length === 1 && validDate(dates[0]) ? dates[0] : "", vendor: vendors.length === 1 ? vendors[0] : "", reference: "", lines, rawText: text, warnings: [...(dates.length > 1 ? ["여러 날짜가 있습니다. 입고 건을 날짜별로 나누어 등록하세요."] : []), ...(vendors.length > 1 ? ["여러 거래처가 있습니다. 입고 건을 거래처별로 나누어 등록하세요."] : []), "수량·단가·품목 연결을 확인한 뒤 등록하세요."] };
}

export function inventoryCSV(snapshot: OpsSnapshot): string {
  const items = new Map(snapshot.items.map(item => [item.id, item.data]));
  const rows: unknown[][] = [["입고일", "거래처", "증빙종류", "물품명", "규격", "단위", "수량", "단가", "금액", "원장번호"]];
  for (const purchase of snapshot.purchases) for (const line of purchase.data.lines) {
    const item = items.get(line.itemId);
    rows.push([purchase.data.date, purchase.data.vendor, sourceNames[purchase.data.documentType], item?.name || line.itemId, item?.spec || "", item?.unit || "", line.quantity, line.unitPrice, line.quantity * line.unitPrice, purchase.id]);
  }
  return "\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n");
}
export function parseInventoryQR(value: string): string | null {
  const candidate = value.trim().replace(/^hwasun:item:/, "");
  return uuid(candidate) ? candidate.toLowerCase() : null;
}

export class InventoryOperationsWorkspace {
  private root: HTMLElement | null = null;
  private unsubscribe: (() => void) | null = null;
  private generation = 0;
  private localBusy = false;
  private message = "";
  private tab: "items" | "purchases" | "movements" = "items";
  private search = "";
  private item: ItemEditor | null = null;
  private purchase: PurchaseEditor | null = null;
  private movement: MovementEditor | null = null;
  private file: File | null = null;
  private rawOCR = "";
  private ocrWarnings: string[] = [];
  private sheetText = "";
  private confirmed = false;
  private abort: AbortController | null = null;
  private intents = new Map<string, string>();
  private pendingIntent: OpsCommand | null = null;
  private labels = new Set<string>();
  private printRoot: HTMLElement | null = null;
  private urls = new Set<string>();
  private cameraStream: MediaStream | null = null;
  private cameraTimer: ReturnType<typeof setTimeout> | null = null;
  private cameraGeneration = 0;
  private cameraStarting = false;
  private onVisibility = () => { if (document.visibilityState === "hidden") { this.stopCamera(); this.paint(); } };
  constructor(private port: OpsWorkspacePort, private options: InventoryOptions) {}
  get mounted() { return !!this.root?.isConnected; }
  get hasPendingWork() { return this.localBusy || this.port.state().busy || !!this.item || !!this.purchase || !!this.movement || !!this.file || !!this.sheetText; }
  view() { return '<section id="operations-inventory" class="operations-inventory" aria-label="구매·물품 공동 원장">' + this.content() + "</section>"; }
  mount(host: HTMLElement) { this.root = host; this.unsubscribe?.(); this.unsubscribe = this.port.subscribe(() => { const state = this.port.state(); if (state.phase === "denied" || state.phase === "disconnected" || state.mutationOutcome === "access") this.clearPrivate(); else { if (state.phase !== "ready") this.stopCamera(); this.paint(); } }); document.removeEventListener("visibilitychange", this.onVisibility); document.addEventListener("visibilitychange", this.onVisibility); this.paint(); }
  leave(): boolean {
    this.stopCamera();
    if (this.localBusy || this.port.state().busy) { this.message = "진행 중인 인식·저장 요청이 끝난 뒤 이동하세요."; this.paint(); return false; }
    if (this.hasPendingWork && !window.confirm("저장하지 않은 물품 입력을 이 창에 보관하고 다른 화면으로 이동할까요?")) return false;
    this.root = null; this.unsubscribe?.(); this.unsubscribe = null; document.removeEventListener("visibilitychange", this.onVisibility); this.closePrint(); return true;
  }
  clearPrivate() {
    this.generation++; this.abort?.abort(); this.abort = null; this.stopCamera(); this.localBusy = false; this.item = null; this.purchase = null; this.movement = null; this.file = null; this.rawOCR = ""; this.sheetText = ""; this.ocrWarnings = []; this.confirmed = false; this.intents.clear(); this.pendingIntent = null; this.labels.clear(); this.search = ""; this.message = ""; this.closePrint();
    this.urls.forEach(url => URL.revokeObjectURL(url)); this.urls.clear(); this.paint();
  }
  refreshPermissions() { this.paint(); }
  private ready() { return this.port.state().phase === "ready" && !!this.port.state().snapshot; }
  private busy() { return this.localBusy || this.port.state().busy; }
  private uncertain() { return (this.port.state() as { mutationOutcome?: string }).mutationOutcome === "uncertain"; }
  private locked() { return this.busy() || this.uncertain() || !!this.options.permissions && !this.options.permissions()?.inventory.write; }
  private current(token: number) { return token === this.generation; }
  private evidenceEnabled() { return this.options.canUploadEvidence?.() !== false; }
  private paint() {
    if (!this.root?.isConnected) return;
    const active = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null, id = this.root.contains(active) ? active?.id : "";
    let selection: [number | null, number | null] = [null, null]; try { if (active) selection = [active.selectionStart, active.selectionEnd]; } catch {}
    this.root.innerHTML = this.content(); this.bind();
    const video = this.root.querySelector<HTMLVideoElement>("#oi-camera-video"); if (video && this.cameraStream) { video.srcObject = this.cameraStream; void video.play().catch(() => {}); }
    if (id) { const replacement = this.root.querySelector<HTMLInputElement>("#" + CSS.escape(id)); replacement?.focus({ preventScroll: true }); if (selection[0] !== null) try { replacement?.setSelectionRange(selection[0], selection[1]); } catch {} }
  }
  private items(snapshot: OpsSnapshot) { const query = this.search.trim().toLocaleLowerCase("ko-KR"); return snapshot.items.filter(item => !query || [item.data.name, item.data.spec, item.data.location, item.id].join(" ").toLocaleLowerCase("ko-KR").includes(query)); }
  private input(id: string, label: string, value: unknown, type = "text", maxLength = 300, extra = "") { return '<label for="' + id + '">' + label + '<input id="' + id + '" type="' + type + '" value="' + esc(value) + '" maxlength="' + maxLength + '" ' + extra + (this.locked() ? " disabled" : "") + "></label>"; }
  private content(): string {
    const state = this.port.state(), snapshot = state.phase === "ready" ? state.snapshot : null;
    const header = '<header class="oi-heading"><div><p class="eyebrow">OPERATIONS LEDGER</p><h1>구매·물품</h1><p>증빙과 표를 확인해 입고하고, 실제 배부·반납과 재고를 같은 원장에서 관리합니다.</p></div><button id="oi-refresh" ' + (this.busy() ? "disabled" : "") + '>공동 원장 새로고침</button></header><p class="oi-status" role="status">' + esc(this.message || state.message) + "</p>" + (this.pendingIntent ? '<button id="oi-retry-pending" ' + (this.busy() ? "disabled" : "") + '>같은 저장 요청 결과 다시 확인</button>' : "");
    if (!snapshot) return header + '<div class="oi-gate"><h2>로그인과 운영 권한을 확인해 주세요</h2><p>구매·물품 원장은 승인된 운영자만 조회·수정합니다. 조회되지 않은 재고를 0개로 표시하지 않습니다.</p><button data-go="내 계정">내 계정 확인</button></div>';
    const amount = snapshot.purchases.reduce((sum, purchase) => sum + purchase.data.lines.reduce((subtotal, line) => subtotal + line.quantity * line.unitPrice, 0), 0);
    const totalStock = snapshot.items.reduce((sum, item) => sum + stockQuantity(snapshot, item.id), 0);
    const outstanding = snapshot.items.filter(item => item.data.kind === "loan").reduce((sum, item) => sum + itemLoanBalance(snapshot, item.id), 0);
    const lowStock = snapshot.items.filter(item => item.data.active && stockQuantity(snapshot, item.id) < item.data.minimumQuantity).length;
    return header + (!this.evidenceEnabled() ? '<p class="oi-note">스캔 인식은 이 창에서 처리하며, 증빙 원본의 공동 보관은 전체 운영자가 연결합니다. 원본이 연결되기 전에는 원장에 원본 미연결로 표시합니다.</p>' : '') + '<div class="oi-stats"><article><span>등록 물품</span><strong>' + snapshot.items.length + '종</strong></article><article><span>현재 재고 수량 합계</span><strong>' + totalStock.toLocaleString("ko-KR") + '</strong><small>단위가 다른 품목은 품목별로 확인</small></article><article><span>누적 입고 금액</span><strong>' + won(amount) + '</strong></article><article><span>미반납 · 최소재고 미만</span><strong>' + outstanding + " · " + lowStock + '</strong></article></div><div class="oi-toolbar"><button id="oi-new-purchase" class="primary" ' + (this.locked() ? "disabled" : "") + '>증빙·표로 입고 등록</button><button id="oi-new-item" ' + (this.locked() ? "disabled" : "") + '>물품 등록</button><button id="oi-new-movement" ' + (this.locked() ? "disabled" : "") + '>배부·반납·정정</button><button id="oi-export">입고 내역 Excel CSV</button><button id="oi-print" ' + (snapshot.items.length && !this.busy() ? "" : "disabled") + '>물품 QR 목록 인쇄 · PDF 저장</button></div><p class="oi-note">영수증·거래명세서의 인식 결과는 확인한 뒤 저장합니다. 물품 QR에는 물품 식별번호만 넣습니다. 교육생 QR 출결·배부 연동은 향후 설계 단계입니다.</p>' +
      (this.item ? this.itemForm(this.item) : "") + (this.purchase ? this.purchaseForm(this.purchase, snapshot) : "") + (this.movement ? this.movementForm(this.movement, snapshot) : "") +
      '<div class="oi-tabs" role="group" aria-label="물품 원장 구분">' + (["items", "purchases", "movements"] as const).map(tab => '<button data-oi-tab="' + tab + '" aria-pressed="' + (this.tab === tab) + '">' + ({ items: "재고·물품", purchases: "입고·구매", movements: "배부·반납 이력" })[tab] + "</button>").join("") + '</div><label class="oi-search">물품 찾기<input id="oi-search" type="search" value="' + esc(this.search) + '" placeholder="품명·규격·보관 위치"></label>' +
      (this.tab === "items" ? this.itemTable(snapshot) : this.tab === "purchases" ? this.purchaseTable(snapshot) : this.movementTable(snapshot));
  }
  private itemForm(editor: ItemEditor) {
    const data = editor.data;
    return '<section class="oi-editor" aria-label="물품 수정"><h2>' + (editor.revision ? "물품 정보 수정" : "새 물품 등록") + '</h2><form id="oi-item-form"><div class="oi-grid">' + this.input("oi-item-name", "물품명", data.name, "text", 120, "required") + this.input("oi-item-spec", "규격", data.spec, "text", 120) + this.input("oi-item-unit", "단위", data.unit, "text", 20, "required") + '<label>물품 구분<select id="oi-item-kind" ' + (this.locked() ? "disabled" : "") + '><option value="consumable" ' + (data.kind === "consumable" ? "selected" : "") + '>소모품</option><option value="loan" ' + (data.kind === "loan" ? "selected" : "") + '>대여품</option></select></label>' + this.input("oi-item-location", "보관 위치", data.location, "text", 120) + this.input("oi-item-minimumQuantity", "최소 재고", data.minimumQuantity, "number", 12, 'min="0" max="1000000" step="1"') + '<label>사용 상태<select id="oi-item-active" ' + (this.locked() ? "disabled" : "") + '><option value="true" ' + (data.active ? "selected" : "") + '>사용</option><option value="false" ' + (!data.active ? "selected" : "") + '>보관 이력만 유지</option></select></label>' + this.input("oi-item-notes", "메모", data.notes, "text", 1000) + '</div><p>수량은 입고·배부·반납 기록에서 계산합니다. 재고 정정도 사유와 함께 기록합니다.</p>' + this.editorActions("item", editor.revision) + "</form></section>";
  }
  private editorActions(kind: string, revision: number) { return '<div class="oi-actions"><button type="submit" class="primary" ' + (this.busy() ? "disabled" : "") + ">" + (this.uncertain() ? "같은 요청 결과 다시 확인" : revision ? "수정 저장" : "등록 저장") + '</button><button type="button" data-oi-cancel="' + kind + '" ' + (this.locked() ? "disabled" : "") + '>작성 닫기</button>' + (revision && !this.uncertain() ? '<button type="button" data-oi-rebase="' + kind + '" ' + (this.busy() ? "disabled" : "") + '>최신 버전 대조 후 입력 유지</button>' : "") + '</div><small>저장 결과가 확인될 때만 완료로 표시합니다. 충돌하면 현재 입력을 유지합니다.</small>'; }
  private purchaseForm(editor: PurchaseEditor, snapshot: OpsSnapshot) {
    return '<section class="oi-editor" aria-label="입고 수정"><h2>' + (editor.revision ? "입고 내역 수정" : "증빙·표로 입고 등록") + '</h2><form id="oi-purchase-form"><div class="oi-grid">' + this.input("oi-purchase-date", "입고일", editor.date, "date", 10, "required") + this.input("oi-purchase-vendor", "거래처", editor.vendor, "text", 120) + '<label>증빙 종류<select id="oi-purchase-documentType" ' + (this.locked() ? "disabled" : "") + ">" + Object.entries(sourceNames).map(([value, label]) => '<option value="' + value + '" ' + (editor.documentType === value ? "selected" : "") + ">" + label + "</option>").join("") + "</select></label>" + this.input("oi-purchase-reference", "문서·영수증 번호", editor.reference, "text", 160) + '</div><div class="oi-evidence"><label for="oi-receipt-file">영수증·거래명세서 스캔본<input id="oi-receipt-file" type="file" accept=".png,.jpg,.jpeg,.webp,.pdf" ' + (this.locked() ? "disabled" : "") + '></label><p>' + (this.file ? esc(this.file.name) + (this.evidenceEnabled() ? ' · 원본은 등록할 때 비공개 보호자료로 연결합니다.' : ' · 이 창에서 인식하며 원본 공동 보관은 전체 운영자가 연결합니다.') : editor.evidenceId ? "기존 보호 증빙 연결을 유지합니다." : "사진·PDF를 이 창에서 인식합니다. 파일당 최대 20MB이며 확인 전에는 원장을 변경하지 않습니다.") + '</p><button type="button" id="oi-run-ocr" ' + (!this.file || this.locked() ? "disabled" : "") + '>스캔본에서 표 초안 읽기</button>' + (this.file ? '<button type="button" id="oi-remove-file" ' + (this.locked() ? "disabled" : "") + ">선택 파일 빼기</button>" : "") + '</div><details class="oi-sheet"><summary>스프레드시트 표 붙여 넣기</summary><p>첫 행: 품명 / 규격 / 수량 / 단가 / 단위. Excel에서 복사한 표 또는 CSV를 붙여 넣으세요.</p><textarea id="oi-sheet-text" rows="4" maxlength="524288" ' + (this.locked() ? "disabled" : "") + ">" + esc(this.sheetText) + '</textarea><button type="button" id="oi-apply-sheet" ' + (this.locked() ? "disabled" : "") + '>표를 입력 행으로 가져오기</button></details>' +
      (this.ocrWarnings.length ? '<ul class="oi-warnings">' + this.ocrWarnings.map(warning => "<li>" + esc(warning) + "</li>").join("") + "</ul>" : "") +
      (this.rawOCR ? '<details><summary>인식 원문과 대조</summary><pre class="oi-raw">' + esc(this.rawOCR) + "</pre></details>" : "") +
      '<div class="oi-table-scroll"><table class="oi-draft-table"><caption>확인할 입고 품목</caption><thead><tr><th>물품 연결·품명</th><th>규격·단위</th><th>수량</th><th>단가</th><th>금액</th><th>행</th></tr></thead><tbody>' + editor.lines.map((line, index) => this.purchaseLine(line, index, snapshot)).join("") + '</tbody></table></div><button type="button" id="oi-add-line" ' + (editor.lines.length >= 100 || this.locked() ? "disabled" : "") + '>물품 행 추가</button><p class="oi-purchase-total">확인된 입력 합계 <strong id="oi-draft-total">' + this.draftTotal(editor) + "</strong></p>" + this.input("oi-purchase-notes", "입고 메모", editor.notes, "text", 1000) + '<label class="oi-check"><input id="oi-confirm-purchase" type="checkbox" ' + (this.confirmed ? "checked" : "") + (this.locked() ? " disabled" : "") + '>원본과 품명·규격·수량·단가·날짜를 대조했습니다.</label>' + this.editorActions("purchase", editor.revision) + "</form></section>";
  }
  private purchaseLine(line: DraftLine, index: number, snapshot: OpsSnapshot) {
    const disabled = this.locked() ? " disabled" : "";
    const select = '<label class="oi-sr-only" for="oi-line-item-' + line.key + '">' + (index + 1) + '행 기존 물품 연결</label><select id="oi-line-item-' + line.key + '" data-line="' + line.key + '" data-line-field="itemId"' + disabled + '><option value="">새 물품으로 등록</option>' + snapshot.items.map(item => '<option value="' + esc(item.id) + '" ' + (item.id === line.itemId ? "selected" : "") + ">" + esc(item.data.name + " · " + item.data.spec) + "</option>").join("") + "</select>";
    const field = (name: keyof DraftLine, label: string, type = "text", extra = "") => '<label class="oi-sr-only" for="oi-line-' + name + "-" + line.key + '">' + (index + 1) + "행 " + label + '</label><input id="oi-line-' + name + "-" + line.key + '" data-line="' + line.key + '" data-line-field="' + name + '" type="' + type + '" value="' + esc(line[name]) + '" ' + extra + disabled + (line.itemId && ["name", "spec", "unit"].includes(name) ? " readonly" : "") + ">";
    const value = Number(line.quantity) * Number(line.unitPrice), valid = line.quantity.trim() && line.unitPrice.trim() && Number.isSafeInteger(value) && value >= 0;
    return '<tr data-oi-line="' + line.key + '"><td>' + select + field("name", "물품명", "text", 'maxlength="120" required') + (!line.itemId ? '<label>구분<select data-line="' + line.key + '" data-line-field="kind"' + disabled + '><option value="consumable" ' + (line.kind === "consumable" ? "selected" : "") + '>소모품</option><option value="loan" ' + (line.kind === "loan" ? "selected" : "") + '>대여품</option></select></label>' : "") + '</td><td>' + field("spec", "규격", "text", 'maxlength="120"') + field("unit", "단위", "text", 'maxlength="20" required') + (!line.itemId ? field("location", "보관 위치", "text", 'maxlength="120" placeholder="보관 위치"') : "") + '</td><td>' + field("quantity", "수량", "number", 'min="1" max="1000000" step="1" required') + '</td><td>' + field("unitPrice", "단가", "number", 'min="0" max="10000000000" step="1" required') + '</td><td data-line-total="' + line.key + '">' + (valid ? won(value) : "확인 필요") + '</td><td><button type="button" data-remove-line="' + line.key + '" ' + (this.locked() ? "disabled" : "") + ">삭제</button></td></tr>";
  }
  private draftTotal(editor: PurchaseEditor) { const totals = editor.lines.map(line => line.quantity.trim() && line.unitPrice.trim() ? Number(line.quantity) * Number(line.unitPrice) : NaN); const total = totals.reduce((sum, value) => sum + value, 0); return totals.length && totals.every(value => Number.isSafeInteger(value) && value >= 0) && Number.isSafeInteger(total) ? won(total) : "수량·단가 확인 필요"; }
  private movementForm(editor: MovementEditor, snapshot: OpsSnapshot) {
    const data = editor.data;
    return '<section class="oi-editor" aria-label="물품 이동 수정"><h2>' + (editor.revision ? "배부·반납 기록 수정" : "배부·반납·재고 정정") + '</h2><form id="oi-movement-form">' + this.cameraView() + '<div class="oi-qr-input"><label>물품 QR 식별값<input id="oi-product-qr" placeholder="hwasun:item:식별번호" autocomplete="off" ' + (this.locked() ? "disabled" : "") + '></label><button type="button" id="oi-use-qr" ' + (this.locked() ? "disabled" : "") + '>물품 찾기</button></div><div class="oi-grid">' + this.input("oi-movement-date", "처리일", data.date, "date", 10, "required") + '<label>물품<select id="oi-movement-itemId" required ' + (this.locked() ? "disabled" : "") + '><option value="">물품 선택</option>' + snapshot.items.map(item => '<option value="' + esc(item.id) + '" ' + (item.id === data.itemId ? "selected" : "") + ">" + esc(item.data.name + " · 재고 " + stockQuantity(snapshot, item.id) + item.data.unit) + "</option>").join("") + '</select></label><label>처리 구분<select id="oi-movement-kind" ' + (this.locked() ? "disabled" : "") + ">" + Object.entries(movementNames).map(([value, label]) => '<option value="' + value + '" ' + (data.kind === value ? "selected" : "") + ">" + label + "</option>").join("") + '</select></label><label>교육생<select id="oi-movement-learnerId" ' + (data.kind === "adjust" ? "" : "required ") + '' + (this.locked() ? "disabled" : "") + '><option value="">' + (data.kind === "adjust" ? "재고 정정 · 교육생 미지정" : "배부·반납 교육생 선택") + '</option>' + snapshot.learners.filter(learner => data.kind === "return" || learner.data.status === "active" || editor.revision > 0 && learner.id === data.learnerId).map(learner => '<option value="' + esc(learner.id) + '" ' + (learner.id === data.learnerId ? "selected" : "") + ">" + esc(learner.data.name + " · " + learner.data.institutionNumber) + "</option>").join("") + "</select></label>" + this.input("oi-movement-quantity", data.kind === "adjust" ? "증감 수량 · 감소는 음수" : "수량", data.quantity, "number", 12, 'min="' + (data.kind === "adjust" ? "-1000000" : "1") + '" max="1000000" step="1" required') + this.input("oi-movement-reason", "처리·정정 사유", data.reason, "text", 1000, "required") + '</div><p>재고 부족, 대여 수량을 넘는 반납, 다른 프로젝트 교육생 연결은 서버에서 거절합니다. 교육생 QR은 아직 발급하지 않습니다.</p>' + this.editorActions("movement", editor.revision) + "</form></section>";
  }
  private itemTable(snapshot: OpsSnapshot) { const list = this.items(snapshot); return '<div class="oi-table-scroll"><table><caption>재고·물품 ' + list.length + '종</caption><thead><tr><th>인쇄</th><th>물품명·규격</th><th>구분</th><th>현재·최소 재고</th><th>미반납</th><th>위치</th><th>상태</th><th>수정</th></tr></thead><tbody>' + (list.length ? list.map(item => '<tr><td><label class="oi-check"><input type="checkbox" data-oi-label="' + esc(item.id) + '" ' + (this.labels.has(item.id) ? "checked" : "") + '><span class="oi-sr-only">' + esc(item.data.name) + ' 인쇄 선택</span></label></td><th scope="row">' + esc(item.data.name) + '<small>' + esc(item.data.spec || "규격 미입력") + '</small><code>' + esc(item.id) + '</code></th><td>' + (item.data.kind === "loan" ? "대여품" : "소모품") + '</td><td>' + stockQuantity(snapshot, item.id) + " / " + item.data.minimumQuantity + " " + esc(item.data.unit) + '</td><td>' + (item.data.kind === "loan" ? itemLoanBalance(snapshot, item.id) : "해당 없음") + '</td><td>' + esc(item.data.location) + '</td><td>' + (item.data.active ? "사용" : "보관 이력") + '</td><td><button data-edit-item="' + esc(item.id) + '" ' + (this.locked() ? "disabled" : "") + ">수정</button></td></tr>").join("") : '<tr><td colspan="8" class="oi-empty">조건에 맞는 등록 물품이 없습니다. 입고 또는 물품 등록으로 실제 자료를 추가하세요.</td></tr>') + "</tbody></table></div>"; }
  private purchaseTable(snapshot: OpsSnapshot) {
    const items = new Map(snapshot.items.map(item => [item.id, item.data])), visible = new Set(this.items(snapshot).map(item => item.id));
    const lines = snapshot.purchases.flatMap(purchase => purchase.data.lines.filter(line => visible.has(line.itemId)).map(line => { const item = items.get(line.itemId); return '<tr><td>' + esc(purchase.data.date) + '</td><td>' + esc(purchase.data.vendor) + '</td><th scope="row">' + esc(item?.name || line.itemId) + '<small>' + esc(item?.spec) + '</small></th><td>' + line.quantity + " " + esc(item?.unit) + '</td><td>' + won(line.unitPrice) + '</td><td>' + won(line.quantity * line.unitPrice) + '</td><td>' + sourceNames[purchase.data.documentType] + (purchase.data.evidenceId ? "<small>보호 증빙 연결</small>" : "<small>원본 미연결</small>") + '</td><td><button data-edit-purchase="' + esc(purchase.id) + '" ' + (this.locked() ? "disabled" : "") + ">수정</button></td></tr>"; }));
    return '<div class="oi-table-scroll"><table><caption>입고·구매 내역</caption><thead><tr><th>날짜</th><th>거래처</th><th>제품·규격</th><th>수량</th><th>단가</th><th>금액</th><th>증빙</th><th>수정</th></tr></thead><tbody>' + (lines.length ? lines.join("") : '<tr><td colspan="8" class="oi-empty">조건에 맞는 입고 기록이 없습니다.</td></tr>') + "</tbody></table></div>";
  }
  private movementTable(snapshot: OpsSnapshot) { const items = new Map(snapshot.items.map(item => [item.id, item.data])), learners = new Map(snapshot.learners.map(learner => [learner.id, learner.data])), visible = new Set(this.items(snapshot).map(item => item.id)); const rows = snapshot.movements.filter(row => visible.has(row.data.itemId)); return '<div class="oi-table-scroll"><table><caption>물품 배부·반납·정정 이력</caption><thead><tr><th>날짜</th><th>물품</th><th>처리</th><th>교육생</th><th>수량</th><th>사유</th><th>수정</th></tr></thead><tbody>' + (rows.length ? rows.map(row => '<tr><td>' + esc(row.data.date) + '</td><th scope="row">' + esc(items.get(row.data.itemId)?.name || row.data.itemId) + '</th><td>' + movementNames[row.data.kind] + '</td><td>' + esc(row.data.learnerId ? learners.get(row.data.learnerId)?.name || "연결 교육생" : "공용 처리") + '</td><td>' + row.data.quantity + '</td><td>' + esc(row.data.reason) + '</td><td><button data-edit-movement="' + esc(row.id) + '" ' + (this.locked() ? "disabled" : "") + ">수정</button></td></tr>").join("") : '<tr><td colspan="7" class="oi-empty">조건에 맞는 배부·반납 기록이 없습니다.</td></tr>') + "</tbody></table></div>"; }
  private newLine(draft?: ReceiptDraftLine, snapshot = this.port.state().snapshot): DraftLine {
    const matches = draft && snapshot ? snapshot.items.filter(item => item.data.name === draft.name && item.data.spec === draft.spec && item.data.unit === draft.unit) : [];
    const item = matches.length === 1 ? matches[0] : null;
    return { key: crypto.randomUUID(), proposedId: crypto.randomUUID(), itemId: item?.id || "", name: draft?.name || "", spec: draft?.spec || "", unit: draft?.unit || "개", quantity: draft?.quantity == null ? "" : String(draft.quantity), unitPrice: draft?.unitPrice == null ? "" : String(draft.unitPrice), kind: item?.data.kind || "consumable", location: item?.data.location || "", raw: draft?.raw || "" };
  }
  private newPurchase(): PurchaseEditor { return { id: crypto.randomUUID(), revision: 0, date: today(), vendor: "", documentType: "manual", evidenceId: null, evidenceOperationId: crypto.randomUUID(), reference: "", notes: "", lines: [this.newLine()] }; }
  private safeReplace() { if (!this.item && !this.purchase && !this.movement) return true; return !this.locked() && window.confirm("현재 작성 중인 입력을 닫고 다른 작업을 시작할까요? 저장되지 않은 내용은 버립니다."); }
  private start(kind: "item" | "purchase" | "movement", id?: string) {
    if (!this.ready() || this.locked() || !this.safeReplace()) return;
    const snapshot = this.port.state().snapshot!;
    this.item = null; this.purchase = null; this.movement = null; this.file = null; this.rawOCR = ""; this.sheetText = ""; this.ocrWarnings = []; this.confirmed = false;
    if (kind === "item") { const row = snapshot.items.find(row => row.id === id); this.item = row ? { id: row.id, revision: row.revision, data: structuredClone(row.data) } : { id: crypto.randomUUID(), revision: 0, data: { name: "", spec: "", unit: "개", kind: "consumable", location: "", minimumQuantity: 0, active: true, notes: "" } }; }
    if (kind === "movement") { const row = snapshot.movements.find(row => row.id === id); this.movement = row ? { id: row.id, revision: row.revision, data: structuredClone(row.data) } : { id: crypto.randomUUID(), revision: 0, data: { date: today(), itemId: "", learnerId: null, kind: "issue", quantity: 1, reason: "" } }; }
    if (kind === "purchase") { const row = snapshot.purchases.find(row => row.id === id); this.purchase = row ? { ...structuredClone(row.data), id: row.id, revision: row.revision, evidenceOperationId: crypto.randomUUID(), lines: row.data.lines.map(line => { const item = snapshot.items.find(item => item.id === line.itemId); return { ...this.newLine(), itemId: line.itemId, name: item?.data.name || line.itemId, spec: item?.data.spec || "", unit: item?.data.unit || "개", quantity: String(line.quantity), unitPrice: String(line.unitPrice), kind: item?.data.kind || "consumable", location: item?.data.location || "" }; }) } : this.newPurchase(); }
    this.message = ""; this.paint(); this.root?.querySelector<HTMLElement>(".oi-editor h2")?.scrollIntoView({ block: "start" });
  }
  private applyDraft(draft: ReceiptDraft) { if (!this.purchase) return; if (!draft.lines.length || draft.lines.length > 100) throw new Error("인식 결과의 품목을 확인하세요. 한 입고 건은 1~100행입니다."); this.purchase.lines = draft.lines.map(line => this.newLine(line)); this.purchase.date = draft.date; this.purchase.vendor = draft.vendor; this.purchase.reference = draft.reference; this.rawOCR = draft.rawText; this.ocrWarnings = draft.warnings; this.confirmed = false; this.message = "표 초안을 가져왔습니다. 원문과 대조하고 빈 수량·단가를 입력하세요."; this.paint(); }
  private async recognize() {
    if (!this.file || !this.purchase || this.locked()) return;
    const token = this.generation, file = this.file; this.abort?.abort(); this.abort = new AbortController(); this.localBusy = true; this.message = "스캔본을 이 창에서 읽고 있습니다."; this.paint();
    try { const draft = await this.options.ocr.recognize(file, progress => { if (this.current(token)) { this.message = progress.status + " · " + Math.round(progress.progress * 100) + "%"; this.root?.querySelector(".oi-status")?.replaceChildren(document.createTextNode(this.message)); } }, this.abort.signal); if (this.current(token)) this.applyDraft(draft); }
    catch (error) { if (this.current(token)) this.message = error instanceof Error ? error.message : "인식 결과를 확인하지 못했습니다. 표를 직접 입력할 수 있습니다."; }
    finally { if (this.current(token)) { this.localBusy = false; this.abort = null; this.paint(); } }
  }
  private intent(command: OpsCommand) { const signature = JSON.stringify(command); let id = this.intents.get(signature); if (!id) { id = crypto.randomUUID(); this.intents.set(signature, id); } return id; }
  private async save(command: OpsCommand, token: number) {
    const result = await this.port.execute(command, this.intent(command));
    if (!this.current(token)) return false;
    this.pendingIntent = !result && this.uncertain() ? structuredClone(command) : null;
    return result;
  }
  private completePurchase() { this.purchase = null; this.file = null; this.rawOCR = ""; this.sheetText = ""; this.ocrWarnings = []; this.confirmed = false; this.tab = "purchases"; this.message = "입고·원장 저장을 서버에서 확인했습니다."; }
  private async retryPending() {
    if (!this.pendingIntent || this.busy()) return;
    const command = structuredClone(this.pendingIntent), token = this.generation; this.localBusy = true; this.paint();
    try {
      if (await this.save(command, token)) {
        if (command.type === "save" && command.entity === "purchase" && this.purchase?.id === command.id) this.completePurchase();
        else if (command.type === "save" && command.entity === "item" && this.item?.id === command.id) { this.item = null; this.message = "물품 정보 저장을 서버에서 확인했습니다."; }
        else if (command.type === "save" && command.entity === "movement" && this.movement?.id === command.id) { this.movement = null; this.message = "물품 이동 저장을 서버에서 확인했습니다."; }
        else this.message = "앞선 물품 저장을 확인했습니다. 원장 새로고침 후 입고 등록을 이어갈 수 있습니다.";
      }
    } finally { if (this.current(token)) { this.localBusy = false; this.paint(); } }
  }
  private async saveItem() {
    if (!this.item || this.busy() || !this.ready()) return;
    const token = this.generation, editor = this.item;
    try { if (!editor.data.name.trim() || !editor.data.unit.trim()) throw new Error("물품명과 단위를 입력하세요."); editor.data.minimumQuantity = number(String(editor.data.minimumQuantity), 0, 1000000); if (await this.save({ type: "save", entity: "item", id: editor.id, expectedRevision: editor.revision, data: structuredClone(editor.data) }, token)) { this.item = null; this.message = "물품 정보 저장을 서버에서 확인했습니다."; } }
    catch (error) { if (this.current(token)) this.message = error instanceof Error ? error.message : "물품 정보를 확인하세요."; }
    if (this.current(token)) this.paint();
  }
  private async saveMovement() {
    if (!this.movement || this.busy() || !this.ready()) return;
    const token = this.generation, editor = this.movement;
    try { const data = structuredClone(editor.data); if (!validDate(data.date) || !uuid(data.itemId) || !Number.isSafeInteger(data.quantity) || data.quantity === 0 || Math.abs(data.quantity) > 1000000 || data.kind !== "adjust" && data.quantity < 1 || !data.reason.trim() || data.kind !== "adjust" && !data.learnerId) throw new Error("물품·날짜·수량과 처리 사유를 확인하세요."); if (await this.save({ type: "save", entity: "movement", id: editor.id, expectedRevision: editor.revision, data }, token)) { this.movement = null; this.message = "배부·반납·정정 기록 저장을 서버에서 확인했습니다."; } }
    catch (error) { if (this.current(token)) this.message = error instanceof Error ? error.message : "물품 이동 정보를 확인하세요."; }
    if (this.current(token)) this.paint();
  }
  private async savePurchase() {
    if (!this.purchase || this.busy() || !this.ready()) return;
    const token = this.generation, editor = this.purchase;
    try {
      if (this.pendingIntent) {
        const pending = structuredClone(this.pendingIntent);
        this.localBusy = true; this.paint();
        if (!await this.save(pending, token)) return;
        if (pending.type === "save" && pending.entity === "purchase" && pending.id === editor.id) { this.completePurchase(); return; }
        if (!this.ready()) { this.message = "저장 응답은 확인했습니다. 원장을 새로 조회한 뒤 입고 등록을 이어가세요."; return; }
      }
      if (!this.confirmed || !validDate(editor.date) || !editor.lines.length || editor.lines.length > 100) throw new Error("입고일과 1~100개 품목을 원본과 대조한 뒤 확인란을 선택하세요.");
      const validated = editor.lines.map(line => { if (!line.name.trim() || !line.unit.trim() || line.itemId && !uuid(line.itemId)) throw new Error("품명·단위·기존 물품 연결을 확인하세요."); return { line, quantity: number(line.quantity, 1, 1000000), unitPrice: number(line.unitPrice, 0, 10000000000) }; });
      const total = validated.reduce((sum, row) => sum + row.quantity * row.unitPrice, 0); if (!Number.isSafeInteger(total)) throw new Error("입고 합계 금액의 범위를 확인하세요.");
      this.localBusy = true; this.message = "입고 정보와 원본 등록을 확인하고 있습니다."; this.paint();
      if (this.file && !editor.evidenceId && this.evidenceEnabled()) { if (!this.options.uploadEvidence) throw new Error("원본 보호 보관 연결이 준비되지 않았습니다. 파일을 빼고 수기 근거로 등록하거나 연결 후 다시 진행하세요."); const id = await this.options.uploadEvidence(this.file, editor.evidenceOperationId); if (!this.current(token)) return; if (!uuid(id)) throw new Error("원본 보관 결과를 확인하지 못했습니다."); editor.evidenceId = id; }
      const identityOf = (line: DraftLine) => JSON.stringify([line.name.trim(), line.spec, line.unit.trim(), line.kind, line.location]);
      // A prior attempt may have acknowledged A before a later B lost its ACK.
      // Rebuild the identity map from those linked rows before processing A again.
      const newItems = new Map<string, string>(validated.filter(row => !!row.line.itemId).map(row => [identityOf(row.line), row.line.itemId]));
      for (const row of validated) {
        if (!this.current(token)) return;
        if (!row.line.itemId) {
          const identity = identityOf(row.line);
          const existing = this.port.state().snapshot?.items.find(item => item.id === row.line.proposedId);
          const itemId = newItems.get(identity) || existing?.id || row.line.proposedId;
          if (!existing && !newItems.has(identity)) { const data: OpsItem = { name: row.line.name.trim(), spec: row.line.spec, unit: row.line.unit.trim(), kind: row.line.kind, location: row.line.location, minimumQuantity: 0, active: true, notes: "" }; if (!await this.save({ type: "save", entity: "item", id: itemId, expectedRevision: 0, data }, token)) { this.message = "물품 등록 결과를 확인한 뒤 같은 입력으로 다시 진행하세요. 확인된 물품은 다시 만들지 않습니다."; return; } }
          row.line.itemId = itemId; newItems.set(identity, itemId);
        }
      }
      const data: OpsPurchase = { date: editor.date, vendor: editor.vendor, documentType: editor.documentType, evidenceId: editor.evidenceId, reference: editor.reference, notes: editor.notes, lines: validated.map(row => ({ itemId: row.line.itemId, quantity: row.quantity, unitPrice: row.unitPrice })) };
      if (await this.save({ type: "save", entity: "purchase", id: editor.id, expectedRevision: editor.revision, data }, token)) this.completePurchase();
    } catch (error) { if (this.current(token)) this.message = error instanceof Error ? error.message : "입고 자료를 확인하세요."; }
    finally { if (this.current(token)) { this.localBusy = false; this.paint(); } }
  }
  private rebase(kind: string) {
    const snapshot = this.port.state().snapshot; if (!snapshot || this.locked()) return;
    const editor = kind === "item" ? this.item : kind === "movement" ? this.movement : this.purchase;
    const row = kind === "item" ? snapshot.items.find(row => row.id === editor?.id) : kind === "movement" ? snapshot.movements.find(row => row.id === editor?.id) : snapshot.purchases.find(row => row.id === editor?.id);
    if (!editor || !row) return;
    if (window.confirm("현재 서버 버전 " + row.revision + "을 기준으로 지금 입력을 다시 저장할까요? 다른 운영자의 변경과 현재 입력을 대조한 뒤 진행하세요.")) { editor.revision = row.revision; this.message = "입력은 유지하고 기준 버전만 갱신했습니다. 내용을 대조한 뒤 저장하세요."; this.paint(); }
  }
  private bind() {
    const root = this.root; if (!root) return;
    root.querySelector<HTMLButtonElement>("#oi-refresh")?.addEventListener("click", () => { void this.port.refresh(); });
    root.querySelector<HTMLButtonElement>("#oi-retry-pending")?.addEventListener("click", () => { void this.retryPending(); });
    root.querySelector<HTMLButtonElement>("#oi-new-item")?.addEventListener("click", () => this.start("item"));
    root.querySelector<HTMLButtonElement>("#oi-new-purchase")?.addEventListener("click", () => this.start("purchase"));
    root.querySelector<HTMLButtonElement>("#oi-new-movement")?.addEventListener("click", () => this.start("movement"));
    root.querySelectorAll<HTMLButtonElement>("[data-oi-tab]").forEach(button => { button.onclick = () => { this.tab = button.dataset.oiTab as typeof this.tab; this.paint(); }; });
    root.querySelectorAll<HTMLButtonElement>("[data-edit-item],[data-edit-purchase],[data-edit-movement]").forEach(button => { button.onclick = () => { const kind = button.dataset.editItem ? "item" : button.dataset.editPurchase ? "purchase" : "movement"; this.start(kind, button.dataset.editItem || button.dataset.editPurchase || button.dataset.editMovement); }; });
    root.querySelectorAll<HTMLButtonElement>("[data-oi-cancel]").forEach(button => { button.onclick = () => { if (this.locked() || !window.confirm("현재 입력을 닫을까요? 아직 저장하지 않은 내용은 버립니다.")) return; const kind = button.dataset.oiCancel; if (kind === "item") this.item = null; if (kind === "movement") this.movement = null; if (kind === "purchase") { this.purchase = null; this.file = null; this.rawOCR = ""; this.sheetText = ""; this.ocrWarnings = []; this.confirmed = false; } this.paint(); }; });
    root.querySelectorAll<HTMLButtonElement>("[data-oi-rebase]").forEach(button => { button.onclick = () => this.rebase(button.dataset.oiRebase!); });
    root.querySelector<HTMLInputElement>("#oi-search")?.addEventListener("input", event => { this.search = (event.target as HTMLInputElement).value; this.paint(); });
    root.querySelectorAll<HTMLInputElement>("[data-oi-label]").forEach(input => { input.onchange = () => { if (input.checked) this.labels.add(input.dataset.oiLabel!); else this.labels.delete(input.dataset.oiLabel!); }; });
    root.querySelector<HTMLButtonElement>("#oi-print")?.addEventListener("click", () => { void this.printLabels(); });
    root.querySelector<HTMLButtonElement>("#oi-export")?.addEventListener("click", () => { const snapshot = this.port.state().snapshot; if (snapshot) this.download(inventoryCSV(snapshot), "물품입고-" + today() + ".csv", "text/csv;charset=utf-8"); });
    root.querySelector<HTMLButtonElement>("#oi-camera-start")?.addEventListener("click", () => { void this.startCamera(); });
    root.querySelector<HTMLButtonElement>("#oi-camera-stop")?.addEventListener("click", () => { this.stopCamera(); this.message = "상품 QR 카메라를 닫았습니다."; this.paint(); });
    root.querySelector<HTMLFormElement>("#oi-item-form")?.addEventListener("submit", event => { event.preventDefault(); void this.saveItem(); });
    root.querySelector<HTMLFormElement>("#oi-purchase-form")?.addEventListener("submit", event => { event.preventDefault(); void this.savePurchase(); });
    root.querySelector<HTMLFormElement>("#oi-movement-form")?.addEventListener("submit", event => { event.preventDefault(); void this.saveMovement(); });
    for (const kind of ["item", "purchase", "movement"] as const) root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[id^="oi-' + kind + '-"]').forEach(input => {
      input.addEventListener("input", () => { if (this.locked()) return; const key = input.id.slice(("oi-" + kind + "-").length); if (kind === "item" && this.item) { const data = this.item.data as unknown as Record<string, unknown>; if (key in data) data[key] = key === "active" ? input.value === "true" : key === "minimumQuantity" ? Number(input.value) : input.value; } if (kind === "purchase" && this.purchase && key in this.purchase) { (this.purchase as unknown as Record<string, unknown>)[key] = input.value; this.confirmed = false; const check = root.querySelector<HTMLInputElement>("#oi-confirm-purchase"); if (check) check.checked = false; } if (kind === "movement" && this.movement) { const data = this.movement.data as unknown as Record<string, unknown>; if (key in data) data[key] = key === "quantity" ? Number(input.value) : key === "learnerId" ? input.value || null : input.value; if (key === "kind") this.paint(); } });
    });
    root.querySelector<HTMLInputElement>("#oi-receipt-file")?.addEventListener("change", event => { const input = event.target as HTMLInputElement, file = input.files?.[0]; input.value = ""; if (!file || this.locked()) return; if (file.size < 1 || file.size > 20 * 1024 * 1024 || !/\.(png|jpe?g|webp|pdf)$/i.test(file.name)) { this.message = "20MB 이내의 PNG·JPG·WebP·PDF 파일을 선택하세요."; this.paint(); return; } this.file = file; if (this.purchase) { this.purchase.evidenceId = null; this.purchase.evidenceOperationId = crypto.randomUUID(); if (this.purchase.documentType === "manual") this.purchase.documentType = "receipt"; } this.confirmed = false; this.paint(); });
    root.querySelector<HTMLButtonElement>("#oi-remove-file")?.addEventListener("click", () => { if (!this.locked()) { this.file = null; this.rawOCR = ""; this.ocrWarnings = []; this.confirmed = false; this.paint(); } });
    root.querySelector<HTMLButtonElement>("#oi-run-ocr")?.addEventListener("click", () => { void this.recognize(); });
    root.querySelector<HTMLTextAreaElement>("#oi-sheet-text")?.addEventListener("input", event => { this.sheetText = (event.target as HTMLTextAreaElement).value; });
    root.querySelector<HTMLButtonElement>("#oi-apply-sheet")?.addEventListener("click", () => { try { this.applyDraft(parseInventorySheet(this.sheetText)); } catch (error) { this.message = error instanceof Error ? error.message : "표를 확인하세요."; this.paint(); } });
    root.querySelector<HTMLButtonElement>("#oi-add-line")?.addEventListener("click", () => { if (this.purchase && !this.locked() && this.purchase.lines.length < 100) { this.purchase.lines.push(this.newLine()); this.confirmed = false; this.paint(); } });
    root.querySelectorAll<HTMLButtonElement>("[data-remove-line]").forEach(button => { button.onclick = () => { if (this.purchase && !this.locked()) { this.purchase.lines = this.purchase.lines.filter(line => line.key !== button.dataset.removeLine); this.confirmed = false; this.paint(); } }; });
    root.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-line-field]").forEach(input => { input.addEventListener("input", () => { if (!this.purchase || this.locked()) return; const line = this.purchase.lines.find(line => line.key === input.dataset.line); if (!line) return; const field = input.dataset.lineField as keyof DraftLine; (line as unknown as Record<string, string>)[field] = input.value; this.confirmed = false; const check = root.querySelector<HTMLInputElement>("#oi-confirm-purchase"); if (check) check.checked = false; if (field === "itemId") { const item = this.port.state().snapshot?.items.find(item => item.id === input.value); if (item) { line.name = item.data.name; line.spec = item.data.spec; line.unit = item.data.unit; line.kind = item.data.kind; line.location = item.data.location; } this.paint(); } else { const sum = root.querySelector<HTMLElement>('[data-line-total="' + line.key + '"]'); if (sum) { const value = Number(line.quantity) * Number(line.unitPrice); sum.textContent = line.quantity.trim() && line.unitPrice.trim() && Number.isSafeInteger(value) && value >= 0 ? won(value) : "확인 필요"; } const total = root.querySelector("#oi-draft-total"); if (total) total.textContent = this.draftTotal(this.purchase); } }); });
    root.querySelector<HTMLInputElement>("#oi-confirm-purchase")?.addEventListener("change", event => { this.confirmed = (event.target as HTMLInputElement).checked; });
    root.querySelector<HTMLButtonElement>("#oi-use-qr")?.addEventListener("click", () => { const value = root.querySelector<HTMLInputElement>("#oi-product-qr")?.value || "", id = parseInventoryQR(value); if (this.movement && id && this.port.state().snapshot?.items.some(item => item.id === id)) { this.movement.data.itemId = id; this.message = "물품 식별값과 현재 프로젝트의 물품을 연결했습니다."; } else this.message = "현재 프로젝트에 등록된 물품 QR 식별값을 확인하세요."; this.paint(); });
  }
  private download(value: string, filename: string, mime: string) { const url = URL.createObjectURL(new Blob([value], { type: mime })); this.urls.add(url); const link = document.createElement("a"); link.href = url; link.download = filename; link.click(); setTimeout(() => { URL.revokeObjectURL(url); this.urls.delete(url); }, 1000); }
  private cameraView() { return '<div class="oi-camera-controls"><button type="button" id="oi-camera-start" ' + (this.locked() || this.cameraStarting || this.cameraStream ? "disabled" : "") + '>상품 QR 카메라</button><p class="oi-note">지원되는 모바일 브라우저에서 후면 카메라로 상품 QR을 읽습니다. 카메라 미지원·권한 거절 시 아래 식별값 입력을 이용하세요.</p>' + (this.cameraStream ? '<div class="oi-camera"><video id="oi-camera-video" autoplay muted playsinline aria-label="상품 QR 카메라 화면"></video><button type="button" id="oi-camera-stop">카메라 닫기</button></div>' : "") + "</div>"; }
  private stopCamera() { this.cameraGeneration++; this.cameraStarting = false; if (this.cameraTimer) clearTimeout(this.cameraTimer); this.cameraTimer = null; this.cameraStream?.getTracks().forEach(track => track.stop()); this.cameraStream = null; const video = this.root?.querySelector<HTMLVideoElement>("#oi-camera-video"); if (video) { video.pause(); video.srcObject = null; } }
  private async startCamera() {
    if (!this.ready() || !this.movement || this.locked() || this.cameraStream || this.cameraStarting) return;
    type Detector = { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> };
    const Constructor = (globalThis as unknown as { BarcodeDetector?: new (options: { formats: string[] }) => Detector }).BarcodeDetector;
    if (!Constructor || !navigator.mediaDevices?.getUserMedia) { this.message = "이 브라우저는 QR 카메라 인식을 지원하지 않습니다. QR 식별값을 아래에 입력하세요."; this.paint(); return; }
    this.stopCamera(); const cameraToken = this.cameraGeneration, token = this.generation; this.cameraStarting = true; this.message = "상품 QR을 읽을 카메라 권한을 확인합니다."; this.paint();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      if (!this.current(token) || cameraToken !== this.cameraGeneration || !this.mounted || document.visibilityState === "hidden") { stream.getTracks().forEach(track => track.stop()); return; }
      this.cameraStream = stream; this.cameraStarting = false; this.message = "상품 QR을 카메라 화면 안에 맞추세요."; this.paint();
      const video = this.root?.querySelector<HTMLVideoElement>("#oi-camera-video"); if (!video) { this.stopCamera(); return; }
      video.srcObject = stream; await video.play();
      const detector = new Constructor({ formats: ["qr_code"] });
      const detect = async () => {
        if (!this.current(token) || cameraToken !== this.cameraGeneration || !this.cameraStream || !this.mounted || document.visibilityState === "hidden") return;
        try {
          const currentVideo = this.root?.querySelector<HTMLVideoElement>("#oi-camera-video"); if (!currentVideo) { this.stopCamera(); return; }
          const codes = await detector.detect(currentVideo);
          if (!this.current(token) || cameraToken !== this.cameraGeneration) return;
          for (const code of codes) {
            const id = parseInventoryQR(code.rawValue);
            if (id && this.movement && this.port.state().snapshot?.items.some(item => item.id === id)) { this.movement.data.itemId = id; this.stopCamera(); this.message = "상품 QR과 현재 프로젝트의 물품을 연결했습니다. 수량과 교육생을 확인하세요."; this.paint(); return; }
          }
          this.cameraTimer = setTimeout(() => { void detect(); }, 200);
        } catch { this.stopCamera(); this.message = "카메라 인식을 계속하지 못했습니다. 아래 QR 식별값 입력을 이용하세요."; this.paint(); }
      };
      void detect();
    } catch { if (this.current(token) && cameraToken === this.cameraGeneration) { this.stopCamera(); this.message = "카메라 권한을 받지 못했거나 카메라를 열 수 없습니다. QR 식별값 입력으로 진행할 수 있습니다."; this.paint(); } }
    finally { if (this.current(token) && cameraToken === this.cameraGeneration) this.cameraStarting = false; }
  }
  private closePrint() { this.printRoot?.remove(); this.printRoot = null; document.body.classList.remove("oi-printing"); }
  private async printLabels() {
    const snapshot = this.port.state().snapshot; if (!snapshot || this.busy()) return;
    const selected = this.items(snapshot).filter(item => !this.labels.size || this.labels.has(item.id)); if (!selected.length) { this.message = "인쇄할 물품을 선택하세요."; this.paint(); return; }
    const token = this.generation; this.localBusy = true; this.message = "현재 재고로 물품 QR 인쇄물을 준비합니다."; this.paint();
    try {
      const labels: string[] = [];
      for (const item of selected) { const svg = await QRCode.toString("hwasun:item:" + item.id, { type: "svg", errorCorrectionLevel: "M", margin: 1, width: 150 }); if (!this.current(token)) return; labels.push('<article class="oi-print-label"><div>' + svg.replace(/<\?xml[^>]*\?>/g, "") + '</div><section><h2>' + esc(item.data.name) + '</h2><p>' + esc(item.data.spec) + '</p><strong>현재 재고 ' + stockQuantity(snapshot, item.id) + " " + esc(item.data.unit) + '</strong><p>' + esc(item.data.location) + '</p><small>' + esc(item.id) + "</small></section></article>"); }
      this.closePrint(); const print = document.createElement("section"); print.className = "oi-print-root"; print.innerHTML = '<header><h1>물품 재고·QR 목록</h1><p>출력 기준 ' + esc(today()) + ' · ' + selected.length + '종</p></header><div class="oi-print-labels">' + labels.join("") + '</div><footer>교육생 QR 정보는 포함하지 않습니다. 재고는 출력 이후 변경될 수 있습니다.</footer>'; this.printRoot = print; document.body.append(print); document.body.classList.add("oi-printing"); window.addEventListener("afterprint", () => this.closePrint(), { once: true }); window.print(); this.message = "브라우저 인쇄에서 A4와 PDF 저장을 선택할 수 있습니다.";
    } catch { if (this.current(token)) this.message = "QR 인쇄물을 준비하지 못했습니다. 다시 시도하세요."; this.closePrint(); }
    finally { if (this.current(token)) { this.localBusy = false; this.paint(); } }
  }
}
