import { foundationBundles, foundationBundleById, type FoundationBundleId } from "./foundation-catalog";
import { providedProgramSource } from "./foundation-program-source";
import { parseProgramSource, compareProgramSources, type FoundationProgramSource } from "./foundation-programs";
import { foundationFileLimit as documentFileLimit, foundationLocalLimit as documentLocalLimit, foundationFileAccept, readFoundationFiles, foundationFilePreview } from "./foundation-file-import";

export type FoundationDocumentKind = "unclassified" | "blankForm" | "guideline" | "schedule" | "ledger" | "evidence" | "personalRecord" | "signedCopy";
export type FoundationReviewState = "unconfirmed" | "needsReview" | "selfNoted";
export type FoundationEntry = {
  id: string; filename: string; size: number; sha256: string;
  bundleId: FoundationBundleId; programId: string; title: string; documentKind: FoundationDocumentKind;
  revisionDate: string; appliesFrom: string; appliesTo: string; referenceLocation: string;
  reviewState: FoundationReviewState; reviewNote: string; noPersonalData: boolean;
  confirmed: boolean; handedOff: boolean; registered?: boolean;
};
export type FoundationDocumentContext = { bundleId: string; programId?: string; restricted: boolean };
export type FoundationIntakeHooks = {
  openDocuments(files: File[], context: FoundationDocumentContext): Promise<boolean>;
  navigate(page: string): void;
  saveDocuments?(files: File[], entries: FoundationEntry[]): Promise<boolean>;
};
export type FoundationCommonFields = Pick<FoundationEntry, "documentKind" | "revisionDate" | "appliesFrom" | "appliesTo" | "referenceLocation" | "noPersonalData">;
type BulkFields = FoundationCommonFields;
const kindNames: Record<FoundationDocumentKind, string> = {
  unclassified: "종류 선택 필요", blankForm: "빈 양식", guideline: "규정·안내", schedule: "계획·일정", ledger: "대장·목록", evidence: "사진·스캔 증빙", personalRecord: "개인별 기록", signedCopy: "서명·작성 완료본",
};
const reviewNames: Record<FoundationReviewState, string> = {
  unconfirmed: "미확인", needsReview: "담당자 대조 필요", selfNoted: "자가 대조 메모",
};
const entryLimit = 100, manifestLimit = 512 * 1024;
const esc = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const text = (value: unknown, max: number, required = false): value is string => typeof value === "string" && value.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value) && (!required || !!value.trim());
const date = (value: unknown): value is string => value === "" || typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value) && value >= "1900-01-01" && value <= "2200-12-31" && Number.isFinite(Date.parse(value + "T00:00:00Z")) && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;
const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const size = (bytes: number) => bytes < 1024 * 1024 ? Math.ceil(bytes / 1024) + " KB" : (bytes / 1024 / 1024).toFixed(1) + " MB";
const freshBulk = (): BulkFields => ({ documentKind: "unclassified", revisionDate: "", appliesFrom: "", appliesTo: "", referenceLocation: "", noPersonalData: false });
const fileKey = (entry: Pick<FoundationEntry, "filename" | "size" | "sha256">) => entry.filename + "\u0000" + entry.size + "\u0000" + entry.sha256;
const personalKind = (kind: FoundationDocumentKind) => kind === "personalRecord" || kind === "signedCopy";
const editableFile = (entry: Pick<FoundationEntry, "filename">) => /\.(hwp|hwpx|pdf)$/i.test(entry.filename);
type LocalPreview = Exclude<Awaited<ReturnType<typeof foundationFilePreview>>, null>;
const metadataKeys = ["id", "filename", "size", "sha256", "bundleId", "programId", "title", "documentKind", "revisionDate", "appliesFrom", "appliesTo", "referenceLocation", "reviewState", "reviewNote", "noPersonalData"] as const;
const metadataKeysSet = new Set<string>(metadataKeys);

export function suggestFoundationBundle(filename: string): FoundationBundleId | undefined {
  if (/여비|출장|급식|비품|물품|교구|시설|안전/.test(filename)) return "operations";
  if (/정산|예산|사업계획|결과보고/.test(filename)) return "settlement";
  if (/지급|강사료|강사비|청구|출강|강의일지/.test(filename)) return "payments";
  if (/계약|위촉|단가/.test(filename)) return "contracts";
  if (/출석|출결|이수|휴강|보강/.test(filename)) return "attendance";
  if (/교육생|명부|배정|대기|동의/.test(filename)) return "learners";
  if (/프로그램|시간표|학사|운영계획|월간/.test(filename)) return "programs";
  return undefined;
}

/** This decision restricts local-editor sharing, and never grants server authority. */
export function foundationEntryRestricted(entry: Pick<FoundationEntry, "bundleId" | "documentKind" | "noPersonalData">): boolean {
  if (!entry.noPersonalData || personalKind(entry.documentKind) || entry.documentKind === "unclassified") return true;
  const restrictedBundle = foundationBundleById(entry.bundleId)?.sensitivity === "restricted";
  return !!restrictedBundle && !["blankForm", "guideline"].includes(entry.documentKind);
}

function validateMetadata(entry: Record<string, unknown>): Omit<FoundationEntry, "confirmed" | "handedOff"> {
  if (Object.keys(entry).length !== metadataKeys.length || Object.keys(entry).some(key => !metadataKeysSet.has(key))
    || !text(entry.id, 80, true) || !/^[a-zA-Z0-9_-]+$/.test(entry.id)
    || !text(entry.filename, 200, true) || /[\\/\u0000-\u001f]/.test(entry.filename) || !/\.(hwp|hwpx|pdf|xlsx|xls|csv|png|jpg|jpeg|webp|heic)$/i.test(entry.filename)
    || !Number.isSafeInteger(entry.size) || Number(entry.size) < 1 || Number(entry.size) > documentFileLimit
    || typeof entry.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(entry.sha256)
    || typeof entry.bundleId !== "string" || !foundationBundleById(entry.bundleId)
    || !text(entry.programId, 160) || !text(entry.title, 200)
    || typeof entry.documentKind !== "string" || !Object.hasOwn(kindNames, entry.documentKind)
    || !date(entry.revisionDate) || !date(entry.appliesFrom) || !date(entry.appliesTo)
    || !!entry.appliesFrom && !!entry.appliesTo && String(entry.appliesFrom) > String(entry.appliesTo)
    || !text(entry.referenceLocation, 500) || !text(entry.reviewNote, 500)
    || typeof entry.reviewState !== "string" || !Object.hasOwn(reviewNames, entry.reviewState)
    || typeof entry.noPersonalData !== "boolean") throw new Error("분류 계획의 항목·날짜·파일 정보를 확인해 주세요.");
  return Object.fromEntries(metadataKeys.map(key => [key, entry[key]])) as Omit<FoundationEntry, "confirmed" | "handedOff">;
}

