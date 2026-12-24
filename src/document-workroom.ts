import { StructuredJournal, type JournalContext } from "./structured-journal";
import type {
  DocumentScope, DocumentRecord, DocumentVersion, DocumentCloudRepository,
} from "./document-cloud-repository";
import { DocumentCloudError } from "./document-cloud-repository";
import { readDocumentFiles, documentLocalLimit, type DocumentImportIssue } from "./document-file-import";

type Editor = {
  export(): Promise<Uint8Array>;
  destroy(): void;
  setReadOnly?(value: boolean): void;
  markSaved?(): Promise<void> | void;
};
/** This window's intake classification, not a server access-control claim. */
export type DocumentImportContext = { bundleId: string; programId?: string; restricted: boolean };
const intakeBundleLabels: Readonly<Record<string, string>> = {
  programs: "프로그램 기준", learners: "교육생 운영", attendance: "출결·이수", contracts: "강사·계약",
  payments: "강의·지급", settlement: "사업·정산", operations: "운영 지원",
};
function copyImportContext(value: DocumentImportContext | undefined): DocumentImportContext | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new Error("invalid intake context");
  const properties = Object.getOwnPropertyDescriptors(value);
  if (Object.keys(properties).some(key => !["bundleId", "programId", "restricted"].includes(key)) || Object.values(properties).some(property => !Object.hasOwn(property, "value"))) throw new Error("invalid intake context");
  const bundleId: unknown = properties.bundleId?.value, programId: unknown = properties.programId?.value, restricted: unknown = properties.restricted?.value;
  if (typeof bundleId !== "string" || !Object.hasOwn(intakeBundleLabels, bundleId) || typeof restricted !== "boolean" || programId !== undefined && (typeof programId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(programId))) throw new Error("invalid intake context");
  return Object.freeze({ bundleId, ...(typeof programId === "string" ? { programId } : {}), restricted });
}
type OpenDocument = {
  key: string; filename: string; mime: string; bytes: Uint8Array;
  original: Uint8Array; record?: DocumentRecord; version?: DocumentVersion;
  loadedRevision?: number;
  dirty: boolean; local: boolean;
  intakeContext?: DocumentImportContext;
};
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
const sameScope = (a: DocumentScope | null, b: DocumentScope | null) => !!a && !!b && a.userId === b.userId && a.projectId === b.projectId;
const sizeLabel = (n: number) => n < 1024 * 1024 ? `${Math.ceil(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
const dateLabel = (s: string) => new Intl.DateTimeFormat("ko-KR", {timeZone:"Asia/Seoul",dateStyle:"short",timeStyle:"short"}).format(new Date(s));
const documentPages = new Set(["교육일지 작업실", "공동 교육일지 DEV"]);
export const isDocumentPage = (page: string) => documentPages.has(page);

/** Actual files only. Local files live in this tab's memory; shared bytes are private Storage objects. */
export class DocumentWorkroom {
  private scope: DocumentScope | null = null;
  private verified = false;
  private role = "";
  private generation = 0;
  private editEpoch = 0;
  private editorGeneration = 0;
  private editorAbort: AbortController | null = null;
  private records: DocumentRecord[] = [];
  private locals = new Map<string, OpenDocument>();
  private opened: OpenDocument | null = null;
  private versions: DocumentVersion[] = [];
  private editor: Editor | null = null;
  private editorMountedReadOnly = false;
  private root: HTMLElement | null = null;
  private busy = false;
  private engineLoading = false;
  private message = "실제 문서를 올려 시작하세요. 예시 문서는 자동으로 생성하지 않습니다.";
  private resultMessage = "";
  private uncertain = false;
  private importIssues: DocumentImportIssue[] = [];
  private removeImportEvents: (() => void) | null = null;
  private clearImportDrag: (() => void) | null = null;

  private readonly journal: StructuredJournal | null;
  constructor(
    private readonly repository: DocumentCloudRepository | null,
    private readonly accessLost: () => void = () => {},
    private readonly navigate: (page: string) => void | Promise<void> = () => {},
    journalContext?: () => JournalContext,
  ) { this.journal = journalContext ? new StructuredJournal(journalContext) : null; }
  refreshJournalContext() { this.journal?.refreshContext(); }
  get mounted() { return !!this.root?.isConnected; }
  get canImportFiles() { return this.mounted && !this.root?.hidden && !this.busy && !this.engineLoading; }
  get hasPendingWork() { return !!(this.opened?.dirty || this.locals.size || this.busy || this.journal?.hasPendingWork); }
  get canWrite() { return this.verified && ["coordinator", "developer"].includes(this.role); }
  private get canEdit() { return !!this.opened && (this.opened.local || this.canWrite && this.opened.loadedRevision === this.opened.record?.revision); }

  /** Receive actual files from the intake screen only after this workroom is mounted. */
  async importFiles(files: readonly File[], context?: DocumentImportContext): Promise<boolean> {
    if (!this.canImportFiles || !files.length) return false;
    let intakeContext: DocumentImportContext | undefined;
    try { intakeContext = copyImportContext(context); }
    catch { this.say("자료 연결 정보를 확인하지 못했습니다. 자료 등록함에서 분류를 다시 확인해 주세요."); return false; }
    return this.openLocalFiles(files, intakeContext, true);
  }

  connect(scope: DocumentScope, role: string) {
    if (this.scope && !sameScope(this.scope, scope)) this.disconnect();
    this.scope = {...scope}; this.role = role; this.verified = true;
    if (this.root) this.root.hidden = false;
    if (this.editor && this.editorMountedReadOnly && this.canEdit) {
      // PDF form layers are created at mount time; a verified role upgrade needs a fresh layer.
      this.editorGeneration++; this.editorAbort?.abort(); this.editorAbort = null;
      this.editor.destroy(); this.editor = null; this.engineLoading = false;
      this.root?.querySelector("#document-canvas")?.replaceChildren();
      void this.startEditor();
    } else this.editor?.setReadOnly?.(!this.canEdit);
    const canvas = this.root?.querySelector<HTMLElement>("#document-canvas");
    if (canvas) canvas.inert = this.busy;
    this.update();
  }
  suspend() {
    if (this.busy) { this.uncertain = true; this.message = "진행 중인 문서 요청의 결과를 다시 확인해야 합니다. 수정본을 다운로드하고 보관함을 새로고침해 주세요."; }
    this.busy = false;
    this.generation++; this.repository?.invalidate(); this.verified = false;
    this.resetDropzone();
    // Keep unsaved edits hidden during a fresh membership check. No new operations can start.
    if (this.scope && this.root) this.root.hidden = true;
  }
  disconnect(forceDiscard = false) {
    this.journal?.clear();
    const keepLocal = !forceDiscard && !this.scope && [...this.locals.values()].every(d => !d.record);
    if (keepLocal && this.locals.size) {
      // First sign-in must not discard the file the user opened before authenticating.
      this.generation++; this.repository?.invalidate(); this.verified = false; this.role = ""; this.records = [];
      this.importIssues = []; this.resetDropzone();
      this.message = "개인 문서는 이 창에 유지했습니다. 공동 보관함은 로그인 후 확인하세요.";
      this.freeze(false); return;
    }
    const localOpen = keepLocal && this.opened?.local ? this.opened : null;
    this.editorGeneration++; this.editorAbort?.abort(); this.editorAbort = null;
    this.generation++; this.repository?.invalidate(); this.editor?.destroy(); this.editor = null;
    this.scope = null; this.verified = false; this.role = ""; this.records = [];
    if (!keepLocal) this.locals.clear();
    this.opened = localOpen; this.versions = []; this.busy = false;
    this.engineLoading = false; this.uncertain = false;
    this.importIssues = []; this.resetDropzone();
    this.message = "계정·프로젝트 변경으로 열었던 문서를 닫았습니다. 다시 로그인해 보관함을 확인하세요.";
    if (this.root) { this.root.hidden = false; this.render(); if (this.opened) void this.startEditor(); }
  }
  private legacyOnly = false;
  mount(container: HTMLElement, legacyOnly = false) {
    this.legacyOnly = legacyOnly;
    if (this.root === container) { this.update(); return; }
    this.root = container; this.render();
    if (this.opened) void this.startEditor();
  }
  /** Navigation captures the actual edited bytes before the iframe is removed. */
  async leave(): Promise<boolean> {
    delete document.body.dataset.sjPrint;
    if (this.busy || this.engineLoading) { this.say("문서 요청이 끝난 뒤 화면을 이동해 주세요."); return false; }
    if (this.opened?.dirty && this.editor) {
      const token = this.generation;
      try {
        this.freeze(true);
        const bytes = await this.editor.export();
        if (token !== this.generation) return false;
        this.opened.bytes = bytes;
      } catch { this.say("편집 내용을 보존하지 못해 화면 이동을 멈췄습니다. 문서 다운로드를 다시 시도해 주세요."); return false; }
      finally { if (token === this.generation) this.freeze(false); }
    }
    this.editor?.destroy(); this.editor = null; this.root = null;
    this.removeImportEvents?.(); this.removeImportEvents = null;
    this.editorGeneration++; this.editorAbort?.abort(); this.editorAbort = null;
    return true;
  }
  private say(message: string, result = false) {
    this.message = message;
    this.resultMessage = result ? message : "";
    this.update();
  }
  private freeze(value: boolean) {
    this.busy = value;
    const canvas = this.root?.querySelector<HTMLElement>("#document-canvas");
    if (canvas) canvas.inert = value;
    this.update();
  }
  private render() {
    if (!this.root) return;
    this.removeImportEvents?.(); this.removeImportEvents = null;
    this.root.innerHTML = `${this.journal && !this.legacyOnly ? '<section id="structured-journal"></section><details class="document-raw-files" hidden><summary>기존 HWP·HWPX·PDF 문서 열기·보관함</summary>' : ""}<div class="document-toolbar"><div><p class="eyebrow">DOCUMENT WORKROOM</p><h1>교육일지 작업실</h1><p>원본 문서를 열고, 문서 안에서 수정하고, 수정본을 보관합니다.</p></div><label class="document-open primary">문서 열기<input id="document-upload" type="file" accept=".hwp,.hwpx,.pdf" multiple aria-label="실제 문서 열기"></label></div>
      <p class="document-storage-note">HWP · HWPX · PDF / 파일당 최대 20 MB · 이 창의 개인 문서 합계 100 MB. 여러 파일을 한 번에 선택하거나 보관함에 끌어 놓으세요. <strong>문서 열기는 이 창의 메모리에서 처리</strong>합니다. 공동 보관함에 저장하려면 로그인과 프로젝트 참여 권한이 필요합니다. 다운로드하지 않은 개인 문서는 창을 닫으면 사라집니다.</p>
      <p id="document-notice" class="callout" role="status" aria-live="polite" tabindex="-1"></p>
      <div id="document-import-report"></div>
      <div class="document-layout"><aside class="document-library" aria-label="문서 보관함"><div class="document-list-header"><h2>실제 문서 보관함</h2><button id="document-refresh">새로고침</button></div><div id="document-dropzone" class="document-dropzone" data-document-import-zone tabindex="0" role="region" aria-label="문서 파일 추가" aria-describedby="document-drop-help"><label class="document-open primary document-library-open">문서 열기<input id="document-library-upload" type="file" accept=".hwp,.hwpx,.pdf" multiple aria-label="보관함에서 실제 문서 열기"></label><p id="document-drop-help">파일을 여기에 끌어 놓거나<br>여러 파일을 선택하세요.</p><small>HWP · HWPX · PDF / 파일당 20 MB</small></div><div id="document-library-status"></div><div id="document-list"></div></aside>
      <section class="document-editor" aria-label="선택한 문서 편집기"><div id="document-selected"></div><div class="document-actions"><button id="document-save" class="primary">공동 보관함에 저장</button><button id="document-download">수정본 다운로드</button><button id="document-original">원본 다운로드</button></div><p id="document-save-status"></p><div id="document-canvas"></div><details class="document-history"><summary>저장 이력 · 원본</summary><div id="document-history"></div></details></section></div>
      <details class="document-support"><summary>지원 범위와 파일 보관 안내</summary><p>HWP·HWPX: 문서 안의 글과 표·서식을 편집합니다. 한컴과 같은 결과를 보장하지 않으므로 복잡한 서식·수식·글꼴은 다운로드 후 한글에서 확인하세요. 암호·배포용 문서 등 지원하지 않는 파일은 원본을 보존하고 열기 실패를 알립니다.</p><p>PDF: 입력 가능한 양식과 글상자·그리기 등의 주석을 수정해 PDF로 저장합니다. 원래 인쇄된 본문 글자를 지우거나 바꾸는 기능은 제공하지 않습니다. HWP를 PDF로 자동 변환하지 않습니다.</p><p>공동 보관함은 현재 프로젝트 참여자에게만 열립니다. 원본과 이전 버전은 덮어쓰지 않습니다. 다른 사람이 먼저 저장하면 충돌을 알리고 내 수정본 다운로드를 유지합니다. 개인 문서가 자동으로 클라우드에 올라가지는 않습니다.</p></details>${this.journal && !this.legacyOnly ? "</details>" : ""}`;
    const journalHost = this.root.querySelector<HTMLElement>("#structured-journal"); if (journalHost) this.journal?.mount(journalHost);
    this.root.querySelectorAll<HTMLInputElement>("#document-upload,#document-library-upload").forEach(input => { input.onchange = event => {
      const input = event.target as HTMLInputElement;
      const files = Array.from(input.files ?? []); input.value = "";
      if (files.length) void this.openLocalFiles(files);
    }; });
    this.installImportEvents();
    this.root.querySelector<HTMLButtonElement>("#document-refresh")!.onclick = () => void this.refresh();
    this.root.querySelector<HTMLButtonElement>("#document-save")!.onclick = () => void this.save();
    this.root.querySelector<HTMLButtonElement>("#document-download")!.onclick = () => void this.download(false);
    this.root.querySelector<HTMLButtonElement>("#document-original")!.onclick = () => void this.download(true);
    this.update();
  }
  private update() {
    if (!this.root?.isConnected) return;
    const notice = this.root.querySelector<HTMLElement>("#document-notice")!;
    notice.dataset.statusToast = this.resultMessage === this.message ? "" : "inline";
    if (notice.textContent !== this.message) notice.textContent = this.message;
    this.root.querySelector("#document-import-report")!.innerHTML = this.importIssues.length ? `<details class="document-import-issues" open><summary>추가하지 못한 파일 ${this.importIssues.length}개</summary><ul>${this.importIssues.map(issue => `<li><strong>${esc(issue.filename)}</strong> — ${esc(issue.reason)}</li>`).join("")}</ul></details>` : "";
    this.root.querySelector("#document-library-status")!.innerHTML = this.verified
      ? `<p>공동 보관함 · ${this.canWrite ? "편집·저장 가능" : "열람 권한"}</p>`
      : `<p>공동 보관함은 로그인 후 확인할 수 있습니다.</p><a href="?view=account" data-go="내 계정">로그인 · 프로젝트 선택</a>`;
    const localRows = [...this.locals.values()].map(d => `<button type="button" data-local-document="${esc(d.key)}" aria-pressed="${this.opened?.key === d.key}"><strong>${esc(d.filename)}</strong><small>${d.intakeContext?.restricted ? "제한 자료 · 이 창에서만 보관" : "이 창에서 연 문서 · 공동 저장 전"}</small></button>`).join("");
    const remoteRows = this.verified ? this.records.map(d => `<button type="button" data-shared-document="${esc(d.id)}" aria-pressed="${this.opened?.record?.id === d.id}"><strong>${esc(d.filename)}</strong><small>버전 ${d.revision} · ${sizeLabel(d.size)}<br>${esc(dateLabel(d.updatedAt))}</small></button>`).join("") : "";
    this.root.querySelector("#document-list")!.innerHTML = localRows + remoteRows || `<div class="document-empty"><p>등록된 문서가 없습니다.</p><p>‘문서 열기’로 여러 파일을 선택하거나 위 영역에 끌어 놓으세요.</p></div>`;
    this.root.querySelectorAll<HTMLButtonElement>("[data-local-document]").forEach(b => { b.disabled = this.busy || this.engineLoading; b.onclick = () => void this.selectLocal(b.dataset.localDocument!); });
    this.root.querySelectorAll<HTMLButtonElement>("[data-shared-document]").forEach(b => { b.disabled = this.busy || this.engineLoading; b.onclick = () => void this.openShared(b.dataset.sharedDocument!); });
    const selected = this.root.querySelector("#document-selected")!;
    selected.innerHTML = this.opened ? `<h2>${esc(this.opened.filename)}</h2><p>${this.opened.local ? "이 창의 개인 문서" : `공동 문서 · 버전 ${this.opened.version?.version ?? this.opened.record?.revision}`}${this.opened.dirty ? " · 저장하지 않은 수정 있음" : ""}</p>` : `<div class="document-empty"><h2>문서를 선택하세요</h2><p>왼쪽 보관함의 실제 문서를 선택하면 이곳에 원본 양식이 열립니다.</p></div>`;
    const intake = this.opened?.intakeContext;
    if (intake) selected.innerHTML += `<aside id="document-intake-context" class="callout" data-restricted="${intake.restricted}"><p>자료 묶음: ${esc(intakeBundleLabels[intake.bundleId])}${intake.programId ? `<br>연결할 원본 프로그램 ID: ${esc(intake.programId)}` : ""}</p><p>분류·연결 정보는 이 창의 준비 정보이며 공동 보관함에 저장되지 않습니다.</p>${intake.restricted ? "<p>개인·제한 자료로 분류되어 이 경로의 공동 저장을 막았습니다. 현재 공동 보관함은 프로젝트 참여자에게 공유됩니다. 원본·수정본을 내려받아 제한된 운영 저장소에 보관하세요.</p>" : ""}</aside>`;
    const disabled = this.busy || this.engineLoading;
    this.root.querySelectorAll<HTMLInputElement>("#document-upload,#document-library-upload").forEach(input => { input.disabled = disabled; });
    this.root.querySelector("#document-dropzone")!.setAttribute("aria-disabled", String(disabled));
    this.root.querySelector<HTMLButtonElement>("#document-refresh")!.disabled = disabled || !this.verified;
    this.root.querySelector<HTMLButtonElement>("#document-save")!.disabled = disabled || !this.opened || !!intake?.restricted || !this.canWrite || !this.editor || !this.canEdit || this.uncertain || (!this.opened.local && !this.opened.dirty);
    this.root.querySelector<HTMLButtonElement>("#document-download")!.disabled = disabled || !this.opened || !this.editor;
    this.root.querySelector<HTMLButtonElement>("#document-original")!.disabled = disabled || !this.opened;
    this.root.querySelector("#document-save-status")!.textContent = this.engineLoading ? "문서 편집기를 준비하고 있습니다…" : this.busy ? "문서 요청을 처리하고 있습니다…" : intake?.restricted ? "제한 자료의 공동 저장은 제공하지 않습니다. 원본·수정본 다운로드는 사용할 수 있습니다." : this.opened ? this.opened.local ? "공동 저장 전입니다. 수정본을 다운로드하거나 로그인 후 공동 보관함에 저장하세요." : this.canEdit ? "공동 저장 버튼을 눌러 수정본을 새 버전으로 보관하세요." : "이 버전은 열람 중입니다. 최신 버전과 편집 권한을 확인해 주세요." : "";
    this.root.querySelector("#document-history")!.innerHTML = this.versions.length ? this.versions.map(v => `<button data-document-version="${esc(v.id)}" ${disabled ? "disabled" : ""}>${v.version === 1 ? "원본" : `버전 ${v.version}`} · ${esc(dateLabel(v.createdAt))}</button>`).join("") : "공동 보관함에 저장하면 원본과 수정 이력이 표시됩니다.";
    this.root.querySelectorAll<HTMLButtonElement>("[data-document-version]").forEach(b => { b.onclick = () => { if (this.opened?.record) void this.openShared(this.opened.record.id, b.dataset.documentVersion); }; });
    this.root.querySelectorAll<HTMLAnchorElement>("a[data-go]").forEach(a => { a.onclick = e => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); void this.navigate(a.dataset.go || "내 계정"); }; });
  }
  async refresh() {
    if (!this.scope || !this.verified || !this.repository || this.busy) return;
    const scope = {...this.scope}, token = this.generation;
    try {
      const records = await this.repository.list(scope);
      if (token !== this.generation || !this.verified || !sameScope(scope, this.scope)) return;
      this.records = records;
      this.say(records.length ? "공동 문서 목록을 확인했습니다. 열어 둔 편집 내용은 바꾸지 않았습니다." : "공동 보관함에 실제 문서가 없습니다. 문서를 연 뒤 공동 보관함에 저장하세요.");
    } catch (error) { if (token === this.generation) this.failure(error); }
  }
  private preserveSharedWorkingCopy() {
    const doc = this.opened;
    if (doc && !doc.local && doc.dirty) {
      const copy = {...doc,key:crypto.randomUUID(),local:true};
      this.locals.set(copy.key,copy);
    }
  }
  private async keepCurrent(preserveSharedCopy = true) {
    if (!this.opened?.dirty || !this.editor) return true;
    const doc = this.opened, editor = this.editor, token = this.generation;
    try {
      const bytes = await editor.export();
      if (token !== this.generation || this.opened !== doc) return false;
      doc.bytes = bytes;
      if (preserveSharedCopy) this.preserveSharedWorkingCopy();
      return true;
    }
    catch { if (token === this.generation) this.say("열린 문서의 편집 내용을 보존하지 못했습니다. 다운로드를 먼저 확인해 주세요."); return false; }
  }
  private resetDropzone() {
    this.clearImportDrag?.();
    this.root?.querySelector("#document-dropzone")?.removeAttribute("data-drag-active");
  }
  private installImportEvents() {
    const root = this.root!, zone = root.querySelector<HTMLElement>("#document-dropzone")!;
    const area = root.querySelector<HTMLElement>(".document-library")!;
    let depth = 0;
    const clear = () => { depth = 0; zone.removeAttribute("data-drag-active"); };
    this.clearImportDrag = clear;
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");
    const inside = (event: DragEvent) => event.composedPath().includes(area);
    const receive = (event: DragEvent) => {
      if (!root.isConnected || root.hidden) return;
      if (event.type === "dragleave") { if (inside(event) && --depth <= 0) clear(); return; }
      if (!inside(event) || !hasFiles(event)) { if (event.type === "drop") clear(); return; }
      // The PDF viewer has document-level drop handlers. Own only this explicit host import zone.
      event.preventDefault(); event.stopImmediatePropagation();
      if (event.type === "dragenter") { depth++; zone.dataset.dragActive = "true"; }
      if (event.type === "dragover" && event.dataTransfer) event.dataTransfer.dropEffect = this.busy || this.engineLoading ? "none" : "copy";
      if (event.type === "drop") {
        const files = Array.from(event.dataTransfer?.files ?? []); clear();
        if (this.busy || this.engineLoading) { this.say("문서 요청이 끝난 뒤 파일을 추가해 주세요."); return; }
        if (files.length) void this.openLocalFiles(files);
      }
    };
    const events = ["dragenter", "dragover", "dragleave", "drop"] as const;
    events.forEach(name => window.addEventListener(name, receive, true));
    window.addEventListener("dragend", clear, true);
    zone.onkeydown = event => {
      if (event.target !== zone || !["Enter", " "].includes(event.key)) return;
      event.preventDefault();
      if (!this.busy && !this.engineLoading) root.querySelector<HTMLInputElement>("#document-library-upload")!.click();
    };
    this.removeImportEvents = () => { events.forEach(name => window.removeEventListener(name, receive, true)); window.removeEventListener("dragend", clear, true); clear(); if (this.clearImportDrag === clear) this.clearImportDrag = null; };
  }
  private async openLocalFiles(files: readonly File[], intakeContext?: DocumentImportContext, requireAll = false): Promise<boolean> {
    if (!this.mounted || this.root?.hidden || this.busy || this.engineLoading || !files.length) return false;
    this.freeze(true); const token = this.generation, root = this.root;
    const current = () => token === this.generation && this.root === root && !!root?.isConnected;
    try {
      if (!await this.keepCurrent(false)) return false;
      if (!current()) return false;
      this.importIssues = []; this.say(`선택한 문서 ${files.length}개를 읽고 있습니다…`);
      const sharedCopy = this.opened && !this.opened.local && this.opened.dirty ? Math.max(this.opened.bytes.byteLength,this.opened.original.byteLength) : 0;
      const used = [...this.locals.values()].reduce((sum, doc) => sum + Math.max(doc.bytes.byteLength,doc.original.byteLength),sharedCopy);
      const result = await readDocumentFiles(files, documentLocalLimit - used, current);
      if (!result || !current()) return false;
      this.importIssues = result.issues;
      if (requireAll && result.issues.length) {
        this.say("자료 묶음의 일부 파일을 추가할 수 없어 전체 전달을 멈췄습니다. 아래 사유를 확인하고 자료 등록함에서 다시 선택하세요. 이미 열어 둔 문서는 유지했습니다.");
        return false;
      }
      const documents = result.accepted.map(file => ({...file,key:crypto.randomUUID(),original:file.bytes.slice(),dirty:false,local:true,...(intakeContext ? {intakeContext} : {})} satisfies OpenDocument));
      if (documents.length) this.preserveSharedWorkingCopy();
      documents.forEach(doc => this.locals.set(doc.key,doc));
      if (documents.length) this.replace(documents[0]);
      this.say(documents.length ? `문서 ${documents.length}개를 이 창에 추가했습니다.${result.issues.length ? ` 추가하지 못한 파일 ${result.issues.length}개는 아래 사유를 확인하세요.` : ""} 공동 보관함에 저장하기 전에는 다른 사람과 공유되지 않습니다.` : "추가할 수 있는 문서가 없습니다. 아래 파일별 사유를 확인하세요.");
      return documents.length > 0;
    } catch { if (token === this.generation) this.say("파일을 읽지 못했습니다. 파일을 다시 선택해 주세요."); return false; }
    finally { if (token === this.generation) this.freeze(false); }
  }
  private async selectLocal(key: string) {
    const doc = this.locals.get(key); if (!doc || this.busy || this.engineLoading || doc === this.opened) return;
    this.freeze(true); const token = this.generation;
    try { if (await this.keepCurrent() && token === this.generation) this.replace(doc); }
    finally { if (token === this.generation) this.freeze(false); }
  }
  private async openShared(id: string, versionId?: string) {
    if (!this.scope || !this.verified || !this.repository || this.busy || this.engineLoading) return;
    this.freeze(true); const scope = {...this.scope}, token = this.generation;
    try {
      if (!await this.keepCurrent()) return;
      const loaded = await this.repository.load(scope, id, versionId);
      const versions = await this.repository.history(scope, id);
      if (token !== this.generation || !this.verified || !sameScope(scope, this.scope)) return;
      const original = loaded.version.version === 1 ? loaded.bytes.slice() : (await this.repository.load(scope, id, loaded.document.originalVersionId)).bytes;
      if (token !== this.generation || !this.verified) return;
      this.replace({key:id,filename:loaded.version.filename,mime:loaded.version.mime,bytes:loaded.bytes,original,record:loaded.document,version:loaded.version,loadedRevision:loaded.version.version,dirty:false,local:false});
      this.versions = versions; this.uncertain = false;
      this.say("공동 보관함의 실제 문서를 열었습니다. 원본은 보존됩니다.", true);
    } catch (error) { if (token === this.generation) this.failure(error); }
    finally { if (token === this.generation) this.freeze(false); }
  }
  private replace(doc: OpenDocument) {
    this.editorGeneration++; this.editorAbort?.abort(); this.editorAbort = null;
    this.editor?.destroy(); this.editor = null;
    this.opened = doc; this.versions = []; this.uncertain = false;
    this.root!.querySelector("#document-canvas")!.replaceChildren();
    void this.startEditor(); this.update();
  }
  private async startEditor() {
    const doc = this.opened, container = this.root?.querySelector<HTMLElement>("#document-canvas");
    if (!doc || !container || this.editor || this.engineLoading) return;
    const token = this.editorGeneration;
    const abort = new AbortController(); this.editorAbort = abort;
    this.engineLoading = true; this.update();
    const changed = () => { if (token !== this.editorGeneration || this.opened !== doc) return; doc.dirty = true; this.editEpoch++; this.update(); };
    try {
      let editor: Editor;
      const readOnly = !this.canEdit;
      this.editorMountedReadOnly = readOnly;
      if (doc.mime === "application/pdf") {
        const module = await import("./document-pdf-engine");
        if (abort.signal.aborted || token !== this.editorGeneration || this.opened !== doc) return;
        editor = await module.mountPdfEditor(container, doc.bytes.slice(), changed, {signal:abort.signal,readOnly});
      } else {
        const module = await import("./document-hangul-engine");
        if (abort.signal.aborted || token !== this.editorGeneration || this.opened !== doc) return;
        editor = await module.mountHangulEditor(container, doc.bytes.slice(), doc.filename, changed, {signal:abort.signal,readOnly});
      }
      if (token !== this.editorGeneration || this.opened !== doc || !container.isConnected) { editor.destroy(); return; }
      this.editor = editor; editor.setReadOnly?.(!this.canEdit);
      container.inert = this.busy;
    } catch {
      if (token === this.editorGeneration) this.say("이 문서를 편집기로 열지 못했습니다. 원본 다운로드는 사용할 수 있습니다. 암호·지원 형식·손상 여부를 확인하고 필요하면 PDF 사본을 직접 준비해 주세요.");
    } finally { if (token === this.editorGeneration) { this.engineLoading = false; this.update(); } }
  }
  private async save() {
    const doc = this.opened;
    if (doc?.intakeContext?.restricted) { this.say("개인·제한 자료의 공동 저장을 막았습니다. 현재 공동 보관함은 프로젝트 참여자에게 공유되므로 원본·수정본을 내려받아 제한된 운영 저장소에 보관하세요."); return; }
    if (!doc || !this.editor || !this.scope || !this.repository || !this.canWrite || !this.canEdit || this.busy || this.uncertain || (!doc.local && !doc.dirty)) return;
    const scope = {...this.scope}, token = this.generation, epoch = this.editEpoch;
    this.freeze(true);
    try {
      const bytes = doc.dirty ? await this.editor.export() : doc.bytes.slice();
      if (token !== this.generation || !this.verified) return;
      doc.bytes = bytes;
      // The first cloud version is always the exact uploaded original, even if edited first.
      let record = doc.record;
      if (!record) {
        record = await this.repository.upload(scope, new File([doc.original.slice().buffer], doc.filename, {type:doc.mime}));
        if (token !== this.generation || !this.verified) return;
        doc.record = record;
      }
      if (doc.dirty || !doc.local) record = await this.repository.save(scope, record.id, record.revision, bytes, doc.filename, doc.mime);
      if (token !== this.generation || !this.verified) return;
      this.locals.delete(doc.key); doc.key = record.id; doc.record = record;
      doc.version = undefined; doc.loadedRevision = record.revision;
      doc.local = false;
      if (epoch === this.editEpoch) { doc.dirty = false; try { await this.editor?.markSaved?.(); } catch { /* Server receipt, rather than editor chrome, defines the saved version. */ } }
      if (token !== this.generation || !this.verified || !sameScope(scope, this.scope)) return;
      this.records = [record, ...this.records.filter(r => r.id !== record!.id)];
      this.say(`공동 보관함에 버전 ${record.revision}을 저장했습니다. 원본과 이전 버전을 보존했습니다.`, true);
      try {
        const versions = await this.repository.history(scope, record.id);
        if (token !== this.generation || !this.verified) return;
        this.versions = versions; doc.version = versions.find(v => v.id === record.currentVersionId);
      } catch (error) {
        if (token === this.generation) {
          if (error instanceof DocumentCloudError && error.code === "access") this.failure(error);
          else this.say(`버전 ${record.revision} 저장은 확인했습니다. 이력 조회는 연결을 확인한 뒤 다시 시도하세요.`);
        }
      }
    } catch (error) { if (token === this.generation) this.failure(error); }
    finally { if (token === this.generation) this.freeze(false); }
  }
  private async download(original: boolean) {
    const doc = this.opened; if (!doc || this.busy || this.engineLoading) return;
    const token = this.generation; this.freeze(true);
    try {
      const bytes = original ? doc.original : doc.dirty ? await this.editor!.export() : doc.bytes;
      if (token !== this.generation) return;
      if (!original) doc.bytes = bytes;
      const url = URL.createObjectURL(new Blob([bytes.slice().buffer], {type:doc.mime}));
      const a = document.createElement("a"); a.href = url; a.download = original ? doc.filename : doc.filename.replace(/(\.[^.]+)$/, "_수정본$1");
      a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.say(original ? "업로드한 원본을 다운로드했습니다." : "현재 수정본을 다운로드했습니다. 공동 보관함 저장은 별도입니다.", true);
    } catch { if (token === this.generation) this.say("문서 다운로드를 준비하지 못했습니다. 원본은 보존되어 있습니다."); }
    finally { if (token === this.generation) this.freeze(false); }
  }
  private failure(error: unknown) {
    if (error instanceof DocumentCloudError) {
      if (error.code === "access") { this.disconnect(); this.accessLost(); return; }
      if (error.code === "conflict") { this.uncertain = true; this.say("다른 사람이 먼저 저장했습니다. 내 수정본을 다운로드한 뒤 왼쪽 문서를 다시 열어 최신 버전을 확인하세요. 기존 버전을 덮어쓰지 않았습니다."); return; }
      if (error.mayHaveCommitted || error.code === "indeterminate") { this.uncertain = true; this.say("저장 응답을 확인하지 못했습니다. 중복 저장을 막기 위해 재저장을 중지했습니다. 수정본을 다운로드하고 새로고침해 보관함과 버전 이력을 확인하세요."); return; }
    }
    this.say("공동 문서 요청을 완료하지 못했습니다. 열린 문서는 보존했습니다. 연결을 확인한 뒤 다시 시도하거나 수정본을 다운로드하세요.");
  }
}
