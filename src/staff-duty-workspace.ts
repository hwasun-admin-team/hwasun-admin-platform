import { groups } from "./administration-catalog";
import { effectiveDutyWorkType, dutyPlanCsv, moveDutyTask, removeDutyDomain, renameDutyEntity, reorderDutyDomain, validateDutyPlan, validateDutySchedule, defaultDutySchedule, normalizeDutyRoleTitle, type DutyPlan, type DutyTask, type DutySchedule } from "./staff-duty-model";
import { createInitialDutyPlan, dutySourceNote } from "./staff-duty-seed";
import { dutyStorageKey, DutyPlanStorage, type DutySavedPlan, type DutyStorageScope } from "./staff-duty-storage";
import { dutyBoardPlan, type DutyBoardApi } from "./staff-duty-board-api";
import { dutyScheduleLabel } from "./staff-duty-progress";
import { DutyStatusWorkspace } from "./staff-duty-status-workspace";
import { addDutyChecklistItem, issueDutyInstruction, setDutySchedule, setDutyChecklistSchedule } from "./staff-duty-calendar-actions";
import { StaffDutyLayout } from "./staff-duty-layout";
import { dutyDefaultKey } from "./staff-duty-default-changes";
import "./staff-duty-workspace.css";

const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const sourceNames = { hwp: "한글 원문", site: "사이트 보완", manual: "직접 추가" };
type Dialog = { kind: "task"; id: string | null; domainId?: string | null; workType?: "primary" | "secondary" } | { kind: "domain" } | { kind: "delete-domain"; id: string } | { kind: "checklist"; taskId: string; id: string | null } | { kind: "instruction"; taskId: string | null } | null;
type Drag = { kind: "task" | "domain"; id: string } | null;
type DutyView = "plan" | "personal" | "admin";
const workNames = { primary: "주업무", secondary: "부업무", unclassified: "구분 미지정" };
const storageMessage = (error: unknown) => error instanceof Error ? error.message : "이 브라우저에 저장하지 못했습니다.";

const planningContent = (plan: DutyPlan) => JSON.stringify({ ...plan, version: undefined, progress: undefined, tips: undefined });
const boardContent = (plan: DutyPlan) => JSON.stringify({ year: plan.year, domains: plan.domains, roles: plan.roles, tasks: plan.tasks });

/** The verified common workspace may inject institution-wide structural board storage. */
export class StaffDutyWorkspace {
  constructor(private readonly sharedPage = false, private readonly onBoardSaved?: () => void) {}
  private rolePreview = true;
  setRolePreview(allowed: boolean) {
    if (allowed === this.rolePreview) return;
    this.rolePreview = allowed;
    if (!allowed && this.mode !== "plan") { this.mode = "plan"; this.draw(); }
  }
  private host: HTMLElement | null = null;
  private plan = createInitialDutyPlan();
  private savedPlan = structuredClone(this.plan);
  private defaultChanges: ReadonlyMap<string, string[]> = new Map();
  private storage: DutyPlanStorage | null = null;
  private scope: DutyStorageScope | null = null;
  private boardApi: DutyBoardApi | null = null;
  private boardReady = false;
  private boardLoading = false;
  private restoreBoardEditor: (() => void) | null = null;
  private boardRead = 0;
  private boardRevision: string | null = null;
  private boardRetry: { content: string; expected: string | null; request: string } | null = null;
  private localArchive = false;
  private suspended = false;
  private suspendedDom: DocumentFragment | null = null;
  private resumeFocusId = "";
  private memoryChanged = false;
  private generation = 0;
  private saving = false;
  private revision: string | null = null;
  private loaded = false;
  private unsaved = false;
  private conflict = false;
  private notice = "기존 4개 직책의 업무를 바탕으로 준비한 2027년 배정 초안입니다. 신규 담당에게 업무를 옮겨 보세요.";
  private warning = false;
  private showStatusNotice = false;
  private search = "";
  private domainFilter = "all";
  private sourceFilter = "all";
  private compact = false;
  private poolOpen = true;
  private selected: string | null = null;
  private dialog: Dialog = null;
  private dialogChanged = false;
  private dragging: Drag = null;
  private editing = false;
  private inlineEpoch = 0;
  private pendingInlineFocus: { selector: string; epoch: number; scope: string | null } | null = null;
  private childDragSource = false;
  private undo: DutyPlan[] = [];
  private redo: DutyPlan[] = [];
  private returnFocus: string | null = null;
  private mode: DutyView = "plan";
  private readonly layout = new StaffDutyLayout(() => !this.saving && !this.suspended && !this.editing && !this.dialog && !this.dragging);
  private readonly statusWorkspace = new DutyStatusWorkspace({
    getPlan: () => this.plan,
    apply: (next, message) => {
      if (this.conflict || this.unsaved || this.saving) { this.notice = "저장 상태를 확인한 뒤 업무 완료를 체크해 주세요."; this.warning = true; this.updateNotice(); return; }
      const planningChanged = planningContent(next) !== planningContent(this.plan);
      this.commit(next, message, planningChanged);
    },
    editTask: id => this.openDialog({ kind: "task", id }),
    editSubtitle: button => this.startEdit(button),
    editChecklist: (taskId, id) => this.openDialog({ kind: "checklist", taskId, id: id ?? null }),
    instructTask: taskId => this.openDialog({ kind: "instruction", taskId: taskId ?? null }),
    isBlocked: () => this.conflict || this.unsaved || this.saving || this.editing || this.suspended || !this.mounted,
    openRole: roleId => this.showRoleStatus(roleId),
  });
  private readonly storageListener = (event: StorageEvent) => {
    if (this.suspended || !this.scope || event.key !== dutyStorageKey(this.scope) && event.key !== null) return;
    if (!this.sharedPage && !this.host?.isConnected) return;
    if (this.boardApi) {
      // Other devices publish through the server. A local backup is never a shared revision.
      this.refreshBoard();
      return;
    }
    try {
      if (this.sharedPage && !this.loaded) { this.load(); return; }
      const latest = this.storage?.read();
      if (this.sharedPage) {
        if (this.applySharedStorageChange(latest ?? null)) this.draw();
        return;
      }
      const sameAssignments = latest && planningContent(latest.plan) === planningContent(this.plan);
      const idleStatus = this.mode !== "plan" && !this.editing && !this.dialog && !this.dialogChanged;
      const writingStatus = this.host?.querySelector("#staff-duty-status-workspace form:focus-within, #dc-popup-composer:focus-within");
      if (latest && !writingStatus && (sameAssignments || idleStatus) && !this.unsaved && !this.conflict) {
        this.plan = latest.plan; this.revision = latest.revision;
        if (!sameAssignments) { this.undo = []; this.redo = []; }
        this.notice = sameAssignments ? "다른 창의 최신 업무 진행 기록을 반영했습니다." : "다른 창의 최신 업무 배정·지시를 반영했습니다."; this.warning = false; this.showStatusNotice = true;
        if (this.editing || this.dialog) this.updateNotice(); else this.draw();
        return;
      }
    } catch { /* Preserve the active draft and use explicit recovery below. */ }
    this.flagStorageConflict();
  };

  private flagStorageConflict() {
    this.conflict = true;
    this.warning = true;
    this.notice = "다른 창에서 업무분장표를 변경했습니다. 현재 초안을 백업한 뒤 ‘다른 창 변경 불러오기’를 눌러 주세요.";
    this.closeSaveDialog();
    // Keep active Korean composition and dialog input intact.
    this.updateNotice();
  }

  private applySharedStorageChange(latest: DutySavedPlan | null) {
    const revision = latest?.revision ?? null;
    if (revision === this.revision) return false;
    const plan = latest?.plan ?? createInitialDutyPlan();
    this.rememberSavedBoard(plan);
    const writingStatus = this.host?.querySelector("#staff-duty-status-workspace form:focus-within, #dc-popup-composer:focus-within");
    if (this.unsaved || this.saving || this.editing || this.dialog || this.dragging || writingStatus) {
      this.flagStorageConflict();
      return false;
    }
    this.plan = plan;
    this.revision = revision;
    this.undo = []; this.redo = []; this.conflict = false; this.warning = false; this.showStatusNotice = false;
    return true;
  }

  get hasPendingWork() { return this.unsaved || this.memoryChanged || this.saving || this.editing || this.dialogChanged; }
  get mounted() { return !!this.host?.isConnected; }
  get boardLoaded() { return this.boardApi ? this.boardReady && !this.suspended : this.loaded; }
  savedBoard(): DutyPlan | null {
    if (this.boardApi && (this.suspended || !this.boardReady)) return null;
    if (this.suspended) return createInitialDutyPlan();
    if (!this.loaded && this.scope) this.load();
    return this.boardApi ? dutyBoardPlan(this.savedPlan) : structuredClone(this.savedPlan);
  }
  setDefaultChanges(changes: ReadonlyMap<string, string[]>) {
    this.defaultChanges = changes;
    this.host?.querySelectorAll<HTMLDetailsElement>("[data-default-change-key]").forEach(mark => {
      const latest = changes.get(mark.dataset.defaultChangeKey ?? "")?.join("\n") ?? "";
      const detail = mark.querySelector("p");
      if (detail && detail.textContent !== latest) detail.textContent = latest;
      if (mark.hidden !== !latest) mark.hidden = !latest;
    });
  }
  private rememberSavedBoard(plan: DutyPlan, notify = false) {
    if (!this.sharedPage) return;
    const boardChanged = boardContent(plan) !== boardContent(this.savedPlan);
    this.savedPlan = structuredClone(plan);
    if ((boardChanged || notify) && this.onBoardSaved) {
      const generation = this.generation;
      queueMicrotask(() => { if (generation === this.generation && !this.suspended) this.onBoardSaved?.(); });
    }
  }
  private scopeKey() { return `${this.generation}:${this.scope ? dutyStorageKey(this.scope) : "memory"}`; }
  setScope(scope: DutyStorageScope | null, boardApi?: DutyBoardApi) {
    const before = this.scope ? dutyStorageKey(this.scope) : null, after = scope ? dutyStorageKey(scope) : null;
    const resuming = this.suspended;
    if (before !== after) this.clearPrivate();
    this.scope = scope ? { ...scope } : null; this.suspended = false;
    const previousApi = this.boardApi;
    this.boardApi = this.sharedPage && this.scope ? boardApi ?? null : null;
    if (previousApi !== this.boardApi) { this.restoreBoardEditor?.(); this.boardRead++; this.boardLoading = false; }
    if (this.boardApi && (this.boardApi !== previousApi || resuming || !this.boardReady)) {
      this.load();
      this.refreshBoard();
    }
    if (this.sharedPage && this.scope) window.addEventListener("storage", this.storageListener);
    if (this.host && this.suspendedDom && before === after) { this.host.replaceChildren(this.suspendedDom); this.suspendedDom = null; this.bind(); if (this.mode === "plan") this.layout.attach(this.host); if (this.editing || this.dialogChanged || this.dialog) { if (this.sharedPage) this.load(); return; } }
    if (this.host) { this.load(); this.draw(); }
    else if (resuming && this.sharedPage && this.scope && this.loaded) this.load();
  }
  suspend() {
    this.restoreBoardEditor?.();
    if (this.suspended) return; this.pendingInlineFocus = null; this.layout.detach(); this.dragging = null; this.childDragSource = false; this.suspended = true; this.generation++;
    this.boardRead++; this.boardLoading = false;
    this.closeSaveDialog();
    if (this.saving) { this.saving = false; this.unsaved = true; this.conflict = true; this.notice = "접근 재확인 중 저장 결과를 확인하지 못했습니다. 현재 초안을 백업한 뒤 최신 저장값을 확인해 주세요."; this.warning = true; }
    if (this.host) { this.resumeFocusId = this.host.contains(document.activeElement) ? (document.activeElement as HTMLElement).id : ""; this.suspendedDom = document.createDocumentFragment(); this.suspendedDom.append(...Array.from(this.host.childNodes)); this.host.innerHTML = '<section class="dp-notice" role="status">계정·기관 접근을 다시 확인하고 있습니다. 이전 업무 계획과 입력 내용은 확인 전 화면에서 닫았습니다.</section>'; }
  }
  clearPrivate() {
    this.restoreBoardEditor?.();
    this.closeSaveDialog();
    this.boardRead++; this.boardApi = null; this.boardReady = false; this.boardLoading = false;
    this.boardRevision = null; this.boardRetry = null; this.localArchive = false; this.defaultChanges = new Map();
    if (this.sharedPage) window.removeEventListener("storage", this.storageListener);
    this.pendingInlineFocus = null; this.layout.clear(); this.dragging = null; this.childDragSource = false; this.inlineEpoch++; this.generation++; this.statusWorkspace.clearPrivate(); this.plan = createInitialDutyPlan(); this.storage = null; this.scope = null; this.revision = null; this.loaded = false; this.suspended = false; this.suspendedDom = null; this.resumeFocusId = ""; this.saving = false; this.memoryChanged = false; this.unsaved = false; this.conflict = false; this.dialog = null; this.dialogChanged = false; this.editing = false; this.search = ""; this.domainFilter = "all"; this.sourceFilter = "all"; this.compact = false; this.undo = []; this.redo = []; this.selected = null; this.mode = "plan";
    this.rememberSavedBoard(this.plan);
    this.notice = "직책 기준의 업무분장 미리보기입니다. 이 창의 초안은 서버 공유·실제 계정 권한과 별개입니다."; this.warning = false; this.showStatusNotice = false;
    if (this.host) this.draw();
  }
  view() { return '<div id="staff-duty-workspace" class="duty-planner" aria-label="통합 업무분장 편집"></div>'; }
  mount(host: HTMLElement) {
    this.host = host;
    if (this.suspended) { host.innerHTML = '<p role="status">계정·기관 접근 확인 후 업무 계획을 다시 표시합니다.</p>'; return; }
    if (this.suspendedDom) {
      host.replaceChildren(this.suspendedDom); this.suspendedDom = null; this.bind(); if (this.mode === "plan") this.layout.attach(host);
      window.removeEventListener("storage", this.storageListener); window.addEventListener("storage", this.storageListener);
      if (this.resumeFocusId) host.querySelector<HTMLElement>(`#${CSS.escape(this.resumeFocusId)}`)?.focus();
      // Keep the restored inline field (including IME text) until it commits or cancels.
      if (this.editing) return;
      if (this.mode !== "plan") { const statusHost = host.querySelector<HTMLElement>("#staff-duty-status-workspace"); if (statusHost) this.statusWorkspace.mount(statusHost, this.mode); }
      if (this.dialogChanged || this.dialog) return;
    }
    if (!this.loaded && !this.sharedPage) {
      const view = new URLSearchParams(window.location.search).get("dutyView");
      if (view === "personal" || view === "admin") this.mode = view;
    }
    this.load();
    window.removeEventListener("storage", this.storageListener);
    window.addEventListener("storage", this.storageListener);
    this.draw();
  }
  unmount() { this.restoreBoardEditor?.(); this.closeSaveDialog(); this.pendingInlineFocus = null; this.childDragSource = false; this.layout.detach(); if (!this.sharedPage) window.removeEventListener("storage", this.storageListener); this.statusWorkspace.unmount(); this.host = null; this.dragging = null; }
  leave() {
    if (this.saving) { this.notice = "브라우저 저장이 끝난 뒤 이동해 주세요."; this.warning = true; this.updateNotice(); return false; }
    if (!this.finishInlineForNavigation()) return false;
    if (this.dialogChanged && !window.confirm("작성 중인 업무가 있습니다. 이 입력을 닫고 이동할까요?")) return false;
    if (this.unsaved && !window.confirm(this.sharedPage ? "업무분장표에서 저장하지 않은 변경을 버리고 이동할까요?" : "브라우저에 저장하지 못한 변경이 있습니다. 먼저 초안 백업을 권장합니다. 그래도 이동할까요?")) return false;
    if (this.memoryChanged && !window.confirm("이 창에만 있는 업무 계획·진행 변경이 있습니다. 백업하지 않고 이동할까요?")) return false;
    this.closeSaveDialog(); this.dialog = null; this.dialogChanged = false;
    return true;
  }