/** Metadata only: no document bytes, encoded content, authority, or approved state. */
export function parseFoundationManifest(raw: string): Omit<FoundationEntry, "confirmed" | "handedOff">[] {
  if (new TextEncoder().encode(raw).byteLength > manifestLimit) throw new Error("분류 계획 파일은 최대 512 KB까지 불러옵니다.");
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error("분류 계획 JSON을 읽지 못했습니다."); }
  if (!plain(value) || Object.keys(value).some(key => !["schemaVersion", "kind", "exportedAt", "source", "entries"].includes(key))
    || Object.keys(value).length !== 5 || value.schemaVersion !== 1 || value.kind !== "hwasun-foundation-intake"
    || typeof value.exportedAt !== "string" || !Number.isFinite(Date.parse(value.exportedAt))
    || !plain(value.source) || Object.keys(value.source).some(key => !["label", "extractedAt", "revision", "sha256"].includes(key))
    || !text(value.source.label, 300, true) || !text(value.source.extractedAt, 50, true) || !Number.isSafeInteger(value.source.revision)
    || value.source.sha256 !== undefined && (typeof value.source.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.source.sha256))
    || !Array.isArray(value.entries) || value.entries.length > entryLimit) throw new Error("지원하는 분류 계획 파일이 아닙니다.");
  const entries = value.entries.map(entry => {
    if (!plain(entry)) throw new Error("분류 계획 항목을 확인해 주세요.");
    return validateMetadata(entry);
  });
  if (new Set(entries.map(entry => entry.id)).size !== entries.length || new Set(entries.map(fileKey)).size !== entries.length)
    throw new Error("같은 문서가 중복된 분류 계획입니다.");
  return entries;
}

function options(values: Record<string, string>, selected: string) {
  return Object.entries(values).map(([value, label]) => '<option value="' + esc(value) + '"' + (value === selected ? " selected" : "") + ">" + esc(label) + "</option>").join("");
}
function input(label: string, id: string, value: string, field: string, type = "text", max = 500) {
  return '<label for="' + esc(id) + '">' + esc(label) + '<input id="' + esc(id) + '" data-field="' + esc(field) + '" type="' + type + '" value="' + esc(value) + '" maxlength="' + max + '"></label>';
}

/** Actual selected files and draft metadata stay only in this tab's memory. */
export class FoundationIntake {
  private host: HTMLElement | null = null;
  private hooks: FoundationIntakeHooks | null = null;
  private source: FoundationProgramSource = structuredClone(providedProgramSource);
  private incoming: FoundationProgramSource | null = null;
  private sourceChanged = false;
  private items: FoundationEntry[] = [];
  private files = new Map<string, File>();
  private selected = new Set<string>();
  private generation = 0;
  private busy = false;
  private bulkDirty = false;
  private bulk = freshBulk();
  private bulkOverrideContext = false;
  private bundle: FoundationBundleId = "programs";
  private program = "";
  private search = "";
  private day = "";
  private active = "all";
  private programListOpen = false;
  private previewState: { entryId: string; data: LocalPreview; url?: string } | null = null;
  private previewEpoch = 0;
  private downloadUrls = new Set<string>();
  private message = "자료 묶음과 연결할 프로그램을 고른 뒤 실제 문서를 추가하세요.";
  private issues: { filename: string; reason: string }[] = [];

  constructor(hooks?: FoundationIntakeHooks) { this.hooks = hooks ?? null; }
  get mounted() { return !!this.host?.isConnected; }
  get hasPendingWork() { return !!(this.items.some(entry => !entry.registered) || this.busy || this.incoming || this.sourceChanged || this.bulkDirty); }
  get entries(): readonly FoundationEntry[] { return structuredClone(this.items); }
  get programSource(): FoundationProgramSource { return structuredClone(this.source); }
  async openConfirmed() {
    await this.handoff(this.items.filter(entry => entry.bundleId === this.bundle && entry.programId === this.program && entry.confirmed && this.files.has(entry.id) && !entry.handedOff && editableFile(entry)));
  }
  async registerConfirmed() { await this.saveProtected(); }
  applyCommonMetadata(ids: readonly string[], common: FoundationCommonFields, overrideContext = false) {
    if (this.busy) return;
    const targets = this.items.filter(entry => ids.includes(entry.id) && this.editable(entry));
    const changes = targets.map(entry => validateMetadata({ ...Object.fromEntries(metadataKeys.map(key => [key, entry[key]])), ...common, ...(overrideContext ? { bundleId: this.bundle, programId: this.program } : {}) }));
    changes.forEach((change, index) => {
      if (personalKind(change.documentKind)) change.noPersonalData = false;
      Object.assign(targets[index], change, { confirmed: false });
    });
    this.bulkDirty = false; this.bulkOverrideContext = false;
  }

  setBundle(id: string) {
    if (!foundationBundleById(id)) throw new Error("자료 묶음을 확인해 주세요.");
    this.bundle = id as FoundationBundleId; this.paint();
  }
  setProgram(id: string) {
    if (id && !this.source.programs.some(program => program.sourceId === id)) throw new Error("제공된 프로그램을 먼저 대조해 주세요.");
    this.program = id; this.paint();
  }
  clearPrivate() {
    this.releasePreview();
    this.downloadUrls.forEach(url => URL.revokeObjectURL(url)); this.downloadUrls.clear();
    this.generation++; this.busy = false; this.items = []; this.files.clear(); this.selected.clear();
    this.source = structuredClone(providedProgramSource); this.incoming = null; this.sourceChanged = false;
    this.bundle = "programs"; this.program = ""; this.search = ""; this.day = ""; this.active = "all"; this.programListOpen = false;
    this.bulk = freshBulk(); this.bulkDirty = false; this.bulkOverrideContext = false; this.issues = [];
    this.message = "계정·프로젝트 변경으로 이 창의 분류 계획을 비웠습니다. 원본 파일은 바꾸지 않았습니다.";
    this.paint();
  }
  view(): string { return '<section id="foundation-intake" class="foundation-intake" aria-label="기초자료 연결실">' + this.content() + "</section>"; }
  /** Navigation retains draft files and metadata, but releases the visible preview. */
  leave() { this.releasePreview(); this.host = null; }
  mount(host: HTMLElement, hooks: FoundationIntakeHooks) {
    this.host = host; this.hooks = hooks; this.paint();
  }
  private paint() {
    if (!this.mounted) return;
    const focus = document.activeElement;
    const focusedId = focus instanceof HTMLElement && this.host!.contains(focus) ? focus.id : "";
    const selection = focus instanceof HTMLInputElement || focus instanceof HTMLTextAreaElement ? [focus.selectionStart, focus.selectionEnd] : null;
    const open = new Set(Array.from(this.host!.querySelectorAll<HTMLDetailsElement>("details[open][data-entry-detail]")).map(node => node.dataset.entryDetail));
    this.host!.innerHTML = this.content(); this.bind();
    this.host!.querySelectorAll<HTMLDetailsElement>("details[data-entry-detail]").forEach(node => { node.open = open.has(node.dataset.entryDetail); });
    if (focusedId) {
      const next = document.getElementById(focusedId);
      if (next instanceof HTMLElement && this.host!.contains(next)) {
        next.focus({ preventScroll: true });
        if (selection && selection[0] !== null && selection[1] !== null && (next instanceof HTMLInputElement || next instanceof HTMLTextAreaElement) && !["date", "number", "checkbox"].includes(next instanceof HTMLInputElement ? next.type : ""))
          next.setSelectionRange(selection[0], selection[1]);
      }
    }
    this.host!.setAttribute("aria-busy", String(this.busy));
    if (this.busy) this.host!.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement | HTMLTextAreaElement>("input,button,select,textarea").forEach(control => { control.disabled = true; });
  }
  private selectedItems() { return this.items.filter(entry => this.selected.has(entry.id) && !entry.handedOff && !entry.registered); }
  private editable(entry: FoundationEntry) { return !entry.handedOff && !entry.registered; }
  private error(error: unknown) { this.message = error instanceof Error ? error.message : "자료를 확인하지 못했습니다. 원본을 보관하고 다시 확인하세요."; this.paint(); }

