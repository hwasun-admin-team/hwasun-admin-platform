import { FoundationCloudError, parseFoundationMetadata, type SupabaseFoundationRepository, type FoundationScope, type FoundationMetadata, type FoundationItem, type FoundationSnapshot, type FoundationVersion } from "./foundation-cloud-repository";
import { foundationBundles, foundationBundleById } from "./foundation-catalog";
import { providedProgramSource } from "./foundation-program-source";
import { foundationFileAccept, foundationFileLimit, foundationLocalLimit, inspectFoundationFile } from "./foundation-file-import";
import type { FoundationEntry } from "./foundation-intake";

export type FoundationLibraryRepository = Pick<SupabaseFoundationRepository, "list" | "bootstrap" | "uploadNew" | "uploadRevision" | "download" | "history" | "submit" | "approve" | "grantOperator" | "assignTeacher" | "invalidate">;
type Receipt = { entryId: string; filename: string; sha256: string; metadata: string; operationId: string; state: "ready" | "pending" | "confirmed" | "uncertain"; item?: FoundationItem };
type RevisionDraft = { itemId: string; expectedRevision: number; metadata: FoundationMetadata; file?: File; operationId: string; attempted: boolean; uncertain: boolean; intent?: string };
const esc = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const sameScope = (a: FoundationScope | null, b: FoundationScope) => !!a && a.userId === b.userId && a.projectId === b.projectId;
const uuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const sizeLabel = (bytes: number) => bytes < 1024 * 1024 ? Math.ceil(bytes / 1024) + " KB" : (bytes / 1024 / 1024).toFixed(1) + " MB";
const dateLabel = (value: string) => new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" }).format(new Date(value));
const reviewNames = { draft: "등록 · 제출 전", submitted: "관리자 확인 대기", approved: "자료 확정" };
const kinds: Readonly<Record<FoundationMetadata["documentKind"], string>> = { blankForm: "빈 양식", guideline: "규정·안내", schedule: "계획·일정", ledger: "대장·목록", evidence: "사진·스캔 증빙", personalRecord: "개인별 기록", signedCopy: "서명·작성 완료본" };
const weekdayLabel = (weekday: number) => ["", "월", "화", "수", "목", "금"][weekday] + "요일";
const programLabel = (id?: string) => providedProgramSource.programs.find(program => program.sourceId === id)?.title || (id ? "연결 프로그램 " + id : "프로그램 미지정");
const digest = async (bytes: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes).buffer))).map(value => value.toString(16).padStart(2, "0")).join("");