  private load() {
    if (this.loaded) {
      if (this.boardApi) return;
      if (this.storage && (this.sharedPage || !this.unsaved && !this.conflict)) {
        try {
          const latest = this.storage.read();
          if (this.sharedPage) { this.applySharedStorageChange(latest); return; }
          if ((latest?.revision ?? null) !== this.revision) {
            this.plan = latest?.plan ?? createInitialDutyPlan(); this.revision = latest?.revision ?? null;
            this.undo = []; this.redo = []; this.conflict = false;
            this.notice = "이 브라우저에 저장된 최신 초안을 불러왔습니다."; this.warning = false;
          }
        } catch (error) { this.blockStorage(error); }
      }
      return;
    }
    this.loaded = true;
    if (!this.scope) { this.storage = null; this.notice = "이 창의 업무분장 미리보기입니다. 다른 기기와 공유되지 않으며 닫기 전에 백업 파일로 보관하세요."; return; }
    try {
      this.storage = new DutyPlanStorage(window.localStorage, this.scope);
      const saved = this.storage.read();
      if (saved) {
        this.plan = saved.plan; this.revision = saved.revision;
        this.rememberSavedBoard(this.plan);
        if (!this.sharedPage) this.notice = "이 브라우저에 저장된 업무분장 초안을 불러왔습니다.";
      }
    } catch (error) {
      if (!this.boardApi) this.blockStorage(error);
      else this.storage = null;
    }
  }

  refreshBoard() { void this.readBoard(false); }

  private lockBoardEditor() {
    const host = this.host;
    if (!host) return;
    host.inert = true;
    host.setAttribute("aria-busy", "true");
    const restore = () => {
      if (this.restoreBoardEditor !== restore) return;
      this.restoreBoardEditor = null;
      host.inert = false;
      host.removeAttribute("aria-busy");
    };
    this.restoreBoardEditor = restore;
    return restore;
  }

  private async readBoard(discard: boolean) {
    const api = this.boardApi;
    if (!api || this.suspended || this.saving || this.boardLoading) return;
    const identity = this.scopeKey(), read = ++this.boardRead;
    const current = () => this.scopeKey() === identity && this.boardApi === api && this.boardRead === read && !this.suspended;
    this.boardLoading = true;
    const restoreEditor = discard ? this.lockBoardEditor() : undefined;
    try {
      const saved = await api.read();
      if (!current()) return;
      const revision = saved?.revision ?? null;
      if (this.boardReady && this.boardRevision === revision && !discard) return;
      const recovered = !!saved && saved.revision === this.boardRetry?.request
        && boardContent(saved.plan) === this.boardRetry.content && boardContent(this.plan) === this.boardRetry.content;
      if (!discard && !recovered && (this.hasPendingWork || this.dialog || this.dragging)) {
        this.conflict = true; this.warning = true;
        this.notice = "기관 저장본이 변경됐습니다. 현재 편집본을 백업한 뒤 최신 기관 저장본을 다시 불러오세요.";
        if (saved) this.rememberSavedBoard(saved.plan);
        this.closeSaveDialog(); this.updateNotice();
        return;
      }
      let local: DutySavedPlan | null = null;
      try { local = this.storage?.read() ?? null; } catch { /* Keep an unreadable local backup untouched. */ }
      this.localArchive = !!(local && saved && boardContent(saved.plan) !== boardContent(local.plan));
      if (this.storage) {
        try { this.localArchive ||= !!window.localStorage.getItem(this.storage.key + ":before-institution"); } catch { /* Browser storage is optional. */ }
      }
      const working = recovered ? this.plan : saved?.plan ?? local?.plan ?? createInitialDutyPlan();
      this.plan = working;
      this.revision = local?.revision ?? null;
      if (local && saved && !recovered) {
        // The browser may have private progress referencing tasks removed on another device.
        try {
          this.plan = validateDutyPlan({ ...working, progress: local.plan.progress, instructions: local.plan.instructions,
            tips: local.plan.tips, handoffs: local.plan.handoffs });
        } catch { /* The complete legacy plan remains available as a separate backup. */ }
      }
      this.boardRevision = revision; this.boardReady = true; this.boardRetry = null;
      this.unsaved = false; this.memoryChanged = false; this.conflict = false; this.warning = false;
      this.dialog = null; this.editing = false; this.dialogChanged = false; this.undo = []; this.redo = [];
      this.notice = saved ? "기관에 저장된 업무분장표를 불러왔습니다." : "아직 기관 저장본이 없습니다. 현재 분장표를 확인한 뒤 저장하면 다른 기기에서도 열 수 있습니다.";
      this.showStatusNotice = true;
      this.rememberSavedBoard(this.plan, true);
      this.draw();
    } catch (error) {
      if (!current()) return;
      if ((error as {code?: string} | null)?.code === "access") {
        this.boardReady = false; this.onBoardSaved?.();
      }
      this.warning = true; this.conflict = true; this.notice = storageMessage(error);
      if (this.boardReady) this.updateNotice(); else this.draw();
    } finally {
      restoreEditor?.();
      if (current()) {
        this.boardLoading = false;
        if (!this.boardReady && !this.suspended) this.draw();
        if (discard) this.host?.querySelector<HTMLElement>(this.conflict ? "#dp-reload" : "#dp-save-state")?.focus({ preventScroll: true });
      }
    }
  }

  private async saveBoard() {
    const api = this.boardApi;
    if (!api || !this.canSave()) return;
    const localPlan = structuredClone(this.plan);
    const plan = dutyBoardPlan(localPlan);
    const identity = this.scopeKey(), expected = this.boardRevision, content = boardContent(plan);
    const current = () => this.scopeKey() === identity && this.boardApi === api && !this.suspended;
    if (this.boardRetry?.content !== content || this.boardRetry.expected !== expected) {
      this.boardRetry = { content, expected, request: crypto.randomUUID() };
    }
    const request = this.boardRetry.request;
    this.boardRead++; this.boardLoading = false; this.saving = true;
    try {
      const saved = await api.save(plan, expected, request);
      if (!current()) return;
      this.boardRevision = saved.revision; this.boardRetry = null; this.unsaved = false; this.memoryChanged = false;
      this.warning = false; this.showStatusNotice = true; this.notice = "기관에 업무분장표를 저장했습니다. 다른 기기에서도 같은 분장표를 열 수 있습니다.";
      this.rememberSavedBoard(localPlan, true);
      try {
        if (!this.storage) throw new Error();
        this.archiveBeforeReplacement(localPlan);
        const backup = await this.storage.saveExclusive(localPlan, this.revision, current);
        if (current()) this.revision = backup.revision;
      } catch {
        if (current()) this.notice += " 이 기기의 백업은 갱신하지 못했습니다.";
      }
    } catch (error) {
      if (!current()) return;
      const code = (error as {code?: string} | null)?.code;
      this.warning = true; this.showStatusNotice = true; this.notice = storageMessage(error);
      this.conflict = code === "conflict" || code === "access";
      if (code === "access") { this.boardReady = false; this.onBoardSaved?.(); }
      if (this.conflict) this.notice += " 현재 초안을 유지했습니다. 최신 기관 저장본을 다시 불러와 주세요.";
    } finally {
      if (current()) { this.saving = false; this.draw(); this.host?.querySelector<HTMLElement>(this.conflict ? "#dp-reload" : this.canSave() ? "#dp-save" : "#dp-save-state")?.focus({preventScroll:true}); }
    }
  }