  async addFiles(files: readonly File[]): Promise<number> {
    if (this.busy || !files.length) return 0;
    const selectedBundle = this.bundle, selectedProgram = this.program;
    const token = this.generation; this.busy = true; this.issues = []; this.message = "선택한 문서를 읽고 형식을 확인하고 있습니다."; this.paint();
    let added = 0, relinked = 0;
    try {
      let used = [...this.files.values()].reduce((sum, file) => sum + file.size, 0);
      for (const file of files) {
        if (token !== this.generation) return 0;
        if (!file.name.trim() || file.name.length > 200 || /[\\/\u0000-\u001f]/.test(file.name)) { this.issues.push({ filename: file.name, reason: "파일 이름은 경로 문자 없이 200자 이내로 준비하세요." }); continue; }
        const result = await readFoundationFiles([file], documentLocalLimit - used, () => token === this.generation);
        if (!result || token !== this.generation) return 0;
        this.issues.push(...result.issues); if (!result.accepted.length) continue;
        const sha256 = result.accepted[0].sha256;
        const key = fileKey({ filename: file.name, size: file.size, sha256 });
        const existing = this.items.find(entry => fileKey(entry) === key);
        if (existing) {
          if (this.files.has(existing.id) || existing.handedOff) { this.issues.push({ filename: file.name, reason: existing.handedOff ? "이미 작업실로 전달한 문서입니다. 작업실의 원본을 확인하세요." : "이 창에 같은 원본 파일이 이미 있습니다." }); continue; }
          this.files.set(existing.id, file); existing.confirmed = false; existing.noPersonalData = false;
          this.selected.add(existing.id); used += file.size; relinked++; continue;
        }
        if (this.items.length >= entryLimit) { this.issues.push({ filename: file.name, reason: "분류 계획은 한 번에 100개 문서까지 준비합니다." }); continue; }
        const id = crypto.randomUUID();
        const entry: FoundationEntry = {
          id, filename: file.name, size: file.size, sha256, bundleId: suggestFoundationBundle(file.name) ?? selectedBundle, programId: selectedProgram,
          title: file.name.replace(/\.[^.]+$/, ""), documentKind: "unclassified", revisionDate: "", appliesFrom: "", appliesTo: "",
          referenceLocation: "", reviewState: "unconfirmed", reviewNote: "", noPersonalData: false, confirmed: false, handedOff: false, registered: false,
        };
        this.items.push(entry); this.files.set(id, file); this.selected.add(id); used += file.size; added++;
      }
      this.message = "새 문서 " + added + "개, 원본 다시 연결 " + relinked + "개를 준비했습니다. 파일명으로 분야를 제안했으며 아직 확정하지 않았습니다. 공통 정보를 적용하고 분류를 한 번 확인하세요.";
      return added + relinked;
    } catch (error) { if (token === this.generation) this.error(error); return 0; }
    finally { if (token === this.generation) { this.busy = false; this.paint(); if (added || relinked || this.issues.length) this.host?.querySelector("#foundation-notice")?.scrollIntoView({ block: "center" }); } }
  }

  updateEntry(id: string, patch: Partial<Pick<FoundationEntry, "bundleId" | "programId" | "title" | "documentKind" | "revisionDate" | "appliesFrom" | "appliesTo" | "referenceLocation" | "reviewState" | "reviewNote" | "noPersonalData">>) {
    const entry = this.items.find(item => item.id === id);
    if (!entry || !this.editable(entry) || this.busy) return;
    const data = Object.fromEntries(metadataKeys.map(key => [key, entry[key]]));
    for (const [key, value] of Object.entries(patch)) {
      if (!["bundleId", "programId", "title", "documentKind", "revisionDate", "appliesFrom", "appliesTo", "referenceLocation", "reviewState", "reviewNote", "noPersonalData"].includes(key)) throw new Error("수정할 분류 항목을 확인해 주세요.");
      data[key] = value;
    }
    const next = validateMetadata(data);
    if (personalKind(next.documentKind)) next.noPersonalData = false;
    Object.assign(entry, next, { confirmed: false });
  }
  confirmEntries(ids: readonly string[]) {
    if (this.busy) return;
    const targets = this.items.filter(entry => ids.includes(entry.id) && !entry.handedOff && !entry.registered);
    for (const entry of targets) {
      if (!this.files.has(entry.id)) throw new Error("원본 파일을 다시 선택한 뒤 분류를 확인하세요.");
      if (entry.documentKind === "unclassified") throw new Error("문서 종류를 선택한 뒤 분류를 확인하세요.");
      if (!entry.title.trim()) throw new Error("문서 제목을 입력한 뒤 분류를 확인하세요.");
      if (entry.programId && !this.source.programs.some(program => program.sourceId === entry.programId)) throw new Error("현재 대조 목록에 없는 프로그램입니다. 원본 목록을 다시 열거나 연결을 수정하세요.");
      validateMetadata(Object.fromEntries(metadataKeys.map(key => [key, entry[key]])));
    }
    targets.forEach(entry => { entry.confirmed = true; }); this.message = "선택한 " + targets.length + "개 문서의 분류를 이 창에서 확인했습니다. 업무 승인이나 공동 저장 완료는 아닙니다."; this.paint();
  }
  exportManifest(): string {
    return JSON.stringify({
      schemaVersion: 1, kind: "hwasun-foundation-intake", exportedAt: new Date().toISOString(), source: this.source.provenance,
      entries: this.items.map(entry => Object.fromEntries(metadataKeys.map(key => [key, entry[key]]))),
    }, null, 2);
  }
  restoreManifest(raw: string) {
    if (this.busy) return;
    const entries = parseFoundationManifest(raw);
    this.generation++; this.releasePreview(); this.files.clear(); this.selected.clear();
    this.items = entries.map(entry => ({ ...entry, noPersonalData: false, confirmed: false, handedOff: false, registered: false }));
    this.message = "분류 계획 " + entries.length + "개를 불러왔습니다. 문서 내용은 포함되지 않으므로 원본 파일을 다시 선택하고 분류·개인정보 여부를 재확인하세요.";
    this.issues = []; this.paint();
  }