/** Stable across an intake manifest restore; a retry cannot become a new upload intent. */
async function entryOperation(scope: FoundationScope, entry: FoundationEntry): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${scope.userId}\0${scope.projectId}\0${entry.id}\0${entry.sha256}`)));
  bytes[6] = (bytes[6] & 15) | 80; bytes[8] = (bytes[8] & 63) | 128;
  const value = Array.from(bytes.slice(0, 16)).map(byte => byte.toString(16).padStart(2, "0")).join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

/** Explicitly map intake facts only; local confirmation never becomes server approval. */
export function foundationUploadMetadata(entry: FoundationEntry): FoundationMetadata {
  if (!entry.confirmed || entry.documentKind === "unclassified" || !entry.title.trim()) throw new FoundationCloudError("contract", "자료 종류와 제목을 확인해 주세요.");
  return parseFoundationMetadata({ bundleId: entry.bundleId, title: entry.title, documentKind: entry.documentKind,
    ...(entry.programId ? { programId: entry.programId } : {}), ...(entry.revisionDate ? { revisionDate: entry.revisionDate } : {}),
    ...(entry.appliesFrom ? { appliesFrom: entry.appliesFrom } : {}), ...(entry.appliesTo ? { appliesTo: entry.appliesTo } : {}),
    ...(entry.referenceLocation ? { referenceLocation: entry.referenceLocation } : {}), ...(entry.reviewNote ? { reviewNote: entry.reviewNote } : {}),
    visibility: "operators" });
}

/** Project-scoped private files; only server-confirmed receipts are rendered as saved. */
export class FoundationLibrary {
  private root: HTMLElement | null = null;
  private scope: FoundationScope | null = null;
  private snapshot: FoundationSnapshot | null = null;
  private privateVisible = false;
  private hadVerifiedAccess = false;
  private generation = 0;
  private busy = false;
  private bootstrapAllowed = false;
  private state: "disconnected" | "loading" | "ready" | "not_initialized" | "denied" | "unavailable" = "disconnected";
  private message = "로그인과 프로젝트 참여 권한을 확인한 뒤 보호자료를 이용할 수 있습니다.";
  private refreshPromise: Promise<boolean> | null = null;
  private receipts = new Map<string, Receipt>();
  private selectedItemId = "";
  private versions: FoundationVersion[] = [];
  private revision: RevisionDraft | null = null;
  private search = "";
  private downloadUrls = new Set<string>();

  constructor(private readonly repository: FoundationLibraryRepository | null, private readonly onAccessLost: () => void = () => {}) {}
  get mounted() { return !!this.root?.isConnected; }
  get hasPendingWork() { return this.busy || !!this.revision?.file || [...this.receipts.values()].some(receipt => receipt.state === "pending" || receipt.state === "uncertain"); }
  get canUpload() { return !!this.scope && this.privateVisible && this.state === "ready" && this.snapshot?.role === "operator" && !this.busy; }

  connect(scope: FoundationScope, canBootstrap = false) {
    if (!uuid(scope.userId) || !uuid(scope.projectId)) { this.disconnect(); return; }
    const changed = !sameScope(this.scope, scope);
    if (changed) this.disconnect();
    this.scope = { ...scope }; this.bootstrapAllowed = canBootstrap;
    if (this.mounted && (changed || !this.snapshot || this.state !== "ready")) { this.root!.hidden = false; void this.refresh(); }
  }
  suspend() {
    this.generation++; this.repository?.invalidate(); this.busy = false; this.refreshPromise = null;
    this.snapshot = null; this.privateVisible = false; this.versions = []; this.selectedItemId = ""; this.state = "loading";
    for (const receipt of this.receipts.values()) if (receipt.state === "pending") receipt.state = "uncertain";
    if (this.root) { this.root.replaceChildren(); this.root.hidden = true; }
  }
  disconnect() {
    this.generation++; this.repository?.invalidate(); this.scope = null; this.snapshot = null; this.privateVisible = false; this.hadVerifiedAccess = false; this.bootstrapAllowed = false;
    this.state = "disconnected"; this.busy = false; this.refreshPromise = null; this.receipts.clear();
    this.revision = null; this.versions = []; this.selectedItemId = ""; this.search = "";
    this.downloadUrls.forEach(url => URL.revokeObjectURL(url)); this.downloadUrls.clear();
    this.message = "로그인과 프로젝트 참여 권한을 확인한 뒤 보호자료를 이용할 수 있습니다.";
    if (this.root) this.root.hidden = false;
    this.paint();
  }
  leave(): boolean {
    if (this.busy) { this.message = "보호자료 요청이 끝난 뒤 화면을 이동해 주세요."; this.paint(); return false; }
    this.root = null; return true;
  }
  view() { return `<section id="foundation-library" class="foundation-library" aria-label="보호자료실">${this.content()}</section>`; }
  mount(host: HTMLElement) {
    this.root = host; host.hidden = false; this.paint();
    if (this.scope && (!this.snapshot || this.state !== "ready") && !this.busy) void this.refresh();
  }
  private current(scope: FoundationScope, token: number) { return token === this.generation && sameScope(this.scope, scope); }
  private acceptSnapshot(snapshot: FoundationSnapshot, scope: FoundationScope) {
    if (!["operator", "teacher"].includes(snapshot.role) || snapshot.items.some(item => item.projectId !== scope.projectId) || snapshot.role === "teacher" && snapshot.items.some(item => item.metadata.visibility !== "teaching" || !["programs", "learners", "attendance"].includes(item.metadata.bundleId) || !item.metadata.programId)) throw new FoundationCloudError("contract", "자료 범위를 확인하지 못했습니다.");
    this.snapshot = structuredClone(snapshot); this.privateVisible = true; this.hadVerifiedAccess = true; this.state = "ready";
    if (!snapshot.items.some(item => item.id === this.selectedItemId)) { this.selectedItemId = ""; this.versions = []; }
  }
  private acceptItem(item: FoundationItem, scope: FoundationScope) {
    if (item.projectId !== scope.projectId || !this.snapshot) throw new FoundationCloudError("contract", "자료 범위를 확인하지 못했습니다.");
    this.snapshot.items = [structuredClone(item), ...this.snapshot.items.filter(value => value.id !== item.id)];
  }
  private failure(error: unknown) {
    if (error instanceof FoundationCloudError && error.code === "access") {
      const hadPrivate = this.hadVerifiedAccess || !!this.revision?.file || this.receipts.size > 0;
      this.hadVerifiedAccess = false;
      this.snapshot = null; this.privateVisible = false; this.versions = []; this.selectedItemId = ""; this.revision = null;
      this.receipts.clear(); this.downloadUrls.forEach(url => URL.revokeObjectURL(url)); this.downloadUrls.clear();
      this.generation++; this.repository?.invalidate(); this.busy = false; this.refreshPromise = null;
      this.state = error.reason === "not_initialized" ? "not_initialized" : "denied";
      this.message = this.state === "not_initialized" ? "이 프로젝트의 보호자료실 운영담당자 설정이 아직 없습니다." : "보호자료실 접근 권한이 없습니다. 운영담당자 또는 담당 프로그램 배정을 확인해 주세요.";
      if (hadPrivate && this.state === "denied") this.onAccessLost();
    } else if (error instanceof FoundationCloudError && error.code === "conflict") {
      this.message = "다른 수정이나 처리 결과와 충돌했습니다. 현재 파일과 입력은 유지했습니다. 최신 자료를 불러와 비교한 뒤 다시 진행하세요.";
    } else if (error instanceof FoundationCloudError && error.code === "contract" && !error.mayHaveCommitted) {
      this.message = "파일 정보·자료 분류·날짜·연결 프로그램을 확인해 주세요. 원본과 입력은 유지했습니다.";
    } else {
      this.message = "자료 요청의 결과를 확인하지 못했습니다. 조회 실패를 빈 보관함으로 표시하지 않습니다. 원본과 같은 등록 요청을 유지하고 다시 확인해 주세요.";
      this.state = "unavailable";
    }
    this.paint();
  }
  private async execute(action: (scope: FoundationScope, token: number) => Promise<void>): Promise<boolean> {
    if (!this.repository || !this.scope || this.busy) return false;
    const scope = { ...this.scope }, token = this.generation;
    this.busy = true; this.paint();
    try { await action(scope, token); return this.current(scope, token); }
    catch (error) { if (this.current(scope, token)) this.failure(error); return false; }
    finally { if (this.current(scope, token)) { this.busy = false; this.paint(); } }
  }
  async refresh(): Promise<boolean> {
    if (this.refreshPromise) return this.refreshPromise;
    if (!this.repository || !this.scope || this.busy) return false;
    const pending = this.execute(async (scope, token) => {
      let snapshot: FoundationSnapshot;
      try { snapshot = await this.repository!.list(scope); }
      catch (error) { if (this.current(scope, token)) { this.privateVisible = false; this.snapshot = null; this.versions = []; this.selectedItemId = ""; } throw error; }
      if (!this.current(scope, token)) return;
      this.acceptSnapshot(snapshot, scope);
      this.message = snapshot.role === "teacher" ? "배정된 프로그램에서 확정된 강사 공유 자료를 확인했습니다." : "현재 프로젝트의 보호자료를 확인했습니다. 등록·제출·확정을 구분해 관리합니다.";
    });
    this.refreshPromise = pending;
    void pending.finally(() => { if (this.refreshPromise === pending) this.refreshPromise = null; });
    return pending;
  }
  async uploadBatch(files: File[], entries: FoundationEntry[]): Promise<boolean> {
    if (!this.canUpload || !this.scope || !this.repository || !entries.length || entries.length !== files.length || entries.length > 100 || files.reduce((total, file) => total + file.size, 0) > foundationLocalLimit) return false;
    let allConfirmed = false;
    const result = await this.execute(async (scope, token) => {
      const intents: { key: string; file: File; entry: FoundationEntry; metadata: FoundationMetadata; receipt: Receipt }[] = [];
      // Validate the entire queued batch before reserving or uploading any object.
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i], file = files[i], metadata = foundationUploadMetadata(entry);
        if (file.name !== entry.filename || file.size !== entry.size || file.size < 1 || file.size > foundationFileLimit) throw new FoundationCloudError("contract", "원본 파일을 다시 확인해 주세요.");
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!this.current(scope, token)) return;
        try { inspectFoundationFile(file.name, bytes); } catch { throw new FoundationCloudError("contract", "파일 형식을 확인해 주세요."); }
        if (bytes.byteLength !== file.size || await digest(bytes) !== entry.sha256) throw new FoundationCloudError("contract", "원본 파일을 다시 확인해 주세요.");
        if (!this.current(scope, token)) return;
        const key = entry.id + ":" + entry.sha256, signature = JSON.stringify(metadata);
        let receipt = this.receipts.get(key);
        if (receipt && receipt.metadata !== signature) throw new FoundationCloudError("conflict", "같은 등록 요청의 분류를 변경할 수 없습니다.");
        if (!receipt) {
          receipt = { entryId: entry.id, filename: file.name, sha256: entry.sha256, metadata: signature, operationId: await entryOperation(scope, entry), state: "ready" };
          if (!this.current(scope, token)) return;
        }
        intents.push({ key, file, entry, metadata, receipt });
      }
      intents.forEach(intent => this.receipts.set(intent.key, intent.receipt));
      for (const intent of intents) {
        if (intent.receipt.state === "confirmed") continue;
        intent.receipt.state = "pending"; this.paint();
        try {
          const item = await this.repository!.uploadNew(scope, intent.file, intent.metadata, intent.receipt.operationId);
          if (!this.current(scope, token)) return;
          intent.receipt.state = "confirmed"; intent.receipt.item = structuredClone(item); this.acceptItem(item, scope);
        } catch (error) {
          if (!this.current(scope, token)) return;
          intent.receipt.state = "uncertain";
          this.failure(error); this.paint(); return;
        }
      }
      allConfirmed = intents.every(intent => intent.receipt.state === "confirmed");
      if (allConfirmed) this.message = `${intents.length}개 자료의 원본·분류 정보 등록을 서버에서 확인했습니다. 검토 제출과 관리자 확정은 별도입니다.`;
    });
    return result && allConfirmed;
  }

  private paint() {
    if (!this.mounted) return;
    const active = document.activeElement;
    const focusedId = active instanceof HTMLElement && this.root!.contains(active) ? active.id : "";
    const selection = (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement && !["date", "file", "checkbox"].includes(active.type)) ? [active.selectionStart, active.selectionEnd] : null;
    this.root!.hidden = false; this.root!.setAttribute("aria-busy", String(this.busy)); this.root!.innerHTML = this.content(); this.bind();
    if (focusedId) {
      const next = this.root!.querySelector<HTMLElement>(`#${CSS.escape(focusedId)}`);
      next?.focus({ preventScroll: true });
      if ((next instanceof HTMLInputElement || next instanceof HTMLTextAreaElement) && selection?.[0] !== null && selection?.[1] !== null && selection) next.setSelectionRange(selection[0], selection[1]);
    }
  }
  private content() {
    const snapshot = this.privateVisible ? this.snapshot : null;
    const role = snapshot?.role;
    const list = snapshot?.items.filter(item => `${item.metadata.title} ${item.filename} ${foundationBundleById(item.metadata.bundleId)?.title} ${programLabel(item.metadata.programId)}`.toLocaleLowerCase("ko-KR").includes(this.search.toLocaleLowerCase("ko-KR"))) || [];
    const gate = !this.repository || !this.scope ? '<p class="fl-empty">로그인과 프로젝트 참여를 확인한 뒤 보호자료실을 이용하세요. 공개 둘러보기에서는 보호자료를 불러오지 않습니다.</p>'
      : this.state === "not_initialized" ? `<div class="fl-empty"><p>이 프로젝트의 보호자료실이 아직 준비되지 않았습니다.</p>${this.bootstrapAllowed ? `<button id="foundation-library-bootstrap" ${this.busy ? "disabled" : ""}>최초 운영 관리자 설정</button><p>서버가 프로젝트 관리자와 최초 설정 조건을 확인합니다.</p>` : "<p>프로젝트 관리자에게 최초 운영 설정을 요청하세요.</p>"}</div>`
      : this.state === "denied" ? '<p class="fl-empty">이 계정의 자료실 운영 권한 또는 담당 프로그램 배정이 필요합니다.</p>'
      : !snapshot ? '<p class="fl-empty">보호자료 조회를 확인하는 중이거나 연결 확인이 필요합니다. 확인되지 않은 자료 수는 표시하지 않습니다.</p>' : "";
    return `<header class="fl-heading"><div><p class="eyebrow">FOUNDATION LIBRARY</p><h1>보호자료실</h1><p>원본과 수정 버전을 보관하고, 자료 등록 → 검토 제출 → 전체관리자 확정을 구분합니다.</p></div><button id="foundation-library-refresh" ${this.busy || !this.scope || !this.repository ? "disabled" : ""}>${this.busy ? "확인 중…" : "보관함 새로고침"}</button></header>
      <p id="foundation-library-notice" class="callout" role="status" aria-live="polite">${esc(this.message)}</p>
      <p class="fl-boundary">자료 확정은 실제 출석·강의·이체 완료를 뜻하지 않습니다. 파일과 분류 정보는 서버에서 확인한 담당 범위에 따라 표시합니다.</p>
      ${this.privateVisible && this.receipts.size ? `<section class="fl-receipts" aria-label="일괄 등록 결과"><h2>이번 창의 등록 결과</h2><ul>${[...this.receipts.values()].map(receipt => `<li data-foundation-receipt="${esc(receipt.entryId)}"><strong>${esc(receipt.filename)}</strong><span>${({ ready: "대기", pending: "등록 확인 중", confirmed: "등록 확인됨", uncertain: "결과 확인 필요 · 같은 요청으로 다시 확인" })[receipt.state]}</span></li>`).join("")}</ul><p>확인된 항목은 재시도에서 중복 등록하지 않습니다. 결과 미확인 항목은 같은 요청 번호를 유지합니다.</p></section>` : ""}
      ${gate}${snapshot ? `<div class="fl-list-header"><p>${role === "teacher" ? "담당 강사 · 배정된 교육 공유 자료" : `운영담당자 · 조회한 자료 ${snapshot.items.length}개`}</p><label>자료 찾기<input id="foundation-library-search" type="search" value="${esc(this.search)}" placeholder="제목·파일명·프로그램"></label></div><div class="fl-list">${list.length ? list.map(item => this.itemView(item)).join("") : '<p class="fl-empty">현재 조회 범위에 맞는 자료가 없습니다.</p>'}</div>${this.revision ? this.revisionView(this.revision) : ""}${snapshot.canApprove ? this.managementView() : ""}` : ""}`;
  }
  private itemView(item: FoundationItem) {
    const operator = this.snapshot?.role === "operator", canSubmit = operator && item.reviewState === "draft";
    return `<article class="fl-item" data-foundation-item="${esc(item.id)}"><div class="fl-item-heading"><div><h2>${esc(item.metadata.title)}</h2><p>${esc(item.filename)} · ${sizeLabel(item.size)} · 버전 ${item.revision}</p></div><span class="fl-review-state" data-review-state="${item.reviewState}">${reviewNames[item.reviewState]}</span></div><dl class="fl-facts"><div><dt>자료 묶음</dt><dd>${esc(foundationBundleById(item.metadata.bundleId)?.title || item.metadata.bundleId)}</dd></div><div><dt>연결 프로그램</dt><dd>${esc(programLabel(item.metadata.programId))}</dd></div><div><dt>적용 기간</dt><dd>${esc(item.metadata.appliesFrom || "시작 미확인")} ~ ${esc(item.metadata.appliesTo || "종료 미확인")}</dd></div><div><dt>열람 범위</dt><dd>${item.metadata.visibility === "teaching" ? "담당 프로그램 배정 강사 공유" : "운영담당자만"}</dd></div></dl><div class="fl-item-actions"><button data-fl-current="${esc(item.id)}" ${this.busy ? "disabled" : ""}>현재 파일 내려받기</button>${operator || item.originalVersionId === item.currentVersionId ? `<button data-fl-original="${esc(item.id)}" ${this.busy ? "disabled" : ""}>원본 내려받기</button>` : ""}<button data-fl-history="${esc(item.id)}" ${this.busy ? "disabled" : ""}>버전 이력</button>${operator ? `<button data-fl-revision="${esc(item.id)}" ${this.busy ? "disabled" : ""}>수정본 등록</button>` : ""}${canSubmit ? `<button data-fl-submit="${esc(item.id)}" ${this.busy ? "disabled" : ""}>검토 제출</button>` : ""}${this.snapshot?.canApprove && item.reviewState === "submitted" ? `<button data-fl-approve="${esc(item.id)}" ${this.busy ? "disabled" : ""}>전체관리자 확정</button>` : ""}</div>${this.selectedItemId === item.id ? `<section class="fl-history" aria-label="버전 이력"><h3>보존된 버전</h3>${this.versions.length ? this.versions.map(version => `<button data-fl-version="${esc(version.id)}" ${this.busy ? "disabled" : ""}>버전 ${version.version} · ${esc(version.filename)} · ${esc(dateLabel(version.createdAt))} 내려받기</button>`).join("") : "<p>아직 버전 이력을 확인하지 못했습니다.</p>"}</section>` : ""}</article>`;
  }
  private revisionView(draft: RevisionDraft) {
    const item = this.snapshot?.items.find(value => value.id === draft.itemId);
    if (!item) return "";
    const metadata = draft.metadata;
    const fields = (name: keyof FoundationMetadata, label: string, type = "text", max = 300) => name === "reviewNote" ? `<label>${label}<textarea id="fl-revision-${name}" data-fl-meta="${name}" maxlength="${max}" rows="3" ${this.busy || draft.uncertain ? "disabled" : ""}>${esc(String(metadata[name] || ""))}</textarea></label>` : `<label>${label}<input id="fl-revision-${name}" data-fl-meta="${name}" type="${type}" value="${esc(String(metadata[name] || ""))}" maxlength="${max}" ${name === "title" ? "required" : ""} ${this.busy || draft.uncertain ? "disabled" : ""}></label>`;
    return `<section class="fl-revision" aria-label="수정본 등록"><h2>${esc(item.metadata.title)} · 수정본 등록</h2><p>원본과 이전 버전을 보존합니다. 수정본 등록 후에는 다시 제출·확정해야 합니다. 기준 버전 ${draft.expectedRevision}</p><form id="foundation-library-revision"><label>수정본 파일<input id="foundation-library-revision-file" type="file" accept="${foundationFileAccept}" ${this.busy || draft.uncertain ? "disabled" : ""}></label>${draft.file ? `<p class="fl-picked-file">선택한 파일: ${esc(draft.file.name)} · ${sizeLabel(draft.file.size)}</p>` : ""}${fields("title", "제목")}<div class="fl-form-grid"><label>자료 묶음<select id="fl-revision-bundleId" data-fl-meta="bundleId" ${this.busy || draft.uncertain ? "disabled" : ""}>${foundationBundles.map(bundle => `<option value="${bundle.id}" ${bundle.id === metadata.bundleId ? "selected" : ""}>${esc(bundle.title)}</option>`).join("")}</select></label><label>자료 종류<select id="fl-revision-documentKind" data-fl-meta="documentKind" ${this.busy || draft.uncertain ? "disabled" : ""}>${Object.entries(kinds).map(([value, label]) => `<option value="${value}" ${value === metadata.documentKind ? "selected" : ""}>${label}</option>`).join("")}</select></label>${fields("revisionDate", "발행·개정일", "date")}${fields("appliesFrom", "적용 시작일", "date")}${fields("appliesTo", "적용 종료일", "date")}</div><label>연결 프로그램<select id="fl-revision-programId" data-fl-meta="programId" ${this.busy || draft.uncertain ? "disabled" : ""}><option value="">프로그램 미지정</option>${metadata.programId && !providedProgramSource.programs.some(program => program.sourceId === metadata.programId) ? `<option value="${esc(metadata.programId)}" selected>${esc(metadata.programId)}</option>` : ""}${providedProgramSource.programs.map(program => `<option value="${esc(program.sourceId)}" ${program.sourceId === metadata.programId ? "selected" : ""}>${esc(program.title)} · ${weekdayLabel(program.weekday)}${program.active ? "" : " · 비활성 이력"}</option>`).join("")}</select></label><label>열람 범위<select id="fl-revision-visibility" data-fl-meta="visibility" ${this.busy || draft.uncertain ? "disabled" : ""}><option value="operators" ${metadata.visibility === "operators" ? "selected" : ""}>운영담당자만</option><option value="teaching" ${metadata.visibility === "teaching" ? "selected" : ""} ${["programs", "learners", "attendance"].includes(metadata.bundleId) ? "" : "disabled"}>담당 프로그램 배정 강사 공유 · 교육 자료만</option></select></label>${fields("referenceLocation", "원본 위치 참조", "text", 1000)}${fields("reviewNote", "대조 메모", "text", 1000)}<div class="fl-item-actions"><button type="submit" ${this.busy || !draft.file || draft.uncertain ? "disabled" : ""}>${draft.uncertain ? "저장 결과 확인 필요" : "새 버전으로 등록"}</button><button type="button" id="foundation-library-revision-cancel" ${this.busy || draft.uncertain ? "disabled" : ""}>작성 닫기</button>${draft.uncertain ? '<button type="button" id="foundation-library-revision-retry">같은 요청으로 결과 다시 확인</button>' : ""}${item.revision !== draft.expectedRevision && !draft.uncertain ? '<button type="button" id="foundation-library-revision-rebase">최신 버전 대조 후 다시 등록</button>' : ""}</div></form></section>`;
  }
  private managementView() {
    const enrollment = this.bootstrapAllowed
      ? "프로젝트 관리자 권한도 확인된 전체관리자는 가입 계정 ID로 프로젝트 참여와 자료실 권한을 함께 연결합니다."
      : "프로젝트 참여가 확인된 계정의 자료실 권한을 설정합니다. 신규 참여 연결은 프로젝트 관리자 권한도 있는 전체관리자가 처리합니다.";
    return `<details class="fl-management"><summary>운영담당자·강사 배정 관리</summary><p>확인된 행정망 가입 계정만 추가하세요. 개발자 권한이나 이름만으로 자료실 권한을 부여하지 않습니다.</p><p class="fl-enrollment-note">${enrollment}</p><p>현재 운영담당자 ${this.snapshot!.operators.length}명 · 최종 자료 확정은 서버에서 지정된 전체관리자만 처리합니다.</p><form id="foundation-library-operator"><label>추가할 행정망 가입 계정 ID<input name="userId" required pattern="[0-9a-fA-F-]{36}" placeholder="담당자가 확인한 계정 ID" ${this.busy ? "disabled" : ""}></label><button type="submit" ${this.busy ? "disabled" : ""}>운영담당자로 추가</button></form><form id="foundation-library-teacher"><label>강사 행정망 가입 계정 ID<input name="userId" required pattern="[0-9a-fA-F-]{36}" ${this.busy ? "disabled" : ""}></label><label>배정 프로그램<select name="programId" required ${this.busy ? "disabled" : ""}><option value="">프로그램 선택</option>${providedProgramSource.programs.map(program => `<option value="${esc(program.sourceId)}">${esc(program.title)} · ${weekdayLabel(program.weekday)}</option>`).join("")}</select></label><button type="submit" ${this.busy ? "disabled" : ""}>담당 강사로 배정</button></form></details>`;
  }
  private bind() {
    if (!this.root) return;
    const root = this.root;
    root.querySelector<HTMLButtonElement>("#foundation-library-refresh")!.onclick = () => { void this.refresh(); };
    root.querySelector<HTMLButtonElement>("#foundation-library-bootstrap")?.addEventListener("click", () => {
      if (!this.bootstrapAllowed || this.state !== "not_initialized") return;
      void this.execute(async (scope, token) => { const result = await this.repository!.bootstrap(scope); if (!this.current(scope, token)) return; this.acceptSnapshot(result, scope); this.message = "최초 운영 관리자 설정을 서버에서 확인했습니다."; });
    });
    root.querySelector<HTMLInputElement>("#foundation-library-search")?.addEventListener("input", event => { this.search = (event.target as HTMLInputElement).value; this.paint(); });
    root.querySelectorAll<HTMLButtonElement>("[data-fl-current],[data-fl-original],[data-fl-version]").forEach(button => { button.onclick = () => {
      const item = this.snapshot?.items.find(value => value.id === (button.dataset.flCurrent || button.dataset.flOriginal || this.selectedItemId));
      if (item) void this.download(item.id, button.dataset.flOriginal ? item.originalVersionId : button.dataset.flVersion);
    }; });
    root.querySelectorAll<HTMLButtonElement>("[data-fl-history]").forEach(button => { button.onclick = () => { void this.execute(async (scope, token) => { const versions = await this.repository!.history(scope, button.dataset.flHistory!); if (!this.current(scope, token)) return; this.selectedItemId = button.dataset.flHistory!; this.versions = structuredClone(versions); this.message = "원본과 보존된 수정 버전을 확인했습니다."; }); }; });
    root.querySelectorAll<HTMLButtonElement>("[data-fl-revision]").forEach(button => { button.onclick = () => { if (this.busy || this.snapshot?.role !== "operator") return; const item = this.snapshot.items.find(value => value.id === button.dataset.flRevision); if (!item) return; if (this.revision?.itemId === item.id) { this.paint(); return; } if (this.revision?.file && !confirm("작성 중인 수정본 입력을 닫고 다른 자료를 선택할까요?")) return; this.revision = { itemId: item.id, expectedRevision: item.revision, metadata: structuredClone(item.metadata), operationId: crypto.randomUUID(), attempted: false, uncertain: false }; this.paint(); }; });
    root.querySelectorAll<HTMLButtonElement>("[data-fl-submit],[data-fl-approve]").forEach(button => { button.onclick = () => {
      const approve = !!button.dataset.flApprove, item = this.snapshot?.items.find(value => value.id === (button.dataset.flSubmit || button.dataset.flApprove));
      if (!item || this.snapshot?.role !== "operator" || approve && !this.snapshot.canApprove || !approve && item.reviewState !== "draft") return;
      void this.execute(async (scope, token) => { const result = approve ? await this.repository!.approve(scope, item.id, item.revision) : await this.repository!.submit(scope, item.id, item.revision); if (!this.current(scope, token)) return; this.acceptItem(result, scope); this.message = approve ? "현재 버전의 자료 확정을 서버에서 확인했습니다. 실제 출석·강의·지급 완료와는 별개입니다." : "현재 버전을 전체관리자 확인 대상으로 제출했습니다."; });
    }; });
    root.querySelector<HTMLInputElement>("#foundation-library-revision-file")?.addEventListener("change", event => { if (!this.revision || this.busy || this.revision.uncertain) return; this.revision.file = (event.target as HTMLInputElement).files?.[0]; this.revision.operationId = crypto.randomUUID(); this.revision.attempted = false; this.revision.intent = undefined; this.paint(); });
    root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("[data-fl-meta]").forEach(input => { input.oninput = () => {
      if (!this.revision || this.busy || this.revision.uncertain) return;
      const key = input.dataset.flMeta as keyof FoundationMetadata;
      if (!["title", "bundleId", "documentKind", "revisionDate", "appliesFrom", "appliesTo", "programId", "visibility", "referenceLocation", "reviewNote"].includes(key)) return;
      (this.revision.metadata as unknown as Record<string, unknown>)[key] = input.value;
      if (key === "programId") {
        delete this.revision.metadata.academicYear; delete this.revision.metadata.semester;
      }
      if (key === "bundleId" && !["programs", "learners", "attendance"].includes(input.value)) {
        this.revision.metadata.visibility = "operators";
        const visibility = root.querySelector<HTMLSelectElement>("#fl-revision-visibility");
        if (visibility) { visibility.value = "operators"; visibility.querySelector<HTMLOptionElement>('option[value="teaching"]')!.disabled = true; }
      } else if (key === "bundleId") {
        const option = root.querySelector<HTMLOptionElement>('#fl-revision-visibility option[value="teaching"]'); if (option) option.disabled = false;
      }
      this.revision.operationId = crypto.randomUUID(); this.revision.attempted = false; this.revision.intent = undefined;
    }; });
    root.querySelector<HTMLFormElement>("#foundation-library-revision")?.addEventListener("submit", event => { event.preventDefault(); void this.saveRevision(); });
    root.querySelector<HTMLButtonElement>("#foundation-library-revision-retry")?.addEventListener("click", () => { void this.saveRevision(true); });
    root.querySelector<HTMLButtonElement>("#foundation-library-revision-cancel")?.addEventListener("click", () => { if (this.busy) return; if (this.revision?.file && !confirm("선택한 수정본 파일과 입력을 이 창에서 닫을까요? 원본 파일은 바꾸지 않습니다.")) return; this.revision = null; this.paint(); });
    root.querySelector<HTMLButtonElement>("#foundation-library-revision-rebase")?.addEventListener("click", () => { const draft = this.revision, item = this.snapshot?.items.find(value => value.id === draft?.itemId); if (!draft || !item || this.busy || draft.uncertain) return; draft.expectedRevision = item.revision; draft.operationId = crypto.randomUUID(); draft.attempted = false; draft.intent = undefined; this.message = "최신 버전을 기준으로 선택한 수정본과 입력을 유지했습니다. 내용을 비교한 뒤 새 버전으로 등록하세요."; this.paint(); });
    root.querySelector<HTMLFormElement>("#foundation-library-operator")?.addEventListener("submit", event => { event.preventDefault(); const userId = String(new FormData(event.currentTarget as HTMLFormElement).get("userId") || "").trim(); if (!this.snapshot?.canApprove || !uuid(userId)) return; void this.execute(async (scope, token) => { await this.repository!.grantOperator(scope, userId, false); if (!this.current(scope, token)) return; const snapshot = await this.repository!.list(scope); if (!this.current(scope, token)) return; this.acceptSnapshot(snapshot, scope); this.message = "프로젝트 참여와 운영담당자 등록을 서버에서 확인했습니다. 최종 확정 권한은 추가하지 않았습니다."; }); });
    root.querySelector<HTMLFormElement>("#foundation-library-teacher")?.addEventListener("submit", event => { event.preventDefault(); const data = new FormData(event.currentTarget as HTMLFormElement), userId = String(data.get("userId") || "").trim(), programId = String(data.get("programId") || ""); if (!this.snapshot?.canApprove || !uuid(userId) || !providedProgramSource.programs.some(program => program.sourceId === programId)) return; void this.execute(async (scope, token) => { await this.repository!.assignTeacher(scope, userId, programId); if (!this.current(scope, token)) return; this.message = "담당 프로그램 배정을 서버에서 확인했습니다. 해당 강사는 배정된 프로그램의 강사 공유 교육 자료만 이용합니다."; }); });
  }
  private async download(itemId: string, versionId?: string) {
    await this.execute(async (scope, token) => {
      const result = await this.repository!.download(scope, itemId, versionId);
      if (!this.current(scope, token)) return;
      const url = URL.createObjectURL(new Blob([new Uint8Array(result.bytes).buffer], { type: result.version.mime })); this.downloadUrls.add(url);
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = result.version.filename; anchor.click();
      setTimeout(() => { URL.revokeObjectURL(url); this.downloadUrls.delete(url); }, 1000);
      this.message = `버전 ${result.version.version}의 원본 파일 다운로드를 준비했습니다.`;
    });
  }
  private async saveRevision(retry = false) {
    const draft = this.revision;
    if (!draft?.file || !this.canUpload || draft.uncertain && !retry) return;
    await this.execute(async (scope, token) => {
      const metadata = parseFoundationMetadata(draft.metadata), file = draft.file!;
      const signature = JSON.stringify({ filename: file.name, size: file.size, expectedRevision: draft.expectedRevision, metadata });
      if (draft.attempted && draft.intent !== signature) throw new FoundationCloudError("conflict", "기존 등록 요청을 먼저 확인해 주세요.");
      draft.attempted = true; draft.intent = signature;
      try {
        const item = await this.repository!.uploadRevision(scope, draft.itemId, draft.expectedRevision, file, metadata, draft.operationId);
        if (!this.current(scope, token)) return;
        this.acceptItem(item, scope); this.revision = null; this.versions = []; this.selectedItemId = "";
        this.message = `버전 ${item.revision}의 원본·분류 등록을 서버에서 확인했습니다. 검토 제출과 관리자 확정은 다시 진행하세요.`;
      } catch (error) {
        if (this.current(scope, token)) draft.uncertain = !(error instanceof FoundationCloudError && ["conflict", "contract", "access"].includes(error.code) && !error.mayHaveCommitted);
        throw error;
      }
    });
  }
}