  private archiveBeforeReplacement(next: DutyPlan) {
    if (!this.storage || !this.boardApi) return;
    const previous = this.storage.read();
    if (!previous || boardContent(previous.plan) === boardContent(next)) return;
    const key = this.storage.key + ":before-institution";
    if (!window.localStorage.getItem(key)) window.localStorage.setItem(key, JSON.stringify(previous.plan));
    this.localArchive = true;
  }
  private blockStorage(error: unknown) {
    this.warning = true; this.conflict = true;
    this.notice = `${storageMessage(error)} 기존 저장값은 보존합니다. 변경 전 백업을 확인해 주세요.`;
  }
  private async persist(confirmed = false) {
    if (confirmed && this.boardApi) { await this.saveBoard(); return; }
    if (this.saving || this.suspended || !this.unsaved) return;
    if (!this.scope && !this.sharedPage) { this.unsaved = false; this.memoryChanged = true; this.warning = false; return; }
    const identity = this.scopeKey(), expected = this.revision, plan = structuredClone(this.plan);
    this.saving = true;
    try {
      if (this.conflict) throw new Error("다른 창 변경 또는 기존 저장값을 먼저 확인해 주세요.");
      if (!this.storage) throw new Error("브라우저 저장소를 사용할 수 없습니다. 초안 백업으로 보관해 주세요.");
      this.archiveBeforeReplacement(plan);
      const saved = await this.storage.saveExclusive(plan, expected, () => this.scopeKey() === identity && !this.suspended);
      if (this.scopeKey() !== identity || this.suspended) return;
      this.revision = saved.revision; this.unsaved = false; this.memoryChanged = false; this.warning = false;
      this.rememberSavedBoard(saved.plan);
      if (confirmed) { this.notice = "업무분장표 변경을 저장했습니다."; this.showStatusNotice = true; }
    } catch (error) {
      if (this.scopeKey() !== identity || this.suspended) return;
      if (this.boardApi) {
        this.unsaved = false; this.memoryChanged = true; this.warning = true; this.showStatusNotice = true;
        this.notice = "직책별 미리보기 기록을 이 기기에 저장하지 못했습니다. 현재 기록은 창을 닫기 전에 백업할 수 있습니다.";
        return;
      }
      this.unsaved = true; this.warning = true; this.notice = `${storageMessage(error)} 현재 변경은 이 창에 유지합니다. 초안 백업 후 저장 상태를 확인해 주세요.`;
      if (this.sharedPage && this.storage) {
        try {
          const latest = this.storage.read();
          if ((latest?.revision ?? null) !== expected) {
            this.conflict = true;
            this.rememberSavedBoard(latest?.plan ?? createInitialDutyPlan());
          }
        } catch { this.conflict = true; }
      }
    } finally {
      if (this.scopeKey() === identity && !this.suspended) {
        this.saving = false;
        this.draw();
        if (confirmed && document.activeElement === document.body) {
          const focus = this.canSave() ? "#dp-save" : this.conflict ? "#dp-reload" : "#dp-save-state";
          this.host?.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
        }
      }
    }
  }
  private commit(next: DutyPlan, message: string, history = true) {
    if (this.saving || this.suspended || this.restoreBoardEditor) return;
    try {
      next = validateDutyPlan(next);
      if (JSON.stringify(next) === JSON.stringify(this.plan)) { this.draw(); return; }
      if (history) { this.undo.push(structuredClone(this.plan)); this.undo = this.undo.slice(-40); this.redo = []; }
      const manualSave = this.sharedPage && (this.unsaved || this.mode === "plan" || boardContent(next) !== boardContent(this.plan));
      this.plan = next; this.unsaved = !manualSave || JSON.stringify(next) !== JSON.stringify(this.savedPlan);
      if (!this.conflict) { this.notice = message; this.warning = false; this.showStatusNotice = !manualSave; }
      if (!manualSave) void this.persist();
      this.draw();
    } catch (error) { this.notice = storageMessage(error); this.warning = true; this.updateNotice(); }
  }
  private restoreHistory(snapshot: DutyPlan) {
    snapshot = structuredClone(snapshot);
    const roleIds = new Set(snapshot.roles.map(role => role.id));
    const handoffs = new Map([...(snapshot.handoffs ?? []), ...(this.plan.handoffs ?? [])].map(entry => [entry.id, entry]));
    const notes = [...handoffs.values(), ...(this.plan.tips ?? [])];
    const protectedTasks = new Set([...notes, ...this.plan.progress, ...this.plan.instructions].map(event => event.taskId));
    for (const current of this.plan.tasks) {
      if (!protectedTasks.has(current.id) || current.roleId && !roleIds.has(current.roleId)) continue;
      let restored = snapshot.tasks.find(task => task.id === current.id);
      if (!restored) { restored = structuredClone(current); snapshot.tasks.push(restored); }
      const protectedItems = new Set(this.plan.progress.filter(event => event.taskId === current.id).map(event => event.checklistItemId));
      for (const record of notes) if (record.taskId === current.id && record.itemId) protectedItems.add(record.itemId);
      for (const item of current.checklist) if (protectedItems.has(item.id) && !restored.checklist.some(value => value.id === item.id)) {
        restored.checklist.push({ ...structuredClone(item), schedule: null });
      }
      if (restored.domainId && !snapshot.domains.some(domain => domain.id === restored!.domainId)) {
        const domain = this.plan.domains.find(domain => domain.id === restored!.domainId);
        if (domain) snapshot.domains.push(structuredClone(domain));
      }
    }
    const taskIds = new Set(snapshot.tasks.map(task => task.id));
    const events = new Map([...snapshot.progress, ...this.plan.progress].map(event => [event.id, event]));
    const instructions = new Map([...snapshot.instructions, ...this.plan.instructions].map(event => [event.id, event]));
    return { ...snapshot, tips: this.plan.tips?.filter(tip => roleIds.has(tip.authorRoleId) && taskIds.has(tip.taskId)), ...(handoffs.size ? { version: 5 as const, handoffs: [...handoffs.values()] } : {}), progress: [...events.values()].filter(event => taskIds.has(event.taskId) && roleIds.has(event.roleId) && roleIds.has(event.byRoleId)), instructions: [...instructions.values()].filter(event => taskIds.has(event.taskId) && roleIds.has(event.toRoleId) && roleIds.has(event.byRoleId)) };
  }
  private nextScheduleVersion(taskId: string) {
    const snapshots = [this.plan, ...this.undo, ...this.redo];
    return 1 + Math.max(0, ...snapshots.flatMap(plan => plan.tasks.filter(task => task.id === taskId).map(task => task.scheduleVersion)), ...this.plan.progress.filter(event => event.taskId === taskId).map(event => event.scheduleVersion));
  }
  private viewTabs() {
    if (this.sharedPage) return "";
    const tabs: Array<[DutyView, string]> = [["plan", "업무분장표"]];
    if (this.rolePreview) {
      tabs.push(["personal", "나의 업무"]);
      tabs.push(["admin", "관리자 현황"]);
    }
    return `<nav class="dp-view-tabs" role="tablist" aria-label="업무분장과 진행 현황">${tabs.map(([mode, title]) => `<button type="button" role="tab" id="dp-view-${mode}" aria-selected="${this.mode === mode}" aria-controls="dp-current-view" tabindex="${this.mode === mode ? "0" : "-1"}" data-duty-view="${mode}">${title}</button>`).join("")}</nav>`;
  }
  private selectView(mode: DutyView) {
    if (mode !== "plan" && (this.sharedPage || !this.rolePreview)) return;
    if (!this.finishInlineForNavigation()) return;
    this.mode = mode;
    if (!this.sharedPage) {
      const url = new URL(window.location.href); url.searchParams.set("dutyView", mode); window.history.replaceState(null, "", url);
    }
    this.draw();
    this.host?.querySelector<HTMLElement>(`#dp-view-${mode}`)?.focus({ preventScroll: true });
  }
  private showRoleStatus(roleId: string) { this.statusWorkspace.setRole(roleId); this.selectView("personal"); }
  private statusPanel() {
    return `<section id="dp-current-view" role="tabpanel" aria-labelledby="dp-view-${this.mode}">${this.noticeMarkup()}${this.statusWorkspace.view()}</section>`;
  }
  private noticeVisible() { return this.warning || this.showStatusNotice || !this.sharedPage && this.mode === "plan"; }
  private noticeMarkup() {
    return `<div id="dp-notice" class="dp-notice${this.warning ? " dp-warning" : ""}" role="status" ${this.noticeVisible() ? "" : "hidden"}>${this.noticeVisible() ? esc(this.notice) : ""}</div><div class="dp-actions"><button type="button" id="dp-reload" ${this.conflict ? "" : "hidden"}>${this.boardApi ? "최신 기관 저장본 다시 불러오기" : "다른 창 변경 불러오기"}</button>${this.localArchive ? '<button type="button" id="dp-local-archive">이전 브라우저 초안 백업</button>' : ""}${!this.sharedPage && this.unsaved && !this.conflict ? '<button type="button" id="dp-save-retry">브라우저 저장 다시 시도</button>' : ""}</div>`;
  }
  private saveStateLabel() {
    if (this.saving) return this.boardApi && this.mode === "plan" ? "기관에 저장 중" : "저장 중";
    if (this.unsaved) return this.sharedPage ? "미저장 변경 있음" : "저장 확인 필요";
    if (this.boardApi) return this.boardRevision ? "기관 저장본" : "기관에 처음 저장할 초안";
    return this.scope ? "현재 계정·기관의 브라우저 초안" : "이 창의 초안 · 미공유";
  }
  private canSave() {
    return this.sharedPage && (!this.boardApi || this.boardReady) && (this.unsaved || !!this.boardApi && !this.boardRevision)
      && !this.conflict && !this.saving && !this.suspended;
  }
  private saveButton() {
    return this.sharedPage ? `<button type="button" id="dp-save" class="primary" aria-haspopup="dialog" ${this.canSave() ? "" : "disabled"}>저장</button>` : "";
  }
  private saveDialogMarkup() {
    if (!this.sharedPage) return "";
    return `<dialog id="dp-save-dialog" class="dp-save-dialog" aria-labelledby="dp-save-title"><h2 id="dp-save-title">변경된 내용을 저장하시겠습니까?</h2>${this.boardApi ? "<p>기관에 업무분장표를 저장하면 다른 기기에서도 직책·업무·배정·일정을 확인할 수 있습니다. 이전 개인 진행 기록은 이 브라우저에 보관합니다.</p>" : ""}<div class="dp-actions"><button type="button" id="dp-save-cancel" autofocus><span aria-hidden="true">X</span> 취소</button><button type="button" id="dp-save-confirm" class="primary"><span aria-hidden="true">O</span> 저장</button></div></dialog>`;
  }
  private closeSaveDialog() {
    this.host?.querySelector<HTMLDialogElement>("#dp-save-dialog[open]")?.close();
  }
  private updateNotice() {
    const node = this.host?.querySelector<HTMLElement>("#dp-notice");
    if (node) { node.textContent = this.noticeVisible() ? this.notice : ""; node.classList.toggle("dp-warning", this.warning); node.hidden = !this.noticeVisible(); }
    const badge = this.host?.querySelector<HTMLElement>("#dp-save-state");
    if (badge) badge.textContent = this.saveStateLabel();
    const save = this.host?.querySelector<HTMLButtonElement>("#dp-save");
    if (save) save.disabled = !this.canSave();
    const reload = this.host?.querySelector<HTMLElement>("#dp-reload");
    if (reload) reload.hidden = !this.conflict;
  }
  private matches(task: DutyTask) {
    const query = this.search.trim().toLocaleLowerCase("ko-KR");
    return (!query || `${task.title} ${task.origin.title} ${task.origin.role} ${normalizeDutyRoleTitle(task.origin.role)} ${task.origin.detail ?? ""} ${task.checklist.map(item => item.title).join(" ")}`.toLocaleLowerCase("ko-KR").includes(query))
      && (this.domainFilter === "all" || (this.domainFilter === "other" ? task.domainId === null : task.domainId === this.domainFilter))
      && (this.sourceFilter === "all" || task.origin.kind === this.sourceFilter);
  }
  private activeFilterLabels() {
    const labels: string[] = [];
    if (this.search !== "") labels.push(`검색: ${this.search.trim() || "공백 입력"}`);
    if (this.domainFilter !== "all") labels.push(`영역: ${this.domainFilter === "other" ? "기타" : this.plan.domains.find(domain => domain.id === this.domainFilter)?.title ?? "선택한 영역"}`);
    if (this.sourceFilter !== "all") labels.push(`출처: ${sourceNames[this.sourceFilter as keyof typeof sourceNames] ?? "선택한 출처"}`);
    if (this.compact) labels.push("빈 영역 숨김");
    return labels;
  }
  private filterSummary() {
    const labels = this.activeFilterLabels(), count = this.plan.tasks.filter(task => this.matches(task)).length;
    return `<div class="dp-filter-summary-bar"><p id="dp-filter-summary" role="status" aria-live="polite" data-active-filter-count="${labels.length}"><strong>${labels.length ? "적용된 필터" : "필터 없음"}</strong>${labels.map(label => `<span class="dp-filter-chip">${esc(label)}</span>`).join("")}<span id="dp-filter-result-count">조건에 맞는 업무 ${count}개 / 전체 ${this.plan.tasks.length}개</span></p><button type="button" id="dp-filter-reset" ${labels.length ? "" : "disabled"}>필터 초기화</button></div>`;
  }
  private resetPlannerFilters() {
    if (this.saving || this.suspended) return;
    this.search = ""; this.domainFilter = "all"; this.sourceFilter = "all"; this.compact = false;
    this.preserveDraw("dp-search", 0);
  }
  private editable(kind: "role" | "domain" | "task", id: string, title: string, css: string) {
    return `<button type="button" class="${css}" data-edit-kind="${kind}" data-edit-id="${esc(id)}" title="더블클릭 또는 F2로 이름 수정">${esc(title)}</button>`;
  }
  private defaultChange(taskId: string, itemId: string | null) {
    if (!this.sharedPage) return "";
    const key = dutyDefaultKey(taskId, itemId), changes = this.defaultChanges.get(key);
    return `<details class="staff-duty-default-change" data-default-change-key="${esc(key)}"${changes?.length ? "" : " hidden"}><summary>현장 기본값 변경</summary><p>${esc(changes?.join("\n"))}</p></details>`;
  }
  private cardChildren(task: DutyTask) {
    if (!task.checklist.length) return "";
    return `<ul class="dp-card-children" aria-label="${esc(task.title)} 세부업무">${task.checklist.map(item => `<li class="dp-card-child" data-work-type="${effectiveDutyWorkType(task, item) ?? "unclassified"}" data-parent-task-id="${esc(task.id)}" data-child-id="${esc(item.id)}"><button type="button" class="dp-card-child-title" draggable="false" data-edit-checklist-name="${esc(item.id)}" data-parent-task-id="${esc(task.id)}" data-child-id="${esc(item.id)}" data-edit-kind="checklist" data-edit-id="${esc(item.id)}" aria-label="${esc(item.title)} · ${workNames[effectiveDutyWorkType(task, item) ?? "unclassified"]} · 세부업무 이름 수정" title="더블클릭 또는 F2로 세부업무 이름 수정">${esc(item.title)}</button>${this.defaultChange(task.id, item.id)}</li>`).join("")}</ul>`;
  }
  private card(task: DutyTask) {
    const description = task.workType === "primary" ? "주업무. 초록색 왼쪽 테두리." : task.workType === "secondary" ? "부업무. 보라색 왼쪽 테두리." : "주·부업무 구분 미지정.";
    return `<article class="dp-card${this.selected === task.id ? " is-selected" : ""}" data-work-type="${task.workType ?? "unclassified"}" draggable="true" data-drag-task="${esc(task.id)}" data-task-id="${esc(task.id)}" aria-label="${esc(task.title)}" aria-description="${description} 일정과 배정은 업무 설정에서 확인할 수 있습니다." tabindex="0"><div>${this.editable("task", task.id, task.title, "dp-card-title")}</div>${this.defaultChange(task.id, null)}${this.cardChildren(task)}<div class="dp-card-footer"><button type="button" class="dp-card-menu" data-task-edit="${esc(task.id)}" aria-label="${esc(task.title)} 업무 설정" title="주·부업무, 반복 일정과 배정 설정">설정</button></div></article>`;
  }
  private dropzone(domainId: string | null, roleId: string | null, tasks: DutyTask[], label: string) {
    return `<div class="dp-dropzone" data-drop-domain="${esc(domainId ?? "")}" data-drop-role="${esc(roleId ?? "")}" aria-label="${esc(label)}">${tasks.length ? tasks.map(task => this.card(task)).join("") : '<span class="dp-empty">업무를 여기에 놓으세요</span>'}</div>`;
  }
  private domainHeading(domain: { id: string | null; title: string; menuKey: string | null }) {
    const id = esc(domain.id ?? ""), name = esc(domain.title);
    const original = groups.find(group => group.key === domain.menuKey)?.label;
    const occupied = this.plan.tasks.some(task => task.domainId === domain.id);
    const remove = domain.id ? `<button type="button" id="dp-delete-domain-${id}" class="dp-domain-action dp-domain-remove" data-delete-domain="${id}" aria-label="${name} 업무 구분 제거"${occupied ? ' disabled aria-description="이 구분에 업무가 남아 있습니다." title="이 구분의 업무를 다른 구분으로 옮긴 뒤 삭제해 주세요."' : ""}>− 구분</button>` : "";
    const create = (["primary", "secondary"] as const).map(workType => `<button type="button" id="dp-new-in-${id}-${workType}" class="dp-domain-action dp-domain-add" data-new-in="${id}" data-new-work-type="${workType}" aria-label="${name} 구분에 ${workNames[workType]} 추가">＋ ${workNames[workType]}</button>`).join("");
    return `<th scope="row" class="dp-domain-th">
      ${domain.id ? `<div class="dp-domain-handle" draggable="true" data-drag-domain="${id}"><span class="dp-domain-grip" aria-hidden="true">⠿</span><button type="button" class="dp-domain-title" draggable="true" data-edit-kind="domain" data-edit-id="${id}" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" aria-description="Alt 키와 위·아래 방향키로 구분 순서를 바꿉니다." title="끌어서 순서 이동 · 더블클릭 또는 F2로 이름 수정">${name}</button></div>` : "<strong>기타</strong>"}
      ${original ? `<span class="dp-domain-original">사이트: ${esc(original)}</span>` : '<span class="dp-domain-original">분류 검토 중</span>'}
      <div class="dp-domain-tools">${create}${remove}</div>
    </th>`;
  }
  private table() {
    const rows = [...this.plan.domains, { id: null, title: "기타", menuKey: null }].filter(domain => this.domainFilter === "all" || (this.domainFilter === "other" ? domain.id === null : domain.id === this.domainFilter));
    const body = rows.filter(domain => !this.compact || this.plan.tasks.some(task => task.domainId === domain.id && task.roleId && this.matches(task))).map(domain => {
      return `<tr data-domain-row="${esc(domain.id ?? "")}">${this.domainHeading(domain)}${this.plan.roles.map(role => `<td class="dp-cell">${this.dropzone(domain.id, role.id, this.plan.tasks.filter(task => task.domainId === domain.id && task.roleId === role.id && this.matches(task)), `${domain.title} · ${role.title} 배정 칸`)}</td>`).join("")}</tr>`;
    }).join("");
    return `<div class="dp-board" role="region" aria-label="업무분장표 가로·세로 스크롤" tabindex="0"><table class="dp-table" aria-label="5인 통합 업무분장표"><caption class="sd-visually-hidden">${this.plan.year}년 업무 영역별 5개 직책의 통합 업무분장표. 업무를 다른 칸으로 끌어 분류와 담당을 변경할 수 있습니다.</caption><colgroup><col class="dp-domain-column">${this.plan.roles.map(() => '<col>').join("")}</colgroup><thead><tr><th scope="col" class="dp-domain-heading"><span>업무 구분</span><span class="dp-domain-original">사이드바 기준</span><button type="button" id="dp-add-domain" class="dp-domain-action" aria-label="업무 구분 추가">＋ 구분</button></th>${this.plan.roles.map(role => `<th scope="col" class="dp-role-heading${role.id === "new-role" ? " dp-new-role" : ""}" data-drop-role-header="${esc(role.id)}">${this.editable("role", role.id, role.title, "dp-role-title")}<span class="dp-role-count">${this.plan.tasks.filter(task => task.roleId === role.id).length}개 업무${role.id === "new-role" ? " · 증원" : ""}</span>${!this.sharedPage && this.rolePreview ? `<button type="button" class="dp-role-status" data-role-status="${esc(role.id)}" aria-label="${esc(role.title)} 업무현황">업무현황 →</button>` : ""}</th>`).join("")}</tr></thead><tbody>${body || `<tr><td colspan="6" class="dp-empty">조건에 맞는 배정 업무가 없습니다. 검색·필터를 확인하거나 빈 영역 숨기기를 해제하세요.</td></tr>`}</tbody></table></div>`;
  }
  private pool() {
    const unassigned = this.plan.tasks.filter(task => !task.roleId && this.matches(task));
    const unclassified = unassigned.filter(task => !task.domainId);
    const classified = unassigned.filter(task => task.domainId);
    const section = (title: string, tasks: DutyTask[]) => `<section class="dp-pool-section"><h3>${title} <span>${tasks.length}</span></h3>${tasks.length ? tasks.map(task => this.card(task)).join("") : '<p class="dp-empty">남은 업무가 없습니다.</p>'}</section>`;
    return `<aside class="dp-pool" data-drop-pool="true" aria-label="기타·미배정 업무 창"><header class="dp-pool-header"><div class="dp-pool-layout-tools"><button type="button" id="dp-pool-move-handle" aria-label="기타·미배정 창 이동" aria-describedby="dp-pool-move-help" title="끌어서 이동 · 방향키 이동 · Home 초기화"><span aria-hidden="true">⠿</span> 창 이동</button><button type="button" id="dp-pool-reset" aria-label="기타·미배정 창 위치 초기화">위치 초기화</button></div><span id="dp-pool-move-help" class="sd-visually-hidden">손잡이를 끌거나 방향키로 창을 이동합니다. Shift와 방향키는 빠르게 이동하고 Home은 오른쪽 기본 위치로 돌립니다.</span><h2>기타·미배정 <span>${this.plan.tasks.filter(task => !task.roleId).length}</span></h2><p class="dp-pool-desc">업무를 이 창 어디에나 놓으면 미배정으로 돌아옵니다. 표의 직책 칸으로 끌거나 설정에서도 배정할 수 있습니다.</p></header><div class="dp-pool-drop" data-drop-pool="true" aria-label="기타·미배정으로 되돌리기">배정을 풀 업무를 여기에 놓으세요</div><div class="dp-pool-body">${section("분류할 업무", unclassified)}${section("담당을 정할 업무", classified)}</div></aside>`;
  }
  private boardFrame() {
    return `<div class="dp-board-frame"><div class="dp-board-layout-tools"><button type="button" id="dp-board-reset" aria-label="업무분장표 기본 크기로">기본 크기</button></div>${this.table()}<button type="button" id="dp-board-resize-handle" aria-label="업무분장표 크기 조절" aria-describedby="dp-board-resize-key-help" title="대각선으로 끌어 크기 조절 · 방향키 · Home 초기화"><span aria-hidden="true">◢</span></button><span id="dp-board-resize-key-help" class="sd-visually-hidden">손잡이를 대각선으로 끌어 너비와 높이를 조절합니다. 방향키로도 조절할 수 있고 Shift는 빠르게, Home은 기본 크기로 돌립니다.</span><span id="dp-layout-status" class="sd-visually-hidden" role="status" aria-live="polite"></span></div>`;
  }
  private printTable() {
    const rows = [...this.plan.domains, { id: null, title: "기타", menuKey: null }];
    const items = (domainId: string | null, roleId: string | null) => this.plan.tasks.filter(task => task.domainId === domainId && task.roleId === roleId).map(task => `<div>${esc(task.title)}<small> · ${workNames[task.workType ?? "unclassified"]} · ${esc(dutyScheduleLabel(task.schedule))}</small>${task.checklist.length ? `<ul>${task.checklist.map(item => `<li>${esc(item.title)} · ${workNames[effectiveDutyWorkType(task, item) ?? "unclassified"]}</li>`).join("")}</ul>` : ""}</div>`).join("");
    return `<section class="dp-print-only"><h1>${this.plan.year}년 통합 업무분장표 · 검토 초안</h1><p>화순장애인평생교육원 · 직책 기준 배정 · 원문과 사이트 보완 업무 통합</p><table><thead><tr><th scope="col">업무 구분</th>${this.plan.roles.map(role => `<th>${esc(role.title)}</th>`).join("")}<th>기타·미배정</th></tr></thead><tbody>${rows.map(domain => `<tr><th>${esc(domain.title)}</th>${this.plan.roles.map(role => `<td>${items(domain.id, role.id)}</td>`).join("")}<td>${items(domain.id, null)}</td></tr>`).join("")}</tbody></table><p>원문: 파일명 ${dutySourceNote.filenameDate} / 문서 제목 ${dutySourceNote.documentDate}. 배정 초안이며 실제 계정 권한은 변경하지 않습니다.</p></section>`;
  }
  private draw() {
    if (!this.host || this.suspended) return;
    this.closeSaveDialog();
    this.layout.detach();
    if (this.boardApi && !this.boardReady) {
      this.host.innerHTML = this.boardLoading
        ? '<p class="dp-notice" role="status">기관에 저장된 업무분장표를 확인하고 있습니다.</p>'
        : `<p class="dp-notice dp-warning" role="alert">${esc(this.notice)}</p><button type="button" id="dp-reload">최신 기관 저장본 다시 불러오기</button>`;
      this.host.querySelector<HTMLButtonElement>("#dp-reload")?.addEventListener("click", () => {
        if (this.hasPendingWork && !window.confirm("현재 미저장 입력을 닫고 최신 기관 저장본을 불러올까요?")) return;
        void this.readBoard(true); this.draw();
      });
      return;
    }
    this.host.classList.toggle("dp-status-mode", this.mode !== "plan");
    const board = this.host.querySelector<HTMLElement>(".dp-board"), pool = this.host.querySelector<HTMLElement>(".dp-pool-body");
    const scroll = { top: board?.scrollTop ?? 0, left: board?.scrollLeft ?? 0, pool: pool?.scrollTop ?? 0 };
    const sourceCount = this.plan.tasks.filter(task => task.origin.kind === "hwp").length;
    const heading = this.sharedPage ? '<h2>업무분장표</h2>'
      : `<div><p class="dp-eyebrow">PEOPLE & RESPONSIBILITIES</p><h1>${this.mode === "plan" ? "통합 업무분장" : this.mode === "personal" ? "나의 업무" : "관리자 업무 현황"}</h1><p>${this.mode === "plan" ? "업무를 한눈에 보고, 다섯 명의 역할을 함께 설계합니다." : "인계·업무 팁·지시는 현재 브라우저의 계획에 기록됩니다. 직책을 선택해 일정과 진행 상황을 확인하세요."}</p></div>`;
    const planLabel = this.sharedPage ? "" : ' role="tabpanel" aria-labelledby="dp-view-plan"';
    this.host.innerHTML = `<header class="dp-heading">${heading}<div class="dp-heading-actions">${this.mode === "plan" ? `<label for="dp-year">계획 연도<input id="dp-year" type="number" min="2000" max="2200" value="${this.plan.year}" aria-label="계획 연도"></label>` : `<span>${this.plan.year}년 계획</span><button type="button" id="dp-backup">업무·진행 기록 백업</button>`}${this.saveButton()}<span class="dp-local-badge" id="dp-save-state"${this.sharedPage ? ' role="status" tabindex="-1"' : ""}>${this.saveStateLabel()}</span></div></header>${this.viewTabs()}${this.mode === "plan" ? `<section id="dp-current-view"${planLabel}><div class="dp-summary"><div class="dp-summary-item"><span>배정 직책</span><strong>${this.plan.roles.length}<small>개</small></strong></div><div class="dp-summary-item"><span>통합 업무</span><strong>${this.plan.tasks.length}<small>개</small></strong></div><div class="dp-summary-item"><span>배정된 업무</span><strong>${this.plan.tasks.filter(task => task.roleId).length}<small>개</small></strong></div><div class="dp-summary-item"><span>기타·미배정</span><strong>${this.plan.tasks.filter(task => !task.roleId).length}<small>개</small></strong></div></div><div class="dp-toolbar"><div class="dp-actions"><button type="button" id="dp-add-task" class="primary">＋ 업무 추가</button><button type="button" id="dp-toggle-pool" aria-expanded="${this.poolOpen}">기타 창 ${this.poolOpen ? "접기" : "열기"}</button><button type="button" id="dp-undo" ${!this.undo.length ? "disabled" : ""} aria-label="업무분장 되돌리기">↶ 되돌리기</button><button type="button" id="dp-redo" ${!this.redo.length ? "disabled" : ""} aria-label="업무분장 다시 실행">↷</button></div><div class="dp-actions"><button type="button" id="dp-backup">초안 백업</button><button type="button" id="dp-import">백업 불러오기</button><button type="button" id="dp-csv">Excel CSV</button><button type="button" id="dp-print">A4 업무분장표 인쇄·PDF</button><input type="file" id="dp-import-file" accept="application/json,.json" hidden></div></div><div class="dp-toolbar dp-filters"><label class="dp-search"><span class="sd-visually-hidden">업무 검색</span><input id="dp-search" type="search" placeholder="업무명·원문 직책 찾기" value="${esc(this.search)}" aria-label="업무 검색"></label><label><span class="sd-visually-hidden">업무 영역 필터</span><select id="dp-domain-filter" aria-label="업무 영역 필터"><option value="all">전체 영역</option>${this.plan.domains.map(domain => `<option value="${esc(domain.id)}" ${this.domainFilter === domain.id ? "selected" : ""}>${esc(domain.title)}</option>`).join("")}<option value="other" ${this.domainFilter === "other" ? "selected" : ""}>기타</option></select></label><label><span class="sd-visually-hidden">업무 출처 필터</span><select id="dp-source-filter" aria-label="업무 출처 필터"><option value="all">모든 출처</option>${Object.entries(sourceNames).map(([kind, label]) => `<option value="${kind}" ${this.sourceFilter === kind ? "selected" : ""}>${label}</option>`).join("")}</select></label><label class="dp-compact"><input type="checkbox" id="dp-compact" ${this.compact ? "checked" : ""}> 빈 영역 숨기기</label></div>${this.filterSummary()}<div class="dp-work-legend" aria-label="업무 왼쪽 테두리 범례"><span class="dp-work-legend-item work-primary">초록 테두리 · 주업무</span><span class="dp-work-legend-item work-secondary">보라 테두리 · 부업무</span></div>${this.noticeMarkup()}<div class="dp-layout${this.poolOpen ? "" : " pool-hidden"}">${this.boardFrame()}${this.poolOpen ? this.pool() : ""}</div><details class="dp-source-note"><summary>원문·분류 기준과 저장 안내</summary><p>기존 업무분장 ${sourceCount}개와 사이트 보완제안을 구분했습니다. 원문의 상위 업무는 각 박스의 상세·배정에서 확인할 수 있습니다. 같은 담임업무도 원문 직책별로 각각 보존합니다.</p><p>원문 파일명 날짜 ${dutySourceNote.filenameDate} / 문서 안 제목 날짜 ${dutySourceNote.documentDate}. 신규 담당의 배정은 미정입니다. 분류되지 않은 업무는 기타에서 검토하세요.</p><p>${this.boardApi ? "저장한 업무분장표는 기관의 승인된 계정에서 다른 기기로도 열 수 있습니다. 이전 개인 진행·인계 기록은 이 브라우저의 백업으로 보관할 수 있습니다." : "이 초안은 서버 공동 원장과 별개입니다. 권한 확인 후에는 현재 계정·기관의 브라우저에 저장하며, 미연결 미리보기는 이 창에서만 유지합니다."} 주·부 구분과 반복 일정은 원문에서 추정하지 않습니다. 주·월 반복 업무는 해당 일자의 전날부터 예정 목록에 표시됩니다. ${this.boardApi ? "현재 편집본은 ‘초안 백업’으로도 내려받을 수 있습니다." : "다른 기기에서 이어서 작업하려면 ‘초안 백업’ 후 파일을 불러오세요."} 실제 직원 명부·로그인 권한·결재 직책은 변경하지 않습니다. 이름 수정은 표의 표시명만 바꾸며 사이트 메뉴를 바꾸지 않습니다. 업무 개수는 업무량이나 난이도의 평가가 아닙니다.</p></details></section>` : this.statusPanel()}${this.printTable()}${this.dialogView()}${this.saveDialogMarkup()}`;
    this.bind();
    if (this.mode !== "plan") {
      const statusHost = this.host.querySelector<HTMLElement>("#staff-duty-status-workspace");
      if (statusHost) this.statusWorkspace.mount(statusHost, this.mode);
    } else this.statusWorkspace.unmount();
    if (this.saving) {
      this.host.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement>("input,select,textarea,button").forEach(control => {
        if (!control.closest("dialog.dc-duty-popup")) control.disabled = true;
      });
      this.host.querySelectorAll<HTMLElement>("[draggable]").forEach(item => item.draggable = false);
    }
    if (this.mode === "plan") this.layout.attach(this.host);
    const nextBoard = this.host.querySelector<HTMLElement>(".dp-board"), nextPool = this.host.querySelector<HTMLElement>(".dp-pool-body");
    if (nextBoard) { nextBoard.scrollTop = scroll.top; nextBoard.scrollLeft = scroll.left; }
    if (nextPool) nextPool.scrollTop = scroll.pool;
    if (this.dialog) { this.host.querySelector<HTMLElement>(".dp-dialog")?.focus(); this.host.querySelector<HTMLElement>(this.dialog.kind === "delete-domain" ? "#dp-dialog-cancel" : "#dp-dialog-title")?.focus(); }
    this.restoreInlineFocus();
  }
  private preserveDraw(id: string, start?: number | null) {
    this.draw();
    const input = this.host?.querySelector<HTMLInputElement>(`#${id}`);
    input?.focus();
    if (start !== null && start !== undefined && (input?.type === "search" || input?.type === "text")) input.setSelectionRange(start, start);
  }
  private move(taskId: string, domainId: string | null, roleId: string | null, beforeId?: string) {
    const task = this.plan.tasks.find(task => task.id === taskId); if (!task) return;
    try {
      const targetRole = this.plan.roles.find(role => role.id === roleId)?.title ?? "기타·미배정";
      this.selected = taskId;
      this.commit(moveDutyTask(this.plan, taskId, { domainId, roleId }, beforeId), `‘${task.title}’ 업무를 ${targetRole}${roleId ? "에 배정했습니다." : "으로 옮겼습니다."}`);
    } catch (error) { this.notice = storageMessage(error); this.warning = true; this.updateNotice(); }
  }
  private reorderDomain(domainId: string, beforeId: string | null, restoreFocus = false) {
    if (this.saving || this.suspended || this.editing || this.dialog || domainId === beforeId) return;
    const order = this.plan.domains;
    const index = order.findIndex(domain => domain.id === domainId);
    if (index < 0 || (order[index + 1]?.id ?? null) === beforeId) return;
    const next = reorderDutyDomain(this.plan, domainId, beforeId);
    if (restoreFocus) this.pendingInlineFocus = {
      selector: `[data-drag-domain="${CSS.escape(domainId)}"] .dp-domain-title`,
      epoch: this.inlineEpoch,
      scope: this.scope ? dutyStorageKey(this.scope) : null,
    };
    this.commit(next, "업무 구분 순서를 바꿨습니다.");
  }
  private restoreInlineFocus() {
    const pending = this.pendingInlineFocus;
    if (!pending || this.saving) return;
    this.pendingInlineFocus = null;
    if (pending.epoch !== this.inlineEpoch || pending.scope !== (this.scope ? dutyStorageKey(this.scope) : null) || this.suspended || this.editing || this.dialog || this.unsaved && !this.sharedPage || this.conflict || !this.host?.isConnected) return;
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement && active !== this.host) return;
    this.host.querySelector<HTMLButtonElement>(pending.selector)?.focus({ preventScroll: true });
  }
  private finishInlineForNavigation() {
    if (this.editing) this.host?.querySelector<HTMLElement>(".dp-inline-input")?.blur();
    if (!this.editing && !this.saving) return true;
    this.notice = "한글 입력이나 브라우저 저장이 끝난 뒤 이동해 주세요. 작성 내용은 그대로 유지합니다.";
    this.warning = true; this.updateNotice();
    if (this.editing) this.host?.querySelector<HTMLElement>(".dp-inline-input")?.focus({ preventScroll: true });
    return false;
  }
  private startEdit(button: HTMLButtonElement) {
    if (this.editing || this.saving || this.suspended || this.dialog || !this.host?.isConnected || !this.host.contains(button)) return;
    const kind = button.dataset.editKind as "role" | "domain" | "task" | "checklist", id = button.dataset.editId!;
    const parentId = kind === "task" ? id : button.dataset.parentTaskId;
    const addSubtitle = button.hasAttribute("data-dc-add-subtitle");
    const trayEditor = addSubtitle || button.hasAttribute("data-dc-select-task");
    const parentTask = parentId ? this.plan.tasks.find(task => task.id === parentId) : undefined;
    if (trayEditor && (this.mode !== "personal" || !parentTask || parentTask.roleId !== this.statusWorkspace.selectedRole || this.conflict || this.unsaved)) return;
    const entity = kind === "checklist" ? parentTask?.checklist.find(item => item.id === id)
      : kind === "task" ? parentTask : (kind === "role" ? this.plan.roles : this.plan.domains).find(item => item.id === id);
    if (!entity && !addSubtitle) return;
    const originalTitle = entity?.title ?? "";
    const epoch = this.inlineEpoch, scope = this.scope ? dutyStorageKey(this.scope) : null;
    let selector = `[data-edit-kind="${kind}"][data-edit-id="${id}"]`;
    if (addSubtitle) selector = `[data-dc-add-subtitle="${parentId}"]`;
    else if (trayEditor) selector = `[data-dc-select-task="${parentId}"][data-edit-kind="${kind}"][data-edit-id="${id}"]`;
    else if (kind === "checklist") selector = `[data-edit-checklist-name][data-parent-task-id="${parentId}"][data-child-id="${id}"]`;
    this.editing = true;
    const field = document.createElement(kind === "task" || kind === "checklist" ? "textarea" : "input");
    field.id = "dp-inline-editor"; field.className = `dp-inline-input${kind === "checklist" ? " dp-child-inline-input" : ""}`; field.value = originalTitle;
    field.maxLength = kind === "task" ? 1000 : kind === "checklist" ? 300 : 100;
    if (addSubtitle) field.placeholder = "세부업무 이름";
    field.setAttribute("aria-label", addSubtitle ? "새 세부업무 이름" : kind === "role" ? "직책명 수정" : kind === "domain" ? "영역명 수정" : kind === "checklist" ? "세부업무명 수정" : "업무명 수정");
    const draggable = button.closest<HTMLElement>("[draggable=true]"); if (draggable) draggable.draggable = false;
    const statusHost = trayEditor ? button.closest<HTMLElement>("#staff-duty-status-workspace") : null;
    if (trayEditor) {
      const parentCard = button.closest<HTMLElement>("[data-dc-parent-task]")!;
      parentCard.draggable = false;
      if (addSubtitle) {
        const cardTitle = parentCard.querySelector(":scope > .dc-task-select")!;
        cardTitle.after(field);
        button.hidden = true;
      } else button.replaceWith(field);
      field.enterKeyHint = "done";
    } else button.replaceWith(field);
    field.focus(); field.select();
    let done = false, composing = false, pendingBlur = false;
    // A status or calendar action can redraw this field before the IME emits its final text.
    const compositionEvents = ["pointerdown", "click", "input", "change"];
    const keepComposition = (event: Event) => {
      if (event.target === field || !composing || !field.isConnected) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type === "input" || event.type === "change") {
        const control = event.target;
        if (control instanceof HTMLInputElement) {
          if (control.type === "checkbox") control.checked = control.defaultChecked;
          else control.value = control.defaultValue;
        }
        if (control instanceof HTMLSelectElement) control.selectedIndex = Math.max(0, Array.from(control.options).findIndex(option => option.defaultSelected));
      }
      field.focus({ preventScroll: true });
    };
    const finish = (cancel = false, restoreFocus = false) => {
      if (done || this.suspended) return;
      if (epoch !== this.inlineEpoch || scope !== (this.scope ? dutyStorageKey(this.scope) : null) || !this.host?.isConnected || !this.host.contains(field)) { done = true; return; }
      done = true; this.editing = false;
      if (restoreFocus) this.pendingInlineFocus = { selector, epoch, scope };
      try {
        if (!cancel && field.value.trim() !== originalTitle) {
          if (addSubtitle) {
            this.commit(addDutyChecklistItem(this.plan, parentId!, field.value), "세부업무를 추가했습니다.");
          } else if (kind === "checklist") {
            const next = structuredClone(this.plan), item = next.tasks.find(task => task.id === parentId)?.checklist.find(item => item.id === id);
            if (!item) throw new Error("이 세부업무를 찾지 못했습니다. 최신 업무분장을 확인해 주세요.");
            item.title = field.value.trim();
            this.commit(validateDutyPlan(next), "세부업무 이름을 수정했습니다. 기존 배정·일정·진행 기록은 보존됩니다.");
          } else this.commit(renameDutyEntity(this.plan, kind, id, field.value), "표시 이름을 수정했습니다. 원문 출처는 보존됩니다.");
        } else this.draw();
      } catch (error) { this.warning = true; this.notice = storageMessage(error); this.draw(); }
      this.restoreInlineFocus();
    };
    field.addEventListener("compositionstart", () => {
      composing = true;
      for (const type of compositionEvents) statusHost?.addEventListener(type, keepComposition, true);
    });
    field.addEventListener("compositionend", () => {
      composing = false;
      for (const type of compositionEvents) statusHost?.removeEventListener(type, keepComposition, true);
      if (pendingBlur) { pendingBlur = false; finish(); }
    });
    field.onblur = () => { if (composing) pendingBlur = true; else finish(); };
    field.onkeydown = event => {
      if (composing || event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") { event.preventDefault(); finish(true, true); }
      if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); finish(false, true); }
    };
  }
  private openDialog(dialog: Dialog) {
    this.returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement.getAttribute("data-task-edit") ?? document.activeElement.id : null;
    this.dialog = dialog; this.dialogChanged = false; this.draw();
  }
  private closeDialog() {
    if (this.dialogChanged && !window.confirm("입력한 내용을 저장하지 않고 닫을까요?")) return;
    this.dialog = null; this.dialogChanged = false; this.draw();
    const button = this.returnFocus && (this.host?.querySelector<HTMLElement>(`[data-task-edit="${CSS.escape(this.returnFocus)}"]`) || this.host?.querySelector<HTMLElement>(`#${CSS.escape(this.returnFocus)}`));
    (button || this.host?.querySelector<HTMLElement>("#dp-add-task"))?.focus();
  }
  private scheduleSettings(task?: DutyTask | null, fallback: DutySchedule = defaultDutySchedule(), initialWorkType?: "primary" | "secondary") {
    const schedule = task?.schedule ?? fallback;
    const workType = task?.workType ?? initialWorkType;
    const recurring = ["daily", "weekly", "monthly"].includes(schedule.kind);
    const start = "startDate" in schedule ? schedule.startDate : `${this.plan.year}-01-01`;
    const end = "endDate" in schedule ? schedule.endDate ?? "" : "";
    const weekdays = schedule.kind === "weekly" ? schedule.weekdays : [];
    const monthdays = schedule.kind === "monthly" ? schedule.days.join(", ") : "";
    const dates = schedule.kind === "dates" ? schedule.dates.join(", ") : "";
    return `<label for="dp-dialog-worktype">주·부업무 구분<select id="dp-dialog-worktype"${initialWorkType ? " required" : ""}>${initialWorkType ? "" : '<option value="">구분 미지정</option>'}<option value="primary" ${workType === "primary" ? "selected" : ""}>주업무 · 초록</option><option value="secondary" ${workType === "secondary" ? "selected" : ""}>부업무 · 보라</option></select></label>
      <fieldset class="dp-schedule-settings"><legend>반복 일정</legend>
        <label for="dp-dialog-repeat">반복 단위<select id="dp-dialog-repeat">${([["none", "상시 또는 한 번"], ["weekly", "주간 반복 · 여러 요일"], ["monthly", "월간 반복 · 여러 날짜"], ["daily", "일 단위"], ["dates", "이번만 · 지정한 날짜들"]] as const).map(([kind, label]) => `<option value="${kind}" ${schedule.kind === kind ? "selected" : ""}>${label}</option>`).join("")}</select></label>
        <div class="dp-schedule-fields" data-schedule-kinds="none" ${schedule.kind === "none" ? "" : "hidden"}><label for="dp-schedule-due">마감일 · 선택<input id="dp-schedule-due" type="date" min="${this.plan.year}-01-01" max="${this.plan.year}-12-31" value="${schedule.kind === "none" ? schedule.dueDate ?? "" : ""}"></label><p class="dp-field-hint">날짜를 비우면 계획 연도의 상시 업무로 확인합니다.</p></div>
        <div class="dp-schedule-fields" data-schedule-kinds="daily weekly monthly" ${recurring ? "" : "hidden"}><label for="dp-schedule-start">반복 시작일<input id="dp-schedule-start" type="date" value="${start}"></label><label for="dp-schedule-end">반복 종료일 · 선택<input id="dp-schedule-end" type="date" value="${end}"></label></div>
        <div data-schedule-kinds="weekly" ${schedule.kind === "weekly" ? "" : "hidden"}><p class="dp-field-hint">반복할 요일을 모두 고르세요. 월·화·목처럼 떨어진 요일도 가능합니다.</p><div class="dp-weekday-options">${["월", "화", "수", "목", "금", "토", "일"].map((day, index) => `<label class="dp-weekday-option"><input id="dp-schedule-weekday-${index + 1}" data-weekday="${index + 1}" type="checkbox" ${weekdays.includes(index + 1) ? "checked" : ""}>${day}</label>`).join("")}</div></div>
        <div data-schedule-kinds="monthly" ${schedule.kind === "monthly" ? "" : "hidden"}><label for="dp-schedule-monthdays">매월 작업할 날짜<input id="dp-schedule-monthdays" class="dp-monthday-input" type="text" placeholder="예: 5, 10, 25" value="${monthdays}"></label><p class="dp-field-hint">가장 늦은 작업일이 마감일입니다. 없는 날짜는 그 달의 마지막 날로 맞춥니다.</p></div>
        <div data-schedule-kinds="dates" ${schedule.kind === "dates" ? "" : "hidden"}><label for="dp-schedule-dates">작업 날짜들<input id="dp-schedule-dates" class="dp-dates-input" type="text" placeholder="2027-01-04, 2027-01-05" value="${dates}"></label></div>
        <div data-schedule-kinds="daily" ${schedule.kind === "daily" ? "" : "hidden"}><label class="dp-daily-weekdays"><input type="checkbox" id="dp-schedule-weekdays" ${schedule.kind === "daily" && schedule.weekdaysOnly ? "checked" : ""}> 평일만 반복 · 월~금</label></div>
        ${task?.extraDates?.length ? `<p class="dp-field-hint">이번만 추가한 작업일 · ${esc(task.extraDates.join(" · "))}</p>` : ""}
        <p class="dp-field-hint">달력에 박스를 놓아 날짜를 더할 수도 있습니다. 같은 주·월의 여러 작업일은 한 회차로 진행률을 계산합니다.</p><p class="dp-schedule-preview" id="dp-schedule-preview" aria-live="polite">${esc(dutyScheduleLabel(schedule))}</p>
      </fieldset>`;
  }
  private readSchedule(): DutySchedule {
    const value = (id: string) => this.host!.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`)!.value;
    const kind = value("dp-dialog-repeat");
    if (kind === "none") return validateDutySchedule({ kind, dueDate: value("dp-schedule-due") || null });
    const split = (input: string) => input.split(/[,，;\s]+/).map(item => item.trim()).filter(Boolean);
    if (kind === "dates") return validateDutySchedule({ kind, dates: split(value("dp-schedule-dates")) });
    const dates = { startDate: value("dp-schedule-start"), endDate: value("dp-schedule-end") || null };
    if (kind === "daily") return validateDutySchedule({ kind, ...dates, weekdaysOnly: this.host!.querySelector<HTMLInputElement>("#dp-schedule-weekdays")!.checked });
    if (kind === "weekly") return validateDutySchedule({ kind, ...dates, weekdays: Array.from(this.host!.querySelectorAll<HTMLInputElement>("[data-weekday]:checked")).map(input => Number(input.dataset.weekday)) });
    return validateDutySchedule({ kind, ...dates, days: split(value("dp-schedule-monthdays")).map(Number) });
  }
  private updateScheduleForm() {
    const fieldset = this.host?.querySelector<HTMLElement>(".dp-schedule-settings"), kind = this.host?.querySelector<HTMLSelectElement>("#dp-dialog-repeat")?.value;
    if (!fieldset || !kind) return;
    fieldset.querySelectorAll<HTMLElement>("[data-schedule-kinds]").forEach(group => {
      const visible = group.dataset.scheduleKinds!.split(" ").includes(kind); group.hidden = !visible;
      group.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input,select").forEach(input => input.disabled = !visible);
    });
    const start = fieldset.querySelector<HTMLInputElement>("#dp-schedule-start"); if (start) start.required = ["daily", "weekly", "monthly"].includes(kind);
    const monthdays = fieldset.querySelector<HTMLInputElement>("#dp-schedule-monthdays"); if (monthdays) monthdays.required = kind === "monthly";
    const explicit = fieldset.querySelector<HTMLInputElement>("#dp-schedule-dates"); if (explicit) explicit.required = kind === "dates";
    const preview = fieldset.querySelector<HTMLElement>("#dp-schedule-preview");
    if (preview) try { preview.textContent = dutyScheduleLabel(this.readSchedule()); } catch { preview.textContent = "작업 요일·날짜와 반복 범위를 확인해 주세요."; }
  }
  private extraDialog(title: string, body: string, submit: string, submitId?: string) {
    return `<div class="dp-modal-backdrop"><section class="dp-dialog" role="dialog" aria-modal="true" aria-labelledby="dp-dialog-heading" tabindex="-1"><header class="dp-dialog-header"><h2 id="dp-dialog-heading">${title}</h2><button type="button" id="dp-dialog-close" aria-label="편집 닫기">×</button></header><form id="dp-dialog-form" class="dp-form">${body}<div class="dp-dialog-actions"><button type="button" id="dp-dialog-cancel">취소</button><button type="submit" class="primary"${submitId ? ` id="${esc(submitId)}"` : ""}>${submit}</button></div><p id="dp-dialog-error" role="alert"></p></form></section></div>`;
  }
  private deleteDomainDialog(domainId: string) {
    const domain = this.plan.domains.find(value => value.id === domainId); if (!domain) return "";
    return this.extraDialog("업무 구분 제거", `<p id="dp-domain-delete-impact">비어 있는 ‘${esc(domain.title)}’ 구분을 제거할까요?</p>`, "구분 제거", "dp-domain-delete-confirm");
  }
  private checklistDefinition(task: DutyTask) {
    return `<section class="dp-checklist-definition"><header><h3>세부업무 체크리스트 <small>${task.checklist.length}개</small></h3></header><p class="dp-field-hint">상위 업무 대신 세부업무 각각의 완료로 진행률을 계산합니다. 날짜는 나의 업무 달력에서 따로 배치할 수 있습니다.</p><ul class="dp-checklist-rows">${task.checklist.map(item => `<li><span>${esc(item.title)}</span><span class="dp-worktype-badge work-${effectiveDutyWorkType(task, item) ?? "unclassified"}">${workNames[effectiveDutyWorkType(task, item) ?? "unclassified"]}${item.workType ? "" : " · 상위 구분 따름"}</span><button type="button" data-edit-checklist="${esc(item.id)}" data-checklist-task="${esc(task.id)}">수정</button></li>`).join("")}</ul><div class="dp-checklist-add"><label for="dp-checklist-new-title">세부업무 이름<input id="dp-checklist-new-title" maxlength="300" placeholder="예: 영수증 취합, 지출 전표 입력"></label><button type="button" id="dp-add-checklist-inline">세부업무 추가</button></div></section>`;
  }
  private checklistDialog(taskId: string, itemId: string | null) {
    const task = this.plan.tasks.find(task => task.id === taskId);
    if (!task) return "";
    const item = task.checklist.find(item => item.id === itemId), schedule = item?.schedule ?? task.schedule;
    const extraDates = [...new Set([...(item?.schedule ? [] : task.extraDates ?? []), ...(item?.extraDates ?? [])])].sort();
    return this.extraDialog(item ? "세부업무 수정" : "세부업무 추가", `<p>${esc(task.title)} · ${esc(this.plan.roles.find(role => role.id === task.roleId)?.title ?? "미배정")}</p><label for="dp-dialog-title">세부업무 이름<textarea id="dp-dialog-title" rows="2" maxlength="300" required>${esc(item?.title ?? "")}</textarea></label><label for="dp-checklist-worktype">주·부업무 구분<select id="dp-checklist-worktype"><option value="">상위 업무 구분 따름</option><option value="primary" ${item?.workType === "primary" ? "selected" : ""}>주업무 · 초록</option><option value="secondary" ${item?.workType === "secondary" ? "selected" : ""}>부업무 · 보라</option></select></label><p id="dp-checklist-schedule-summary" class="dp-field-hint" data-schedule-kind="${schedule.kind}">${item?.schedule ? "세부업무에 별도로 지정한 일정" : "상위 업무에서 이어받은 일정"} · ${esc(dutyScheduleLabel(schedule))}${extraDates.length ? ` · 이번만 추가한 작업일 ${esc(extraDates.join(" · "))}` : ""}. 이름·주·부 구분을 수정해도 이 일정은 유지됩니다. 별도 날짜는 달력에서 이 세부업무 박스를 원하는 날에 놓아 지정합니다.</p>${item?.schedule || item?.extraDates?.length ? `<button type="button" id="dp-checklist-reset-dates">상위 업무의 날짜 따르기</button>` : ""}`, item ? "세부업무 수정 적용" : "세부업무 추가");
  }
  private instructionSettings(task?: DutyTask | null) {
    const reference = this.statusWorkspace.selectedDate;
    const dueDate = reference?.startsWith(`${this.plan.year}-`) ? reference : `${this.plan.year}-01-01`;
    return this.scheduleSettings(task, { kind: "none", dueDate });
  }

  private instructionDialog(taskId: string | null) {
    const task = this.plan.tasks.find(task => task.id === taskId);
    const roleOptions = (selected: string | null) => this.plan.roles.map(role => `<option value="${esc(role.id)}" ${selected === role.id ? "selected" : ""}>${esc(role.title)}</option>`).join("");
    return this.extraDialog("업무 지시", `<label for="dp-instruction-task">지시할 업무<select id="dp-instruction-task"><option value="">새 업무로 지시</option>${this.plan.tasks.map(value => `<option value="${esc(value.id)}" ${value.id === task?.id ? "selected" : ""}>${esc(value.title)}</option>`).join("")}</select></label><label for="dp-dialog-title">업무명<textarea id="dp-dialog-title" rows="2" maxlength="1000" ${task ? "readonly" : ""} required>${esc(task?.title ?? "")}</textarea></label><label for="dp-dialog-domain">업무 구분<select id="dp-dialog-domain"><option value="">기타</option>${this.plan.domains.map(domain => `<option value="${esc(domain.id)}" ${task?.domainId === domain.id ? "selected" : ""}>${esc(domain.title)}</option>`).join("")}</select></label><label for="dp-dialog-role">담당 직책<select id="dp-dialog-role" required><option value="">담당 직책 선택</option>${roleOptions(task?.roleId ?? null)}</select></label><label for="dp-instruction-by">지시자 직책 · 미리보기<select id="dp-instruction-by">${this.plan.roles.filter(role => ["director", "administration-lead", "administration"].includes(role.id)).map(role => `<option value="${esc(role.id)}">${esc(role.title)}</option>`).join("") || roleOptions(this.plan.roles[0].id)}</select></label><label for="dp-instruction-message">지시 내용<textarea id="dp-instruction-message" class="dp-instruction-message" rows="3" maxlength="2000" placeholder="무엇을 언제까지 진행할지 적어 주세요." required></textarea></label><div id="dp-instruction-settings">${this.instructionSettings(task)}</div><p class="dp-field-hint">새 일일업무의 마감은 선택한 기준일입니다. 이 브라우저의 ‘나의 업무’에서 해당 직책을 선택하면 지시를 읽고 완료를 체크할 수 있습니다.</p>`, "업무 지시 등록");
  }
  private dialogView() {
    const dialog = this.dialog; if (!dialog) return "";
    if (dialog.kind === "checklist") return this.checklistDialog(dialog.taskId, dialog.id);
    if (dialog.kind === "instruction") return this.instructionDialog(dialog.taskId);
    if (dialog.kind === "delete-domain") return this.deleteDomainDialog(dialog.id);
    const task = dialog.kind === "task" && dialog.id ? this.plan.tasks.find(task => task.id === dialog.id) : null;
    const domainId = task ? task.domainId : dialog.kind === "task" ? dialog.domainId : null;
    const initialWorkType = dialog.kind === "task" ? dialog.workType : undefined;
    const title = dialog.kind === "domain" ? "업무 구분 추가" : task ? "업무 상세·배정" : initialWorkType ? `${workNames[initialWorkType]} 추가` : "새 업무 추가";
    return `<div class="dp-modal-backdrop"><section class="dp-dialog" role="dialog" aria-modal="true" aria-labelledby="dp-dialog-heading" tabindex="-1">
      <header class="dp-dialog-header"><h2 id="dp-dialog-heading">${title}</h2><button type="button" id="dp-dialog-close" aria-label="편집 닫기">×</button></header>
      <form id="dp-dialog-form" class="dp-form"><label for="dp-dialog-title">${dialog.kind === "domain" ? "구분명" : "업무명"}<textarea id="dp-dialog-title" rows="2" maxlength="${dialog.kind === "domain" ? 100 : 1000}" required>${esc(task?.title ?? "")}</textarea></label>
      ${dialog.kind === "task" ? `<label for="dp-dialog-domain">업무 구분<select id="dp-dialog-domain"><option value="">기타 · 분류 검토</option>${this.plan.domains.map(domain => `<option value="${esc(domain.id)}" ${domainId === domain.id ? "selected" : ""}>${esc(domain.title)}</option>`).join("")}</select></label>
        <label for="dp-dialog-role">담당 직책<select id="dp-dialog-role"><option value="">미배정</option>${this.plan.roles.map(role => `<option value="${esc(role.id)}" ${task?.roleId === role.id ? "selected" : ""}>${esc(role.title)}</option>`).join("")}</select></label>
        ${this.scheduleSettings(task, undefined, initialWorkType)}
        ${task ? this.checklistDefinition(task) : ""}
        ${task ? `<aside class="dp-origin"><strong>${sourceNames[task.origin.kind]}</strong><p>원래 상위 업무: ${esc(task.origin.title)}</p><p>기존 담당 직책 · 현재 명칭: ${esc(normalizeDutyRoleTitle(task.origin.role) || "없음")}</p><p>${esc(task.origin.detail ?? "")}</p></aside>` : '<p class="dp-pool-desc">직접 추가한 업무로 표시됩니다. 직책을 정하지 않으면 기타·미배정 창에 보관됩니다.</p>'}` : '<p>추가한 영역은 이 업무분장표에서만 사용합니다. 사이트의 사이드바 메뉴는 바뀌지 않습니다.</p>'}
        <div class="dp-dialog-actions">${task ? '<button type="button" id="dp-dialog-unassign">기타·미배정으로 되돌리기</button>' : ""}<button type="button" id="dp-dialog-cancel">취소</button><button type="submit" class="primary">${task ? "수정·배정 적용" : "추가"}</button></div><p id="dp-dialog-error" role="alert"></p>
      </form></section></div>`;
  }
  private readTaskChange(taskId: string | null) {
    const value = (id: string) => this.host!.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`#${id}`)!.value;
    const title = value("dp-dialog-title").trim(), domainId = value("dp-dialog-domain") || null, roleId = value("dp-dialog-role") || null;
    const workType = (value("dp-dialog-worktype") || null) as DutyTask["workType"], schedule = this.readSchedule();
    let next = structuredClone(this.plan);
    if (taskId) {
      const previous = this.plan.tasks.find(task => task.id === taskId)!;
      next = renameDutyEntity(next, "task", taskId, title);
      next = setDutySchedule(next, taskId, schedule);
      next.tasks = next.tasks.map(task => task.id === taskId ? { ...task, workType, scheduleVersion: task.scheduleVersion > previous.scheduleVersion ? Math.max(task.scheduleVersion, this.nextScheduleVersion(taskId)) : task.scheduleVersion } : task);
      if (previous.domainId !== domainId || previous.roleId !== roleId) next = moveDutyTask(next, taskId, { domainId, roleId });
    } else {
      taskId = `task-${crypto.randomUUID()}`;
      next.tasks.push({ id: taskId, title, domainId, roleId, workType, schedule, scheduleVersion: 0, checklist: [], origin: { kind: "manual", title, role: "", detail: "업무분장 편집에서 직접 추가" } });
    }
    return { plan: validateDutyPlan(next), taskId };
  }
  private applyChecklist() {
    const dialog = this.dialog; if (dialog?.kind !== "checklist") return;
    const title = this.host!.querySelector<HTMLTextAreaElement>("#dp-dialog-title")!.value.trim();
    const workType = (this.host!.querySelector<HTMLSelectElement>("#dp-checklist-worktype")!.value || null) as DutyTask["workType"];
    let next = structuredClone(this.plan);
    if (!dialog.id) next = addDutyChecklistItem(next, dialog.taskId, title);
    const task = next.tasks.find(task => task.id === dialog.taskId)!;
    const item = dialog.id ? task.checklist.find(item => item.id === dialog.id)! : task.checklist.at(-1)!;
    item.title = title; item.workType = workType;
    next = validateDutyPlan(next); this.dialog = null; this.dialogChanged = false;
    this.commit(next, "세부업무를 반영했습니다. 해당 업무의 달력과 체크리스트에서 함께 확인할 수 있습니다.");
  }
  private applyInstruction() {
    const selected = this.host!.querySelector<HTMLSelectElement>("#dp-instruction-task")!.value || null;
    const byRole = this.host!.querySelector<HTMLSelectElement>("#dp-instruction-by")!.value;
    const message = this.host!.querySelector<HTMLTextAreaElement>("#dp-instruction-message")!.value.trim();
    const draft = this.readTaskChange(selected), task = draft.plan.tasks.find(task => task.id === draft.taskId)!;
    if (!task.roleId) throw new Error("담당 직책을 먼저 선택해 주세요.");
    const next = issueDutyInstruction(draft.plan, task.id, task.roleId, byRole, message, new Date().toISOString());
    this.dialog = null; this.dialogChanged = false;
    this.commit(next, "이 브라우저의 계획에 업무 지시를 기록했습니다. 담당 직책의 캘린더·체크리스트와 관리자 현황에서 확인할 수 있습니다.", false);
  }
  private applyDialog() {
    if (!this.dialog || !this.host?.isConnected || this.saving || this.suspended) return;
    try {
      if (this.dialog.kind === "checklist") { this.applyChecklist(); return; }
      if (this.dialog.kind === "instruction") { this.applyInstruction(); return; }
      if (this.dialog.kind === "delete-domain") {
        const id = this.dialog.id, title = this.plan.domains.find(domain => domain.id === id)?.title ?? "선택한 구분";
        const next = removeDutyDomain(this.plan, id);
        if (this.domainFilter === id) this.domainFilter = "all";
        this.dialog = null; this.dialogChanged = false;
        this.pendingInlineFocus = { selector: "#dp-add-domain", epoch: this.inlineEpoch, scope: this.scope ? dutyStorageKey(this.scope) : null };
        this.commit(next, `‘${title}’ 구분을 제거했습니다.`);
        this.host.querySelector<HTMLButtonElement>("#dp-add-domain")?.focus({ preventScroll: true });
        return;
      }
      let next: DutyPlan;
      if (this.dialog.kind === "domain") {
        next = structuredClone(this.plan);
        next.domains.push({ id: `domain-${crypto.randomUUID()}`, title: this.host.querySelector<HTMLTextAreaElement>("#dp-dialog-title")!.value.trim(), menuKey: null });
      } else next = this.readTaskChange(this.dialog.id).plan;
      next = validateDutyPlan(next); this.dialog = null; this.dialogChanged = false;
      this.commit(next, "업무분장 초안에 반영했습니다.");
      this.host?.querySelector<HTMLElement>("#dp-add-task")?.focus();
    } catch (error) { const node = this.host.querySelector<HTMLElement>("#dp-dialog-error"); if (node) node.textContent = storageMessage(error); }
  }
  /** Recovered record did not retain this complete binding tail; these bindings
   * preserve the recorded selectors and validated model commands. */
  private download(name: string, content: string, mime = "application/json;charset=utf-8") {
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const link = document.createElement("a"); link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  private bind() {
    const host = this.host; if (!host) return;
    const on = (id: string, handler: () => void) => { const button = host.querySelector<HTMLButtonElement>(`#${id}`); if (button) button.onclick = () => { if (host === this.host && host.isConnected && host.contains(button) && !this.suspended) handler(); }; };
    host.querySelectorAll<HTMLButtonElement>("[data-duty-view]").forEach(button => {
      button.onclick = () => this.selectView(button.dataset.dutyView as DutyView);
      button.onkeydown = event => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault(); const modes: DutyView[] = ["plan", "personal", "admin"], index = modes.indexOf(this.mode);
        this.selectView(event.key === "Home" ? "plan" : event.key === "End" ? "admin" : modes[(index + (event.key === "ArrowRight" ? 1 : 2)) % modes.length]);
      };
    });
    host.querySelectorAll<HTMLButtonElement>("[data-role-status]").forEach(button => button.onclick = () => this.showRoleStatus(button.dataset.roleStatus!));
    on("dp-add-task", () => this.openDialog({ kind: "task", id: null }));
    on("dp-add-domain", () => { if (this.finishInlineForNavigation()) this.openDialog({ kind: "domain" }); });
    on("dp-toggle-pool", () => { this.poolOpen = !this.poolOpen; this.draw(); });
    on("dp-undo", () => { const previous = this.undo.pop(); if (previous) { this.redo.push(structuredClone(this.plan)); this.commit(this.restoreHistory(previous), "직전 계획 변경을 되돌렸습니다. 진행·지시·인계 기록과 업무 팁은 보존했습니다.", false); } });
    on("dp-redo", () => { const next = this.redo.pop(); if (next) { this.undo.push(structuredClone(this.plan)); this.commit(this.restoreHistory(next), "계획 변경을 다시 실행했습니다. 진행·지시·인계 기록과 업무 팁은 보존했습니다.", false); } });
    on("dp-backup", () => this.download(`업무분장-${this.plan.year}-백업.json`, JSON.stringify(this.plan, null, 2)));
    on("dp-local-archive", () => {
      if (!this.storage) return;
      try {
        const raw = window.localStorage.getItem(this.storage.key + ":before-institution");
        const original = raw ? validateDutyPlan(JSON.parse(raw)) : this.storage.read()?.plan;
        if (original) this.download(`업무분장-${original.year}-이전브라우저초안.json`, JSON.stringify(original, null, 2));
      } catch (error) { this.notice = storageMessage(error); this.warning = true; this.updateNotice(); }
    });
    on("dp-csv", () => this.download(`업무분장-${this.plan.year}.csv`, "\uFEFF" + dutyPlanCsv(this.plan), "text/csv;charset=utf-8"));
    on("dp-print", () => window.print());
    on("dp-import", () => host.querySelector<HTMLInputElement>("#dp-import-file")?.click());
    const file = host.querySelector<HTMLInputElement>("#dp-import-file");
    if (file) file.onchange = async () => {
      const chosen = file.files?.[0]; if (!chosen) return;
      const identity = this.scopeKey();
      try {
        if (chosen.size > 5 * 1024 * 1024) throw new Error("백업 파일은 5MB 이내로 선택해 주세요.");
        const next = validateDutyPlan(JSON.parse(await chosen.text()));
        if (!this.host || this.scopeKey() !== identity || this.suspended) return;
        if (!window.confirm("현재 초안을 선택한 백업으로 바꿀까요? 기존 작업을 보관하려면 먼저 초안 백업을 내려받으세요.")) return;
        this.commit(next, "검증한 백업을 업무분장 초안에 반영했습니다.");
      } catch (error) { if (this.scopeKey() === identity && !this.suspended) { this.notice = storageMessage(error); this.warning = true; this.updateNotice(); } }
      finally { file.value = ""; }
    };
    on("dp-reload", () => {
      if (this.boardApi) {
        if (this.hasPendingWork && !window.confirm("현재 미저장 입력을 닫고 최신 기관 저장본을 불러올까요?")) return;
        void this.readBoard(true); return;
      }
      if ((this.unsaved || this.dialogChanged || this.memoryChanged) && !window.confirm("현재 미저장 입력을 닫고 다른 창의 최신 저장본을 불러올까요? 먼저 백업을 권장합니다.")) return;
      try {
        const latest = this.storage?.read(); this.plan = latest?.plan ?? createInitialDutyPlan(); this.revision = latest?.revision ?? null;
        this.rememberSavedBoard(this.plan);
        this.conflict = false; this.unsaved = false; this.memoryChanged = false; this.undo = []; this.redo = []; this.dialog = null; this.dialogChanged = false;
        this.notice = "확인한 최신 브라우저 초안을 불러왔습니다."; this.warning = false; this.showStatusNotice = true; this.draw();
      } catch(error) { this.blockStorage(error); this.updateNotice(); }
    });
    on("dp-save", () => {
      if (this.finishInlineForNavigation() && this.canSave() && !this.dialog) this.host?.querySelector<HTMLDialogElement>("#dp-save-dialog")?.showModal();
    });
    on("dp-save-cancel", () => this.closeSaveDialog());
    on("dp-save-confirm", () => {
      if (!this.canSave() || !host.querySelector("#dp-save-dialog[open]")) return;
      this.closeSaveDialog();
      void this.persist(true);
      this.draw();
    });
    on("dp-save-retry", () => { void this.persist(); this.draw(); });
    const year = host.querySelector<HTMLInputElement>("#dp-year");
    if (year) year.onchange = () => {
      const next = Number(year.value); if (!Number.isInteger(next) || next < 2000 || next > 2200) { year.value = String(this.plan.year); return; }
      if (!window.confirm("계획 연도를 바꿀까요? 기존 반복 날짜와 기록은 자동 이동하지 않으므로 함께 확인해 주세요.")) { year.value = String(this.plan.year); return; }
      this.commit({ ...structuredClone(this.plan), year: next }, "계획 연도를 바꿨습니다. 기존 날짜·기록의 기준 연도를 확인해 주세요.");
    };
    const currentFilterControl = (control: HTMLElement) => host === this.host && host.isConnected && host.contains(control) && !this.suspended;
    const search = host.querySelector<HTMLInputElement>("#dp-search"), resetFilters = host.querySelector<HTMLButtonElement>("#dp-filter-reset");
    if (resetFilters) { resetFilters.disabled = !this.activeFilterLabels().length || this.saving; resetFilters.onclick = () => { if (currentFilterControl(resetFilters)) this.resetPlannerFilters(); }; }
    if (search) {
      let composing = false;
      const current = () => currentFilterControl(search);
      search.oninput = event => { if (!current()) return; this.search = search.value; if (!composing && !(event as InputEvent).isComposing) this.preserveDraw("dp-search", search.selectionStart); };
      search.addEventListener("compositionstart", () => { if (!current()) return; composing = true; if (resetFilters) resetFilters.disabled = true; });
      search.addEventListener("compositionend", () => { composing = false; if (!current()) return; this.search = search.value; this.preserveDraw("dp-search", search.selectionStart); });
    }
    const domain = host.querySelector<HTMLSelectElement>("#dp-domain-filter"); if (domain) domain.onchange = () => { if (!currentFilterControl(domain)) return; this.domainFilter = domain.value; this.draw(); };
    const source = host.querySelector<HTMLSelectElement>("#dp-source-filter"); if (source) source.onchange = () => { if (!currentFilterControl(source)) return; this.sourceFilter = source.value; this.draw(); };
    const compact = host.querySelector<HTMLInputElement>("#dp-compact"); if (compact) compact.onchange = () => { if (!currentFilterControl(compact)) return; this.compact = compact.checked; this.draw(); };
    host.querySelectorAll<HTMLButtonElement>("[data-edit-kind]:not([data-dc-select-task]):not([data-dc-add-subtitle])").forEach(button => {
      button.ondblclick = event => { event.preventDefault(); this.startEdit(button); };
      button.onkeydown = event => {
        if (event.key === "F2") { event.preventDefault(); this.startEdit(button); return; }
        if (button.dataset.editKind !== "domain" || !event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
        event.preventDefault();
        const id = button.dataset.editId!;
        const index = this.plan.domains.findIndex(domain => domain.id === id);
        const target = this.plan.domains[index + (event.key === "ArrowUp" ? -1 : 1)];
        if (index >= 0 && target) this.reorderDomain(id, event.key === "ArrowUp" ? target.id : this.plan.domains[index + 2]?.id ?? null, true);
      };
    });
    host.querySelectorAll<HTMLButtonElement>("[data-delete-domain]").forEach(button => button.onclick = () => {
      const id = button.dataset.deleteDomain!;
      if (host !== this.host || !host.isConnected || !host.contains(button) || this.suspended || this.plan.tasks.some(task => task.domainId === id) || !this.finishInlineForNavigation()) return;
      this.openDialog({ kind: "delete-domain", id });
    });
    host.querySelectorAll<HTMLButtonElement>("[data-task-edit]").forEach(button => button.onclick = () => this.openDialog({ kind: "task", id: button.dataset.taskEdit! }));
    host.querySelectorAll<HTMLButtonElement>("[data-new-in]").forEach(button => button.onclick = () => {
      const workType = button.dataset.newWorkType;
      if (workType === "primary" || workType === "secondary") this.openDialog({ kind: "task", id: null, domainId: button.dataset.newIn || null, workType });
    });
    host.querySelectorAll<HTMLElement>("[data-task-id]").forEach(card => {
      card.onclick = event => { if ((event.target as HTMLElement).closest("button,input,textarea,select,details")) return; this.selected = card.dataset.taskId!; host.querySelectorAll(".is-selected").forEach(item => item.classList.remove("is-selected")); card.classList.add("is-selected"); };
      card.onkeydown = event => { if (event.target !== card) return; if (event.key === "Enter") { event.preventDefault(); this.openDialog({ kind: "task", id: card.dataset.taskId! }); } if (event.key === "F2") { event.preventDefault(); const title = card.querySelector<HTMLButtonElement>('[data-edit-kind="task"]'); if (title) this.startEdit(title); } };
    });
    let domainGesture: { pointer: number; domain: string; startY: number; moved: boolean } | null = null;
    const domainDrop = (node: EventTarget | null, y: number, movingId: string) => {
      const row = node instanceof Element ? node.closest<HTMLElement>("[data-domain-row]") : null;
      if (!row || !host.contains(row) || row.dataset.domainRow === movingId) return null;
      const id = row.dataset.domainRow!;
      const bounds = row.getBoundingClientRect();
      const after = !!id && y >= bounds.top + bounds.height / 2;
      const index = this.plan.domains.findIndex(domain => domain.id === id);
      const beforeId = !id ? null : after ? this.plan.domains[index + 1]?.id ?? null : id;
      return { row, after, beforeId };
    };
    const showDomainDrop = (target: ReturnType<typeof domainDrop>) => {
      host.querySelectorAll<HTMLElement>("[data-domain-drop-position]").forEach(row => delete row.dataset.domainDropPosition);
      if (target) target.row.dataset.domainDropPosition = target.after ? "after" : "before";
    };
    host.onpointerdown = event => {
      if (host !== this.host || !(event.target instanceof Element) || !host.contains(event.target)) return;
      this.childDragSource = !!event.target.closest("[data-edit-checklist-name],.dp-child-inline-input");
      if (event.pointerType === "mouse" || !event.isPrimary || event.button !== 0 || domainGesture || this.saving || this.suspended || this.editing || this.dialog || this.dragging) return;
      const handle = event.target.closest<HTMLElement>("[data-drag-domain]");
      if (!handle) return;
      domainGesture = { pointer: event.pointerId, domain: handle.dataset.dragDomain!, startY: event.clientY, moved: false };
      (event.target.closest<HTMLElement>(".dp-domain-title") ?? handle).setPointerCapture(event.pointerId);
    };
    host.onpointermove = event => {
      const gesture = domainGesture;
      if (!gesture || gesture.pointer !== event.pointerId || this.suspended || this.saving || this.dialog || this.editing) return;
      if (!gesture.moved && Math.abs(event.clientY - gesture.startY) < 8) return;
      gesture.moved = true;
      showDomainDrop(domainDrop(document.elementFromPoint(event.clientX, event.clientY), event.clientY, gesture.domain));
    };
    const finishDomainGesture = (event: PointerEvent, cancelled: boolean) => {
      this.childDragSource = false;
      const gesture = domainGesture;
      if (!gesture || gesture.pointer !== event.pointerId) return;
      domainGesture = null;
      showDomainDrop(null);
      if (!cancelled && gesture.moved) {
        const target = domainDrop(document.elementFromPoint(event.clientX, event.clientY), event.clientY, gesture.domain);
        if (target) this.reorderDomain(gesture.domain, target.beforeId);
      }
    };
    host.onpointerup = event => finishDomainGesture(event, false);
    host.onpointercancel = event => finishDomainGesture(event, true);
    host.onlostpointercapture = event => finishDomainGesture(event, true);
    host.ondragstart = event => {
      const target = event.target as HTMLElement; const task = target.closest<HTMLElement>("[data-drag-task]"), domain = target.closest<HTMLElement>("[data-drag-domain]");
      if (domainGesture || this.childDragSource || this.saving || this.suspended || this.editing || this.dialog || (!task && !domain)) { event.preventDefault(); return; }
      this.dragging = task ? { kind: "task", id: task.dataset.dragTask! } : { kind: "domain", id: domain!.dataset.dragDomain! };
      event.dataTransfer?.setData("text/plain", this.dragging.id); if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    };
    host.ondragover = event => {
      if (!this.dragging) return;
      if (this.dragging.kind === "domain") {
        const target = domainDrop(event.target, event.clientY, this.dragging.id);
        showDomainDrop(target);
        if (target) { event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = "move"; }
        return;
      }
      const node = event.target as HTMLElement, pool = node.closest<HTMLElement>(".dp-pool[data-drop-pool]");
      host.querySelectorAll<HTMLElement>(".dp-pool.is-drop-target").forEach(item => { if (item !== pool) item.classList.remove("is-drop-target"); });
      if (pool) { event.preventDefault(); pool.classList.add("is-drop-target"); if (event.dataTransfer) event.dataTransfer.dropEffect = "move"; return; }
      const target = node.closest("[data-drop-domain],[data-drop-role-header]");
      if (target) { event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = "move"; }
    };
    host.ondragleave = event => {
      const target = event.target as HTMLElement;
      const row = target.closest<HTMLElement>("[data-domain-drop-position]");
      if (row && (!(event.relatedTarget instanceof Node) || !row.contains(event.relatedTarget))) delete row.dataset.domainDropPosition;
      const pool = target.closest<HTMLElement>(".dp-pool");
      if (pool && (!(event.relatedTarget instanceof Node) || !pool.contains(event.relatedTarget))) pool.classList.remove("is-drop-target");
    };
    host.ondrop = event => {
      const drag = this.dragging; this.dragging = null; host.querySelectorAll(".is-drop-target").forEach(item => item.classList.remove("is-drop-target")); if (!drag) return; event.preventDefault(); const node = event.target as HTMLElement;
      if (drag.kind === "domain") {
        const target = domainDrop(node, event.clientY, drag.id);
        showDomainDrop(null);
        if (target) this.reorderDomain(drag.id, target.beforeId);
        return;
      }
      const task = this.plan.tasks.find(task => task.id === drag.id); if (!task) return;
      const pool = node.closest("[data-drop-pool]"); if (pool) { this.move(task.id, task.domainId, null); return; }
      const cell = node.closest<HTMLElement>("[data-drop-domain]");
      if (cell) { const before = node.closest<HTMLElement>("[data-task-id]")?.dataset.taskId; this.move(task.id, cell.dataset.dropDomain || null, cell.dataset.dropRole || null, before !== task.id ? before : undefined); return; }
      const role = node.closest<HTMLElement>("[data-drop-role-header]"); if (role) this.move(task.id, task.domainId, role.dataset.dropRoleHeader || null);
    };
    host.ondragend = () => { this.dragging = null; this.childDragSource = false; showDomainDrop(null); host.querySelectorAll(".is-drop-target").forEach(item => item.classList.remove("is-drop-target")); };
    on("dp-dialog-close", () => this.closeDialog()); on("dp-dialog-cancel", () => this.closeDialog());
    on("dp-dialog-unassign", () => { if (this.dialog?.kind !== "task" || !this.dialog.id) return; const id = this.dialog.id, task = this.plan.tasks.find(task => task.id === id)!; this.dialog = null; this.dialogChanged = false; this.move(id, task.domainId, null); });
    on("dp-checklist-reset-dates", () => {
      const dialog = this.dialog; if (dialog?.kind !== "checklist" || !dialog.id) return;
      try { const draft = structuredClone(this.plan), item = draft.tasks.find(task => task.id === dialog.taskId)!.checklist.find(item => item.id === dialog.id)!; item.title = host.querySelector<HTMLTextAreaElement>("#dp-dialog-title")!.value.trim(); item.workType = (host.querySelector<HTMLSelectElement>("#dp-checklist-worktype")!.value || null) as DutyTask["workType"]; const next = setDutyChecklistSchedule(validateDutyPlan(draft), dialog.taskId, dialog.id, null); this.dialogChanged = false; this.commit(next, "세부업무가 상위 업무의 날짜를 따르도록 바꿨습니다."); } catch(error) { this.dialogError(error); }
    });
    on("dp-add-checklist-inline", () => {
      if (this.dialog?.kind !== "task" || !this.dialog.id) return;
      try { const id = this.dialog.id, title = host.querySelector<HTMLInputElement>("#dp-checklist-new-title")!.value; const next = addDutyChecklistItem(this.readTaskChange(id).plan, id, title); this.dialogChanged = false; this.commit(next, "업무 설정과 세부업무를 함께 반영했습니다."); this.host?.querySelector<HTMLInputElement>("#dp-checklist-new-title")?.focus(); } catch(error) { this.dialogError(error); }
    });
    const inline = host.querySelector<HTMLInputElement>("#dp-checklist-new-title"); if (inline) inline.onkeydown = event => { if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); host.querySelector<HTMLButtonElement>("#dp-add-checklist-inline")?.click(); } };
    host.querySelectorAll<HTMLButtonElement>("[data-edit-checklist]").forEach(button => button.onclick = () => {
      try { const taskId = button.dataset.checklistTask!; this.commit(this.readTaskChange(taskId).plan, "상위 업무 설정을 반영했습니다."); this.openDialog({ kind: "checklist", taskId, id: button.dataset.editChecklist! }); } catch(error) { this.dialogError(error); }
    });
    const instructionTask = host.querySelector<HTMLSelectElement>("#dp-instruction-task");
    if (instructionTask) instructionTask.onchange = () => {
      const task = this.plan.tasks.find(task => task.id === instructionTask.value); const title = host.querySelector<HTMLTextAreaElement>("#dp-dialog-title")!; title.value = task?.title ?? ""; title.readOnly = !!task;
      host.querySelector<HTMLSelectElement>("#dp-dialog-role")!.value = task?.roleId ?? ""; host.querySelector<HTMLSelectElement>("#dp-dialog-domain")!.value = task?.domainId ?? "";
      host.querySelector<HTMLElement>("#dp-instruction-settings")!.innerHTML = this.instructionSettings(task); this.dialogChanged = true; this.bind(); host.querySelector<HTMLTextAreaElement>("#dp-instruction-message")?.focus();
    };
    const form = host.querySelector<HTMLFormElement>("#dp-dialog-form"); if (form) { const current = () => host === this.host && host.isConnected && host.contains(form) && !this.suspended; form.onsubmit = event => { event.preventDefault(); if (current()) this.applyDialog(); }; form.oninput = () => { if (current()) this.dialogChanged = true; }; form.onchange = () => { if (current()) this.dialogChanged = true; }; }
    const repeat = host.querySelector<HTMLSelectElement>("#dp-dialog-repeat"); if (repeat) repeat.onchange = () => this.updateScheduleForm();
    host.querySelectorAll<HTMLInputElement>(".dp-schedule-settings input,.dp-schedule-settings select").forEach(field => { if (field.id !== "dp-dialog-repeat") field.onchange = () => this.updateScheduleForm(); }); this.updateScheduleForm();
    const modal = host.querySelector<HTMLElement>(".dp-dialog"); if (modal) modal.onkeydown = event => {
      if (event.isComposing) return;
      if (event.key === "Escape") { event.preventDefault(); this.closeDialog(); }
      if (event.key === "Tab") { const elements = Array.from(modal.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]')).filter(element => !element.closest("[hidden]")); const first = elements[0], last = elements.at(-1); if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); } }
    };
  }
  private dialogError(error: unknown) { const node = this.host?.querySelector<HTMLElement>("#dp-dialog-error"); if (node) node.textContent = storageMessage(error); }
}