  private async handoff(entries: FoundationEntry[]) {
    if (!this.hooks || this.busy || !entries.length) return;
    if (entries.some(entry => !editableFile(entry))) { this.message = "사진·엑셀·CSV는 아래 읽기 전용 미리보기나 원본 내려받기를 이용하세요. 한글·PDF만 기존 문서 편집기로 전달합니다."; this.paint(); return; }
    if (entries.some(entry => !entry.confirmed || !this.files.has(entry.id) || entry.handedOff)) { this.message = "원본 파일과 문서 분류를 먼저 확인하세요."; this.paint(); return; }
    const first = entries[0];
    if (entries.some(entry => entry.bundleId !== first.bundleId || entry.programId !== first.programId)) { this.message = "같은 자료 묶음과 프로그램의 문서를 함께 열어 주세요."; this.paint(); return; }
    const token = this.generation; this.busy = true; this.paint();
    try {
      const opened = await this.hooks.openDocuments(entries.map(entry => this.files.get(entry.id)!), { bundleId: first.bundleId, ...(first.programId ? { programId: first.programId } : {}), restricted: entries.some(foundationEntryRestricted) });
      if (token !== this.generation) return;
      if (!opened) { this.message = "작업실로 이동하지 못해 원본과 분류 계획을 유지했습니다. 진행 중인 요청을 마친 뒤 다시 여세요."; return; }
      if (this.previewState && entries.some(entry => entry.id === this.previewState!.entryId)) this.releasePreview();
      entries.forEach(entry => { entry.handedOff = true; this.files.delete(entry.id); this.selected.delete(entry.id); });
      this.message = "문서 " + entries.length + "개를 작업실로 전달했습니다. 분류 계획의 공동 저장이나 업무 등록 완료를 뜻하지 않습니다.";
    } catch { if (token === this.generation) this.message = "문서를 작업실로 전달하지 못했습니다. 이 창의 파일과 분류 계획을 유지했습니다."; }
    finally { if (token === this.generation) { this.busy = false; this.paint(); } }
  }
  private async saveProtected() {
    if (this.busy || !this.hooks?.saveDocuments) return;
    const entries = this.items.filter(entry => entry.confirmed && this.files.has(entry.id) && !entry.registered && !entry.handedOff);
    if (!entries.length) return;
    try {
      for (const entry of entries) {
        if (entry.documentKind === "unclassified" || !entry.title.trim() || entry.programId && !this.source.programs.some(program => program.sourceId === entry.programId))
          throw new Error("문서 종류·제목과 프로그램 연결을 다시 확인하세요.");
        validateMetadata(Object.fromEntries(metadataKeys.map(key => [key, entry[key]])));
      }
    } catch (error) { this.error(error); return; }
    const token = this.generation; this.busy = true; this.message = "담당자 전용 보관함에 원본과 문서 정보를 등록하고 있습니다."; this.paint();
    try {
      const saved = await this.hooks.saveDocuments(entries.map(entry => this.files.get(entry.id)!), structuredClone(entries));
      if (token !== this.generation) return;
      if (!saved) { this.message = "등록하지 못했거나 일부 결과 확인이 필요합니다. 원본과 분류 계획은 유지했습니다. 비공개 자료 보관함의 파일별 결과를 확인한 뒤 같은 계획으로 다시 시도하세요."; return; }
      entries.forEach(entry => { entry.registered = true; this.selected.delete(entry.id); });
      this.message = entries.length + "개 자료의 비공개 보관함 등록을 확인했습니다. 제출·전체관리자 승인과 실제 업무 반영은 보관함에서 별도로 진행합니다.";
    } catch { if (token === this.generation) this.message = "등록 결과를 확인하지 못했습니다. 원본과 분류 계획을 유지했으니 비공개 보관함의 파일별 결과를 확인하세요."; }
    finally { if (token === this.generation) { this.busy = false; this.paint(); } }
  }
  private async readSource(file: File) {
    if (this.busy) return;
    if (!/\.json$/i.test(file.name) || file.size < 1 || file.size > 1024 * 1024) { this.error(new Error("프로그램 원본은 1 MB 이하 JSON 파일로 준비하세요.")); return; }
    const token = this.generation; this.busy = true; this.paint();
    try {
      const raw = await file.text(); if (token !== this.generation) return;
      this.incoming = parseProgramSource(raw.replace(/^\uFEFF/, "")); this.message = "프로그램 원본을 대조했습니다. 추가·변경·누락 내역을 확인한 뒤 이 창의 대조 목록으로 교체하세요.";
    } catch (error) { if (token === this.generation) this.error(error); }
    finally { if (token === this.generation) { this.busy = false; this.paint(); } }
  }
  private downloadManifest() {
    this.downloadBlob(new Blob([this.exportManifest()], { type: "application/json" }), "행정망_기초자료_분류계획.json");
    this.message = "분류 계획을 내려받았습니다. 문서 원본은 별도로 보관하고, 파일명·입력 정보가 포함된 계획은 기관이 정한 곳에 보관하세요."; this.paint();
  }
  private downloadBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob); this.downloadUrls.add(url);
    const link = document.createElement("a"); link.href = url; link.download = filename; link.click();
    setTimeout(() => { URL.revokeObjectURL(url); this.downloadUrls.delete(url); }, 1000);
  }
  private releasePreview() {
    this.previewEpoch++;
    if (this.previewState?.url) URL.revokeObjectURL(this.previewState.url);
    this.previewState = null;
  }
  private async previewFile(entry: FoundationEntry) {
    const file = this.files.get(entry.id);
    if (!file || this.busy) return;
    const token = this.generation, previewEpoch = this.previewEpoch; this.busy = true; this.paint();
    try {
      const data = await foundationFilePreview(file, () => token === this.generation);
      if (!data || token !== this.generation || previewEpoch !== this.previewEpoch) return;
      this.releasePreview();
      this.previewState = { entryId: entry.id, data, ...(data.kind === "image" ? { url: URL.createObjectURL(new Blob([file], { type: data.mime })) } : {}) };
      this.message = "원본을 이 창에서 확인합니다. 읽기 전용이며 자동 추출·업무 등록·공동 저장 결과가 아닙니다.";
    } catch (error) { if (token === this.generation) this.error(error); }
    finally { if (token === this.generation) { this.busy = false; this.paint(); this.host?.querySelector("#foundation-preview")?.scrollIntoView({ block: "start" }); } }
  }
  private previewView() {
    const current = this.previewState;
    if (!current) return "";
    const entry = this.items.find(entry => entry.id === current.entryId);
    if (!entry) return "";
    const data = current.data;
    return '<section id="foundation-preview" class="foundation-preview" aria-label="선택한 원본 미리보기"><header><h3>' + esc(entry.filename) + '</h3><button type="button" id="foundation-preview-close">미리보기 닫기</button></header><p class="foundation-muted">읽기 전용 · ' + esc(data.note) + "</p>" +
      (data.kind === "image" ? '<img src="' + esc(current.url!) + '" alt="' + esc(entry.filename + " 원본 미리보기") + '">' : data.kind === "table" ? '<div class="foundation-table-scroll" tabindex="0" role="region" aria-label="원본 표 읽기 전용 미리보기"><table><thead><tr>' + data.columns.map(column => '<th scope="col">' + esc(column) + "</th>").join("") + "</tr></thead><tbody>" + data.rows.map(row => "<tr>" + row.map(cell => "<td>" + esc(cell) + "</td>").join("") + "</tr>").join("") + "</tbody></table></div>" + (data.truncated ? '<p>화면에는 일부 행·열만 표시합니다. 전체 자료는 원본을 내려받아 확인하세요.</p>' : "") : '<p>이 형식은 원본을 내려받아 해당 문서 프로그램에서 확인하세요. 자동 변환·OCR은 실행하지 않습니다.</p>') +
      '<button type="button" data-download-entry="' + esc(entry.id) + '">원본 내려받기</button></section>';
  }
  private programOptions(selected: string) {
    const missing = selected && !this.source.programs.some(program => program.sourceId === selected);
    return '<option value="">프로그램 공통 자료</option>' + (missing ? '<option value="' + esc(selected) + '" selected>현재 원본에 없는 ID · 다시 연결 필요</option>' : "") + this.source.programs.map(program => '<option value="' + esc(program.sourceId) + '"' + (program.sourceId === selected ? " selected" : "") + ">" + esc(program.title + " · " + "월화수목금"[program.weekday - 1] + " " + program.startTime + (program.active ? "" : " · 비활성")) + "</option>").join("");
  }
  private entryView(entry: FoundationEntry) {
    const bundle = foundationBundleById(entry.bundleId)!;
    const suggested = suggestFoundationBundle(entry.filename);
    const attached = this.files.has(entry.id);
    const restricted = foundationEntryRestricted(entry);
    const program = this.source.programs.find(candidate => candidate.sourceId === entry.programId);
    const state = entry.registered ? "비공개 보관함 등록 확인" : entry.handedOff ? "작업실로 전달됨" : !attached ? "원본 다시 선택 필요" : entry.confirmed ? "이 창의 분류 확인됨" : "분류 확인 전";
    const disabled = entry.handedOff || entry.registered ? " disabled" : "";
    return '<article class="foundation-file" data-foundation-entry="' + esc(entry.id) + '"><header><label class="foundation-file-select"><input type="checkbox" data-select-entry="' + esc(entry.id) + '" aria-label="' + esc(entry.filename + " 일괄 작업 선택") + '"' + (this.selected.has(entry.id) ? " checked" : "") + disabled + '><strong>' + esc(entry.filename) + '</strong></label><span class="foundation-pill">' + esc(state) + '</span></header><p class="foundation-file-summary">' + esc(size(entry.size) + " · " + bundle.title + " · " + kindNames[entry.documentKind] + " · " + (restricted ? "개인·계약 자료 · 담당자 전용 보관" : "개인내용 없는 기준자료")) + '</p><p class="foundation-muted">' + esc(entry.programId ? program ? program.title + " · 원본 ID " + entry.programId : "현재 원본에 없는 프로그램 ID " + entry.programId + " · 다시 연결 필요" : "프로그램 공통 자료") + '</p>' +
      (suggested && suggested !== entry.bundleId && !entry.handedOff ? '<p class="foundation-suggestion">파일명으로 제안한 묶음: ' + esc(foundationBundleById(suggested)!.title) + ' <button type="button" data-use-suggestion="' + esc(entry.id) + '">제안 적용</button><small>문서 내용의 확인 결과는 아닙니다.</small></p>' : "") +
      '<details data-entry-detail="' + esc(entry.id) + '"><summary>문서 정보 · 연결 내용 수정</summary><div class="foundation-entry-fields" data-edit-entry="' + esc(entry.id) + '">' +
      input("문서 제목", "foundation-title-" + entry.id, entry.title, "title", "text", 200) +
      '<label>자료 묶음<select data-field="bundleId" aria-label="' + esc(entry.filename + " 자료 묶음") + '">' + options(Object.fromEntries(foundationBundles.map(item => [item.id, item.title])), entry.bundleId) + '</select></label>' +
      '<label>연결할 원본 프로그램<select data-field="programId" aria-label="' + esc(entry.filename + " 연결 프로그램") + '">' + this.programOptions(entry.programId) + '</select></label>' +
      '<label>문서 종류<select data-field="documentKind" aria-label="' + esc(entry.filename + " 문서 종류") + '">' + options(kindNames, entry.documentKind) + '</select></label>' +
      input("발행·개정일", "foundation-revision-" + entry.id, entry.revisionDate, "revisionDate", "date") +
      input("적용 시작일", "foundation-from-" + entry.id, entry.appliesFrom, "appliesFrom", "date") +
      input("적용 종료일", "foundation-to-" + entry.id, entry.appliesTo, "appliesTo", "date") +
      input("원본 보관 위치·문서 번호", "foundation-location-" + entry.id, entry.referenceLocation, "referenceLocation") +
      '<label>대조 상태<select data-field="reviewState" aria-label="' + esc(entry.filename + " 대조 상태") + '">' + options(reviewNames, entry.reviewState) + '</select></label>' +
      input("자가 대조 메모", "foundation-note-" + entry.id, entry.reviewNote, "reviewNote") +
      '<label class="foundation-check"><input data-field="noPersonalData" type="checkbox"' + (entry.noPersonalData ? " checked" : "") + (personalKind(entry.documentKind) ? " disabled" : "") + '>개인정보·계좌·서명 등이 없는 기준자료임을 확인</label><small>빈 양식·규정도 내용을 직접 확인하세요. 개인별 기록과 서명·작성 완료본은 제한 자료로 유지합니다.</small></div></details>' +
      '<div class="foundation-file-actions"><button type="button" data-preview-entry="' + esc(entry.id) + '"' + (!attached ? " disabled" : "") + '>원본 미리보기</button><button type="button" data-download-entry="' + esc(entry.id) + '"' + (!attached ? " disabled" : "") + '>원본 내려받기</button><button type="button" data-confirm-entry="' + esc(entry.id) + '"' + (entry.handedOff || entry.registered || !attached || entry.documentKind === "unclassified" ? " disabled" : "") + '>' + (entry.confirmed ? "분류 다시 확인" : "이 문서 분류 확인") + '</button>' + (editableFile(entry) ? '<button type="button" data-open-entry="' + esc(entry.id) + '"' + (!entry.confirmed || !attached || entry.handedOff ? " disabled" : "") + '>이 문서 편집기로 열기</button>' : "") + '<button type="button" data-remove-entry="' + esc(entry.id) + '">분류 계획에서 제외</button></div></article>';
  }
  private content() {
    const bundle = foundationBundleById(this.bundle)!;
    const active = this.source.programs.filter(program => program.active).length;
    const dated = this.source.programs.filter(program => program.scheduleMode === "specific_dates").length;
    const filtered = this.source.programs.filter(program => (!this.day || String(program.weekday) === this.day) && (this.active === "all" || program.active === (this.active === "active")) && (!this.search.trim() || [program.title, program.room, program.sourceId, program.category].join(" ").toLocaleLowerCase("ko-KR").includes(this.search.trim().toLocaleLowerCase("ko-KR"))));
    const group = this.items.filter(entry => entry.bundleId === this.bundle && entry.programId === this.program && entry.confirmed && this.files.has(entry.id) && !entry.handedOff && editableFile(entry));
    const comparison = this.incoming ? compareProgramSources(this.source, this.incoming) : null;
    const saveCount = this.items.filter(entry => entry.confirmed && this.files.has(entry.id) && !entry.handedOff && !entry.registered).length;
    return '<header class="foundation-heading"><div><p class="eyebrow">FOUNDATION DATA</p><h1>기초자료 연결실</h1><p>자료를 한 번 분류하고 필요한 업무에서 같은 원본을 찾아 쓰도록 준비합니다.</p></div><div class="foundation-actions"><button type="button" class="primary" id="foundation-top-upload">여러 문서 추가</button><button type="button" data-foundation-navigate="교육일지 작업실">문서 작업실</button></div></header>' +
      '<p class="foundation-window-note"><strong>파일 추가 → 분류 확인 → 비공개 보관함 등록</strong> · 파일은 자동 업로드하지 않습니다. 등록 전 파일과 분류는 이 창에만 남습니다. 창을 닫거나 계정·프로젝트를 바꾸기 전 원본과 분류 계획을 보관하세요. 제출·전체관리자 승인은 등록 후 별도로 진행합니다.</p>' +
      '<nav class="foundation-bundles" aria-label="자료 묶음">' + foundationBundles.map(item => '<button type="button" data-foundation-bundle="' + item.id + '" aria-pressed="' + String(item.id === this.bundle) + '"><strong>' + esc(item.title) + "</strong><small>" + esc(item.summary) + "</small></button>").join("") + '</nav>' +
      '<section class="foundation-requirements" aria-labelledby="foundation-bundle-title"><div><h2 id="foundation-bundle-title">' + esc(bundle.title) + '</h2><p>' + esc(bundle.summary) + '</p><div class="foundation-requirement-grid"><div><h3>준비할 원본·양식</h3><ul>' + bundle.documents.map(document => "<li>" + esc(document) + "</li>").join("") + '</ul></div><div><h3>업무에 들어와야 할 입력</h3><ul>' + bundle.fields.map(field => "<li>" + esc(field) + "</li>").join("") + '</ul></div></div><p class="foundation-muted">' + esc(bundle.completionCondition) + '</p><p class="foundation-access-note">' + esc(bundle.accessNote) + '</p></div><div class="foundation-destinations"><h3>연결할 업무</h3>' + bundle.pages.map(destination => '<button type="button" data-foundation-navigate="' + esc(destination.page) + '">' + esc(destination.label) + " →</button>").join("") + '</div></section>' +
      '<section class="foundation-source" aria-labelledby="foundation-source-title"><header><div><h2 id="foundation-source-title">제공된 프로그램 원본 대조</h2><p>' + esc(this.source.provenance.label) + ' · revision ' + this.source.provenance.revision + '</p></div><label class="foundation-file-button">다른 프로그램 원본 JSON 대조<input type="file" id="foundation-program-upload" accept=".json,application/json" aria-label="프로그램 원본 JSON 대조"></label></header><p class="foundation-muted">추출 시각 ' + esc(this.source.provenance.extractedAt) + ' · 운영 DB의 현재 상태를 다시 조회한 결과는 아닙니다.</p><p class="foundation-source-counts">원본 ' + this.source.programs.length + '개 · 활성 ' + active + '개 · 비활성 ' + (this.source.programs.length - active) + '개 · 지정 날짜 ' + dated + '개</p><p>같은 이름도 원본 ID가 다르면 별도 개설입니다. 활성은 실제 수업 실시·완료나 강사료 지급을 뜻하지 않습니다.</p>' +
      (this.incoming && comparison ? '<section class="foundation-comparison" aria-label="프로그램 대조 결과"><h3>가져온 원본과 비교</h3><p>추가 ' + comparison.added.length + '개 · 변경 ' + comparison.changed.length + '개 · 동일 ' + comparison.unchanged.length + '개 · 이번 원본에 없음 ' + comparison.missing.length + '개</p><p>확인 후 이 창의 대조 목록만 교체합니다. 운영 자료 등록·삭제나 수업 회차 생성은 하지 않습니다.</p><button type="button" id="foundation-source-apply">이 창의 원본 대조 목록으로 교체</button><button type="button" id="foundation-source-cancel">이번 대조 취소</button></section>' : "") +
      '<details id="foundation-program-list"' + (this.programListOpen ? " open" : "") + '><summary>프로그램 원본 ' + this.source.programs.length + '개 찾아보기</summary><div class="foundation-source-filters"><label for="foundation-program-search">프로그램 이름·원본 ID·장소 찾기<input type="search" id="foundation-program-search" value="' + esc(this.search) + '" maxlength="100"></label><label for="foundation-program-day">요일<select id="foundation-program-day">' + options({ "": "전체 요일", "1": "월요일", "2": "화요일", "3": "수요일", "4": "목요일", "5": "금요일" }, this.day) + '</select></label><label for="foundation-program-active">활성 설정<select id="foundation-program-active">' + options({ all: "전체", active: "활성", inactive: "비활성 이력" }, this.active) + '</select></label></div><div class="foundation-table-scroll" tabindex="0" role="region" aria-label="프로그램 원본 목록"><table><thead><tr><th scope="col">프로그램·원본 ID</th><th scope="col">편성 원문</th><th scope="col">장소</th><th scope="col">설정·연결</th></tr></thead><tbody>' +
      filtered.map(program => '<tr data-foundation-program-row="' + esc(program.sourceId) + '"><th scope="row">' + esc(program.title) + '<small>' + esc(program.category) + '</small><code>' + esc(program.sourceId) + '</code></th><td>' + esc(program.academicYear + "년 " + program.semester + "학기 · " + "월화수목금"[program.weekday - 1] + " " + program.startTime + "–" + program.endTime) + '<small>' + esc(program.scheduleMode === "specific_dates" ? "지정 날짜만 · " + program.sessionDates.join(", ") : "요일 편성 · 회차 미확정") + '</small></td><td>' + esc(program.room || "장소 확인 필요") + '</td><td><span class="foundation-pill">' + (program.active ? "활성 설정" : "비활성 이력") + '</span><button type="button" data-select-program="' + esc(program.sourceId) + '" aria-pressed="' + String(this.program === program.sourceId) + '" aria-label="' + esc(program.title + " · " + "월화수목금"[program.weekday - 1] + " 프로그램 연결 선택") + '">자료 연결 선택</button></td></tr>').join("") +
      (filtered.length ? "" : '<tr><td colspan="4">조건에 맞는 원본 프로그램이 없습니다.</td></tr>') + '</tbody></table></div></details></section>' +
      '<section class="foundation-upload" aria-labelledby="foundation-upload-title"><h2 id="foundation-upload-title">실제 문서 준비</h2><label for="foundation-context-program">현재 자료에 연결할 원본 프로그램<select id="foundation-context-program">' + this.programOptions(this.program) + '</select></label><p class="foundation-muted">학기 기간·정원·실제 회차·계약·출결·이수와 지급 기준은 이 원본에 없습니다. 위 입력 목록의 근거 자료로 별도 확인합니다.</p><div id="foundation-dropzone" class="foundation-dropzone" tabindex="0" role="region" aria-label="기초자료 문서 추가"><label class="foundation-file-button">여러 문서 선택<input id="foundation-document-upload" type="file" accept="' + esc(foundationFileAccept) + '" multiple aria-label="기초자료 실제 문서 선택"></label><p>한글·PDF·엑셀·CSV·사진·스캔 파일을 여기에 끌어 놓으세요.</p><small>파일당 20 MB · 이 창 합계 100 MB · 최대 100개. 사진과 지원되는 표는 읽기 전용으로 확인합니다. 옛 엑셀·HEIC는 원본 내려받기를 이용하며 ZIP·OCR·자동 변환은 지원하지 않습니다. 프로그램 JSON은 위 별도 대조 기능을 이용하세요.</small></div>' +
      '<p id="foundation-notice" class="foundation-notice" role="status" aria-live="polite">' + esc(this.message) + '</p>' + (this.issues.length ? '<details open class="foundation-issues"><summary>추가하지 못한 파일 ' + this.issues.length + '개</summary><ul>' + this.issues.map(issue => "<li><strong>" + esc(issue.filename) + "</strong> — " + esc(issue.reason) + "</li>").join("") + "</ul></details>" : "") +
      '<form id="foundation-bulk-form" class="foundation-bulk"><h3>선택한 문서에 공통 정보 한 번에 적용</h3><p>문서 종류·날짜·기간·보관 위치를 함께 적용합니다. 분야와 프로그램 연결은 개별 제안을 유지합니다.</p><label class="foundation-check"><input id="foundation-bulk-context" type="checkbox"' + (this.bulkOverrideContext ? " checked" : "") + '>자료 연결도 현재 선택한 묶음·프로그램으로 변경</label><p class="foundation-muted">명시적으로 변경할 연결: ' + esc(bundle.title) + ' · ' + esc(this.program ? this.source.programs.find(program => program.sourceId === this.program)?.title || "프로그램 확인 필요" : "프로그램 공통 자료") + '</p><div class="foundation-bulk-fields"><label for="foundation-bulk-kind">공통 문서 종류<select id="foundation-bulk-kind" data-bulk-field="documentKind">' + options(kindNames, this.bulk.documentKind) + '</select></label>' +
      ["revisionDate", "appliesFrom", "appliesTo"].map((field, index) => '<label for="foundation-bulk-' + field + '">' + ["발행·개정일", "적용 시작일", "적용 종료일"][index] + '<input id="foundation-bulk-' + field + '" type="date" data-bulk-field="' + field + '" value="' + esc(this.bulk[field as "revisionDate"]) + '"></label>').join("") +
      '<label for="foundation-bulk-location">원본 보관 위치·문서 번호<input id="foundation-bulk-location" data-bulk-field="referenceLocation" maxlength="500" value="' + esc(this.bulk.referenceLocation) + '"></label><label class="foundation-check"><input id="foundation-bulk-nopersonal" type="checkbox" data-bulk-field="noPersonalData"' + (this.bulk.noPersonalData ? " checked" : "") + (personalKind(this.bulk.documentKind) ? " disabled" : "") + '>개인정보·계좌·서명 등이 없는 기준자료임을 직접 확인</label></div><div class="foundation-actions"><button type="submit"' + (!this.selectedItems().length ? " disabled" : "") + '>선택한 문서에 공통 정보 적용</button><button type="button" id="foundation-confirm-selected"' + (!this.selectedItems().length ? " disabled" : "") + '>선택한 문서의 분류 확인</button></div><small>개인별 기록·서명본은 제한 자료로 열립니다. 계약·지급 등 제한 묶음은 빈 양식·규정이며 개인내용이 없다고 확인한 경우에만 기존 프로젝트 공동 보관 대상으로 다룰 수 있습니다.</small></form>' +
      '<div class="foundation-list-header"><h3>이 창의 분류 계획 · ' + this.items.length + '개</h3><button type="button" id="foundation-select-all"' + (!this.items.some(entry => !entry.handedOff && !entry.registered) ? " disabled" : "") + '>등록·전달 전 문서 모두 선택</button></div><div class="foundation-files">' + (this.items.length ? this.items.map(entry => this.entryView(entry)).join("") : '<p class="foundation-empty">실제 파일을 추가하면 문서별로 분류·적용 기간·원본 위치를 확인할 수 있습니다.</p>') + '</div>' + this.previewView() + '<div class="foundation-actions">' + (this.hooks?.saveDocuments ? '<button type="button" class="primary" id="foundation-save-protected"' + (!saveCount ? " disabled" : "") + '>확인한 자료 ' + saveCount + '개를 비공개 보관함에 등록</button>' : "") + '<button type="button" id="foundation-open-confirmed"' + (!group.length ? " disabled" : "") + '>현재 묶음·프로그램의 한글·PDF ' + group.length + '개 편집기로 열기</button><button type="button" id="foundation-export"' + (!this.items.length ? " disabled" : "") + '>분류 계획 내려받기</button><label class="foundation-file-button secondary">분류 계획 불러오기<input id="foundation-manifest-upload" type="file" accept=".json,application/json" aria-label="분류 계획 JSON 불러오기"></label><button type="button" id="foundation-clear">이 창의 계획 비우기</button></div><p class="foundation-muted">계획 파일에는 문서 내용이 없습니다. 다시 불러오면 원본 파일을 재선택해야 합니다. 편집기로 여는 것과 비공개 보관함 등록·제출·승인은 별개입니다.</p></section>';
  }
  private bind() {
    const host = this.host!;
    host.querySelectorAll<HTMLButtonElement>("[data-foundation-bundle]").forEach(button => { button.onclick = () => this.setBundle(button.dataset.foundationBundle!); });
    host.querySelectorAll<HTMLButtonElement>("[data-foundation-navigate]").forEach(button => { button.onclick = () => this.hooks?.navigate(button.dataset.foundationNavigate!); });
    host.querySelectorAll<HTMLButtonElement>("[data-select-program]").forEach(button => { button.onclick = () => this.setProgram(button.dataset.selectProgram!); });
    const search = host.querySelector<HTMLInputElement>("#foundation-program-search")!;
    search.oninput = () => { this.search = search.value; this.paint(); };
    const day = host.querySelector<HTMLSelectElement>("#foundation-program-day")!;
    day.onchange = () => { this.day = day.value; this.paint(); };
    const active = host.querySelector<HTMLSelectElement>("#foundation-program-active")!;
    active.onchange = () => { this.active = active.value; this.paint(); };
    const context = host.querySelector<HTMLSelectElement>("#foundation-context-program")!;
    context.onchange = () => this.setProgram(context.value);
    const upload = host.querySelector<HTMLInputElement>("#foundation-document-upload")!;
    host.querySelector<HTMLButtonElement>("#foundation-top-upload")!.onclick = () => upload.click();
    upload.onchange = () => { const files = Array.from(upload.files ?? []); upload.value = ""; if (files.length) void this.addFiles(files); };
    const zone = host.querySelector<HTMLElement>("#foundation-dropzone")!;
    for (const type of ["dragenter", "dragover"]) zone.addEventListener(type, event => { if (Array.from((event as DragEvent).dataTransfer?.types ?? []).includes("Files")) { event.preventDefault(); zone.dataset.dragActive = "true"; } });
    zone.ondragleave = () => { delete zone.dataset.dragActive; };
    zone.ondrop = event => { event.preventDefault(); delete zone.dataset.dragActive; if (!this.busy) void this.addFiles(Array.from(event.dataTransfer?.files ?? [])); };
    zone.onkeydown = event => { if (event.target === zone && ["Enter", " "].includes(event.key)) { event.preventDefault(); if (!this.busy) upload.click(); } };
    const programUpload = host.querySelector<HTMLInputElement>("#foundation-program-upload")!;
    const programList = host.querySelector<HTMLDetailsElement>("#foundation-program-list")!;
    programList.ontoggle = () => { this.programListOpen = programList.open; };
    programUpload.onchange = () => { const file = programUpload.files?.[0]; programUpload.value = ""; if (file) void this.readSource(file); };
    host.querySelector<HTMLButtonElement>("#foundation-source-apply")?.addEventListener("click", () => {
      if (!this.incoming || this.busy) return;
      this.source = this.incoming; this.incoming = null; this.sourceChanged = true;
      if (!this.source.programs.some(program => program.sourceId === this.program)) this.program = "";
      this.items.forEach(entry => { entry.confirmed = false; });
      this.message = "이 창의 원본 대조 목록을 교체했습니다. 누락 ID는 다른 프로그램으로 바꾸지 않았습니다. 등록·배정·수업 회차는 생성하지 않았습니다."; this.paint();
    });
    host.querySelector<HTMLButtonElement>("#foundation-source-cancel")?.addEventListener("click", () => { this.incoming = null; this.paint(); });
    host.querySelectorAll<HTMLInputElement>("[data-select-entry]").forEach(checkbox => { checkbox.onchange = () => { checkbox.checked ? this.selected.add(checkbox.dataset.selectEntry!) : this.selected.delete(checkbox.dataset.selectEntry!); this.paint(); }; });
    host.querySelector<HTMLButtonElement>("#foundation-select-all")!.onclick = () => { this.items.filter(entry => !entry.handedOff && !entry.registered).forEach(entry => this.selected.add(entry.id)); this.paint(); };
    host.querySelectorAll<HTMLElement>("[data-edit-entry]").forEach(container => {
      const id = container.dataset.editEntry!;
      container.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-field]").forEach(control => {
        const entry = this.items.find(entry => entry.id === id);
        if (entry?.handedOff || entry?.registered) control.disabled = true;
        control.onchange = () => { try { this.updateEntry(id, { [control.dataset.field!]: control instanceof HTMLInputElement && control.type === "checkbox" ? control.checked : control.value }); this.paint(); } catch (error) { this.error(error); } };
        if (control instanceof HTMLInputElement && ["text", "search"].includes(control.type)) control.oninput = control.onchange;
      });
    });
    host.querySelectorAll<HTMLButtonElement>("[data-confirm-entry]").forEach(button => { button.onclick = () => { try { this.confirmEntries([button.dataset.confirmEntry!]); } catch (error) { this.error(error); } }; });
    host.querySelectorAll<HTMLButtonElement>("[data-open-entry]").forEach(button => { button.onclick = () => { const entry = this.items.find(entry => entry.id === button.dataset.openEntry); if (entry) void this.handoff([entry]); }; });
    host.querySelectorAll<HTMLButtonElement>("[data-preview-entry]").forEach(button => { button.onclick = () => { const entry = this.items.find(entry => entry.id === button.dataset.previewEntry); if (entry) void this.previewFile(entry); }; });
    host.querySelectorAll<HTMLButtonElement>("[data-download-entry]").forEach(button => { button.onclick = () => { const entry = this.items.find(entry => entry.id === button.dataset.downloadEntry); const file = entry && this.files.get(entry.id); if (entry && file) this.downloadBlob(file, entry.filename); }; });
    host.querySelector<HTMLButtonElement>("#foundation-preview-close")?.addEventListener("click", () => { this.releasePreview(); this.paint(); });
    host.querySelectorAll<HTMLButtonElement>("[data-remove-entry]").forEach(button => { button.onclick = () => { const id = button.dataset.removeEntry!; if (this.previewState?.entryId === id) this.releasePreview(); this.files.delete(id); this.selected.delete(id); this.items = this.items.filter(entry => entry.id !== id); this.message = "분류 계획에서 제외했습니다. 원본과 작업실 문서는 삭제하지 않았습니다."; this.paint(); }; });
    host.querySelectorAll<HTMLButtonElement>("[data-use-suggestion]").forEach(button => { button.onclick = () => { const entry = this.items.find(entry => entry.id === button.dataset.useSuggestion); const suggested = entry && suggestFoundationBundle(entry.filename); if (entry && suggested) { this.updateEntry(entry.id, { bundleId: suggested, noPersonalData: false }); this.paint(); } }; });
    host.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-bulk-field]").forEach(control => {
      control.onchange = () => {
        const key = control.dataset.bulkField!;
        this.bulk = { ...this.bulk, [key]: control instanceof HTMLInputElement && control.type === "checkbox" ? control.checked : control.value };
        if (personalKind(this.bulk.documentKind)) this.bulk.noPersonalData = false;
        this.bulkDirty = true; this.paint();
      };
      if (control instanceof HTMLInputElement && control.type === "text") control.oninput = control.onchange;
    });
    const override = host.querySelector<HTMLInputElement>("#foundation-bulk-context")!;
    override.onchange = () => { this.bulkOverrideContext = override.checked; this.bulkDirty = true; this.paint(); };
    host.querySelector<HTMLFormElement>("#foundation-bulk-form")!.onsubmit = event => {
      event.preventDefault();
      try {
        const entries = this.selectedItems();
        this.applyCommonMetadata(entries.map(entry => entry.id), this.bulk, this.bulkOverrideContext);
        this.message = entries.length + "개 문서에 공통 정보를 적용했습니다. 파일별 내용과 분류를 확인하세요."; this.paint();
      } catch (error) { this.error(error); }
    };
    host.querySelector<HTMLButtonElement>("#foundation-confirm-selected")!.onclick = () => { try { this.confirmEntries(this.selectedItems().map(entry => entry.id)); } catch (error) { this.error(error); } };
    host.querySelector<HTMLButtonElement>("#foundation-save-protected")?.addEventListener("click", () => void this.registerConfirmed());
    host.querySelector<HTMLButtonElement>("#foundation-open-confirmed")!.onclick = () => void this.openConfirmed();
    host.querySelector<HTMLButtonElement>("#foundation-export")!.onclick = () => this.downloadManifest();
    const manifest = host.querySelector<HTMLInputElement>("#foundation-manifest-upload")!;
    manifest.onchange = async () => {
      const file = manifest.files?.[0]; manifest.value = ""; if (!file || this.busy) return;
      if (file.size < 1 || file.size > manifestLimit) { this.error(new Error("분류 계획 파일은 최대 512 KB까지 불러옵니다.")); return; }
      if (this.hasPendingWork && !confirm("현재 창의 분류 계획을 바꿉니다. 먼저 내려받았는지 확인하세요. 원본 파일은 다시 선택해야 합니다.")) return;
      const token = this.generation; this.busy = true; this.paint();
      try { const raw = await file.text(); if (token === this.generation) { this.busy = false; this.restoreManifest(raw); } }
      catch (error) { if (token === this.generation) this.error(error); }
      finally { if (token === this.generation) { this.busy = false; this.paint(); } }
    };
    host.querySelector<HTMLButtonElement>("#foundation-clear")!.onclick = () => { if (!this.hasPendingWork || confirm("이 창의 파일과 분류 계획을 비웁니다. 필요한 계획을 먼저 내려받으세요. 원본 파일과 공동 보관함은 삭제하지 않습니다.")) this.clearPrivate(); };
  }
}
