import {
  EducationCloudError, parseEducationCloudCommand,
  type EducationCloudCommand, type EducationCloudJournal, type EducationCloudReceipt,
  type EducationCloudRepository, type EducationCloudSession, type EducationCloudSnapshot,
} from "./education-cloud-repository";
import type { SessionInput } from "./education-journal";

export type EducationSharedScope = { userId: string; projectId: string };
export type EducationSharedValues = { activity: string; nextPlan: string; actualMinutes: string };
export type EducationSharedDraft = {
  sessionId: string; values: EducationSharedValues;
  sessionRevision: number; journalRevision: number | null;
};
export type EducationSharedReview = {
  sessionId: string; reason: string; sessionRevision: number;
  journalRevision: number; contentVersion: number;
};
type Pending = {
  requestId: string; command: EducationCloudCommand;
  stage: "sending" | "indeterminate" | "acknowledged";
  receipt?: EducationCloudReceipt;
};
type Phase = "blocked" | "idle" | "loading" | "ready" | "unavailable" | "access" | "contract";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sameScope = (a: EducationSharedScope | null, b: EducationSharedScope | null) =>
  !!a && !!b && a.userId === b.userId && a.projectId === b.projectId;
const copy = <T>(value: T): T => structuredClone(value);

/** Private, ephemeral UI state. No browser storage or synthetic-role fallback. */
export class EducationSharedController {
  private generation = 0;
  private scope: EducationSharedScope | null = null;
  private snapshot: EducationCloudSnapshot | null = null;
  private phase: Phase = "blocked";
  private message = "실제 앱 로그인과 프로젝트 참여 권한을 확인한 뒤 공동 교육 자료를 이용할 수 있습니다.";
  private busy = false;
  private selectedId = "";
  private lastLoadedAt: number | null = null;
  private pending: Pending | null = null;
  private lastReceipt: EducationCloudReceipt | null = null;
  private readonly drafts = new Map<string, EducationSharedDraft>();
  private readonly reviews = new Map<string, EducationSharedReview>();
  private newSession: SessionInput | null = null;
  private needsSelection = false;
  constructor(
    private readonly repository: EducationCloudRepository,
    private readonly changed: () => void = () => {},
    private readonly accessLost: () => void = () => {},
    private readonly createRequestId: () => string = () => crypto.randomUUID(),
  ) {}

  get model() {
    const visible = this.phase === "ready";
    return {
      phase: this.phase, message: this.message, busy: this.busy, selectedId: visible ? this.selectedId : "",
      snapshot: visible && this.snapshot ? copy(this.snapshot) : null,
      scope: visible && this.scope ? copy(this.scope) : null,
      drafts: visible ? copy([...this.drafts.values()]) : [],
      reviews: visible ? copy([...this.reviews.values()]) : [],
      newSession: visible && this.newSession ? copy(this.newSession) : null,
      pending: this.pending ? { requestId: this.pending.requestId, type: this.pending.command.type, stage: this.pending.stage } : null,
      lastReceipt: this.lastReceipt ? copy(this.lastReceipt) : null,
      lastLoadedAt: this.lastLoadedAt,
      heldInput: !visible && this.hasPendingWork,
    };
  }
  get hasPendingWork() { return !!(this.drafts.size || this.reviews.size || this.newSession || this.pending); }
  hasJournalDraft(sessionId: string) { return this.drafts.has(sessionId); }

  /** Called only after the portal has freshly verified Auth and selected membership. */
  connect(input: EducationSharedScope): void {
    if (typeof input.userId !== "string" || typeof input.projectId !== "string") { this.disconnect(); return; }
    const next = { userId: input.userId.toLowerCase(), projectId: input.projectId.toLowerCase() };
    if (!uuid.test(next.userId) || !uuid.test(next.projectId)) {
      this.disconnect();
      this.message = "공동 교육 자료에 사용할 계정·프로젝트 식별자를 확인해 주세요.";
      return;
    }
    const same = sameScope(this.scope, next);
    if (same && !this.needsSelection) return;
    if (!same) this.disconnect();
    this.scope = next;
    try {
      this.repository.selectProject(next.projectId);
      this.needsSelection = false;
      this.phase = "idle";
      this.message = "선택한 프로젝트의 공동 교육 자료를 확인해 주세요.";
    } catch {
      this.disconnect();
      this.message = "공동 교육 연결을 준비하지 못했습니다. 개발 환경의 연결 버전을 확인해 주세요.";
    }
  }
  /** Account/project/access loss always discards private state before the next render. */
  disconnect(): void {
    this.generation++;
    this.repository.invalidate();
    this.scope = null; this.snapshot = null; this.phase = "blocked"; this.busy = false;
    this.selectedId = ""; this.lastLoadedAt = null; this.pending = null; this.lastReceipt = null;
    this.drafts.clear(); this.reviews.clear(); this.newSession = null; this.needsSelection = false;
    this.message = "실제 앱 로그인과 프로젝트 참여 권한을 확인한 뒤 공동 교육 자료를 이용할 수 있습니다.";
  }
  /** Hide on a portal recheck; restore inputs only after the same verified scope and a new read. */
  suspend(): void {
    if (!this.scope) return;
    this.generation++;
    this.repository.invalidate();
    this.needsSelection = true; this.snapshot = null; this.phase = "unavailable"; this.busy = false; this.lastLoadedAt = null;
    if (this.pending?.stage === "sending") this.pending.stage = "indeterminate";
    this.message = "계정·프로젝트를 다시 확인하는 동안 공동 교육 자료와 미저장 입력을 숨겨 보관합니다.";
  }
  private current(generation: number, scope: EducationSharedScope) {
    return generation === this.generation && sameScope(this.scope, scope);
  }
  private writer() { return !!this.snapshot && ["coordinator", "developer"].includes(this.snapshot.role); }
  private reviewer() { return !!this.snapshot && ["coordinator", "reviewer"].includes(this.snapshot.role); }
  private session(id: string) { return this.snapshot?.sessions.find(session => session.id === id); }
  private journal(id: string) { return this.snapshot?.journals.find(journal => journal.sessionId === id); }
  private editing(session: EducationCloudSession, journal?: EducationCloudJournal) {
    return this.writer() && session.status === "planned" && (!journal || ["draft", "returned"].includes(journal.status));
  }
  private say(message: string) { this.message = message; this.changed(); }
  private handleFailure(error: unknown) {
    this.snapshot = null; this.lastLoadedAt = null;
    if (error instanceof EducationCloudError && error.code === "access") {
      const message = error.message;
      this.disconnect(); this.phase = "access"; this.message = message;
      this.changed(); this.accessLost();
      return;
    }
    this.phase = error instanceof EducationCloudError && error.code === "contract" ? "contract" : "unavailable";
    this.message = error instanceof EducationCloudError ? error.message : "공동 교육 자료를 확인하지 못했습니다. 입력은 이 창의 메모리에 보관하고 다시 확인해 주세요.";
  }
  private async read(generation: number, scope: EducationSharedScope): Promise<boolean> {
    try {
      const next = await this.repository.load();
      if (!this.current(generation, scope)) return false;
      if (next.projectId.toLowerCase() !== scope.projectId) throw new EducationCloudError("contract", "조회한 공동 교육 프로젝트를 확인할 수 없습니다.");
      this.snapshot = copy(next); this.phase = "ready"; this.lastLoadedAt = Date.now();
      if (!next.sessions.some(session => session.id === this.selectedId)) this.selectedId = next.sessions[0]?.id ?? "";
      if (this.pending?.stage === "acknowledged") this.pending = null;
      return true;
    } catch (error) {
      if (this.current(generation, scope)) this.handleFailure(error);
      return false;
    }
  }
  async refresh(): Promise<void> {
    if (!this.scope || this.needsSelection || this.busy) return;
    const generation = this.generation, scope = copy(this.scope);
    this.busy = true; this.phase = "loading"; this.message = "공동 교육 자료를 확인하고 있습니다."; this.changed();
    const acknowledged = this.pending?.stage === "acknowledged";
    const success = await this.read(generation, scope);
    if (!this.current(generation, scope)) return;
    this.busy = false;
    if (success) this.message = this.pending?.stage === "indeterminate"
      ? "최신 자료를 확인했습니다. 결과 미확인 요청은 같은 요청으로 결과를 재확인해야 합니다."
      : "공동 교육 자료를 조회했습니다. 미저장 입력과 그 기준 버전은 유지합니다.";
    else if (acknowledged) this.message = "저장 영수증은 확인했지만 최신 공동 자료 조회에 실패했습니다. 새 저장 요청을 만들지 않고 조회를 다시 확인해 주세요.";
    this.changed();
  }
  select(sessionId: string): void {
    if (this.phase !== "ready" || this.busy || !this.session(sessionId)) return;
    this.selectedId = sessionId; this.changed();
  }
  editJournal(sessionId: string, values: EducationSharedValues): void {
    const session = this.session(sessionId), journal = this.journal(sessionId);
    if (this.phase !== "ready" || this.busy || this.pending || !session || !this.editing(session, journal)) return;
    const base = this.drafts.get(sessionId);
    this.drafts.set(sessionId, { sessionId, values: copy(values), sessionRevision: base?.sessionRevision ?? session.revision,
      journalRevision: base ? base.journalRevision : journal?.revision ?? null });
  }
  editReview(sessionId: string, reason: string): void {
    const session = this.session(sessionId), journal = this.journal(sessionId);
    if (this.phase !== "ready" || this.busy || this.pending || !this.reviewer() || !session || journal?.status !== "submitted" || !journal.submittedVersion) return;
    const base = this.reviews.get(sessionId);
    this.reviews.set(sessionId, { sessionId, reason, sessionRevision: base?.sessionRevision ?? session.revision,
      journalRevision: base?.journalRevision ?? journal.revision, contentVersion: base?.contentVersion ?? journal.submittedVersion });
  }
  editNewSession(input: SessionInput): void {
    if (this.phase === "ready" && !this.busy && !this.pending && this.writer()) this.newSession = copy(input);
  }
  discardJournal(sessionId: string): void { if (!this.busy && !this.pending) { this.drafts.delete(sessionId); this.say("이 회차의 미저장 교육 초안만 지웠습니다. 공동 저장본은 바꾸지 않았습니다."); } }
  discardReview(sessionId: string): void { if (!this.busy && !this.pending) { this.reviews.delete(sessionId); this.say("이 회차의 미저장 검토 의견만 지웠습니다."); } }
  discardNewSession(): void { if (!this.busy && !this.pending) { this.newSession = null; this.say("새 회차의 미저장 입력만 지웠습니다."); } }
  rebaseJournal(sessionId: string): void {
    const draft = this.drafts.get(sessionId), session = this.session(sessionId), journal = this.journal(sessionId);
    if (this.phase !== "ready" || this.busy || this.pending || !draft || !session || !this.editing(session, journal)) return;
    draft.sessionRevision = session.revision; draft.journalRevision = journal?.revision ?? null;
    this.say("확인한 최신 저장본을 기준으로 내 초안을 다시 적용했습니다. 아직 공동 저장하지 않았습니다.");
  }
  rebaseReview(sessionId: string): void {
    const draft = this.reviews.get(sessionId), session = this.session(sessionId), journal = this.journal(sessionId);
    if (this.phase !== "ready" || this.busy || this.pending || !draft || !session || !this.reviewer() || journal?.status !== "submitted" || !journal.submittedVersion) return;
    draft.sessionRevision = session.revision; draft.journalRevision = journal.revision; draft.contentVersion = journal.submittedVersion;
    this.say("현재 제출본을 확인한 기준으로 검토 의견을 다시 적용했습니다. 아직 처리하지 않았습니다.");
  }
  async createSession(): Promise<void> {
    if (!this.writer() || !this.newSession) { this.say("작성 권한과 새 회차 입력을 확인해 주세요."); return; }
    await this.dispatch({ type: "createSession", input: copy(this.newSession) });
  }
  async setSessionStatus(sessionId: string, status: SessionInput["status"]): Promise<void> {
    const session = this.session(sessionId), journal = this.journal(sessionId);
    if (!this.writer() || !session || (journal && ["submitted", "finalized"].includes(journal.status))) return;
    await this.dispatch({ type: "setSessionStatus", sessionId, expectedSessionRevision: session.revision, status });
  }
  async saveJournal(sessionId: string): Promise<void> {
    const session = this.session(sessionId), journal = this.journal(sessionId), draft = this.drafts.get(sessionId);
    if (!session || !this.editing(session, journal)) return;
    if (draft && (draft.sessionRevision !== session.revision || draft.journalRevision !== (journal?.revision ?? null))) {
      this.say("내 초안과 최신 저장본의 기준 버전이 다릅니다. 두 내용을 비교한 뒤 명시적으로 다시 적용해 주세요."); return;
    }
    const latest = journal?.versions.at(-1), values = draft?.values ?? { activity: latest?.activity ?? "", nextPlan: latest?.nextPlan ?? "", actualMinutes: String(latest?.actualMinutes ?? 0) };
    await this.dispatch({ type: "saveJournal", sessionId, expectedSessionRevision: draft?.sessionRevision ?? session.revision,
      expectedJournalRevision: draft ? draft.journalRevision : journal?.revision ?? null,
      content: { activity: values.activity, nextPlan: values.nextPlan, actualMinutes: Number(values.actualMinutes) } });
  }
  async submitJournal(sessionId: string): Promise<void> {
    const session = this.session(sessionId), journal = this.journal(sessionId);
    if (!this.writer() || !session || journal?.status !== "draft" || this.drafts.has(sessionId)) { this.say("저장된 작성 중 버전을 확인해 주세요. 미저장 입력은 먼저 저장하거나 명시적으로 지워야 합니다."); return; }
    const content = journal.versions.at(-1)!;
    if (!content.activity.trim() || content.actualMinutes < 1) { this.say("제출하려면 가상 활동 내용과 1분 이상의 수업시간이 필요합니다."); return; }
    await this.dispatch({ type: "submitJournal", sessionId, expectedSessionRevision: session.revision,
      expectedJournalRevision: journal.revision, expectedContentVersion: content.version });
  }
  async reviewJournal(sessionId: string, action: "returnJournal" | "finalizeJournal"): Promise<void> {
    const session = this.session(sessionId), journal = this.journal(sessionId), draft = this.reviews.get(sessionId);
    if (!this.reviewer() || !session || journal?.status !== "submitted" || !journal.submittedVersion) return;
    if (draft && (draft.sessionRevision !== session.revision || draft.journalRevision !== journal.revision || draft.contentVersion !== journal.submittedVersion)) {
      this.say("검토 의견의 기준 제출본이 바뀌었습니다. 현재 제출본과 비교한 뒤 명시적으로 다시 적용해 주세요."); return;
    }
    const reason = draft?.reason ?? "";
    if (action === "returnJournal" && !reason.trim()) { this.say("반려 사유를 입력해 주세요."); return; }
    await this.dispatch({ type: action, sessionId, expectedSessionRevision: draft?.sessionRevision ?? session.revision,
      expectedJournalRevision: draft?.journalRevision ?? journal.revision, expectedContentVersion: draft?.contentVersion ?? journal.submittedVersion, reason });
  }
  private async dispatch(command: EducationCloudCommand): Promise<void> {
    if (this.phase !== "ready" || !this.scope || this.busy || this.pending) return;
    try { command = parseEducationCloudCommand(command); }
    catch (error) { this.say(error instanceof EducationCloudError ? error.message : "입력 형식을 확인해 주세요."); return; }
    this.pending = { requestId: this.createRequestId(), command: copy(command), stage: "sending" };
    await this.sendPending();
  }
  async retryPending(): Promise<void> {
    if (!this.scope || this.busy || this.needsSelection || this.pending?.stage !== "indeterminate") return;
    await this.sendPending();
  }
  private async sendPending(): Promise<void> {
    if (!this.pending || !this.scope) return;
    const generation = this.generation, scope = copy(this.scope), request = this.pending;
    request.stage = "sending"; this.busy = true; this.message = "공동 교육 요청을 확인하고 있습니다.";
    this.changed();
    try {
      const receipt = await this.repository.execute(request.requestId, copy(request.command));
      if (!this.current(generation, scope)) return;
      this.lastReceipt = copy(receipt); request.receipt = copy(receipt); request.stage = "acknowledged";
      this.selectedId = receipt.sessionId;
      if (request.command.type === "createSession") this.newSession = null;
      if (request.command.type === "saveJournal") this.drafts.delete(request.command.sessionId);
      if (request.command.type === "returnJournal" || request.command.type === "finalizeJournal") this.reviews.delete(request.command.sessionId);
      this.phase = "loading"; this.snapshot = null; this.lastLoadedAt = null; this.changed();
      const success = await this.read(generation, scope);
      if (!this.current(generation, scope)) return;
      if (success) this.message = "공동 교육 요청의 저장 영수증과 최신 조회를 확인했습니다.";
      else this.message = "저장 영수증은 확인했지만 최신 공동 자료 조회에 실패했습니다. 새 저장 요청을 만들지 않고 조회를 다시 확인해 주세요.";
    } catch (error) {
      if (!this.current(generation, scope)) return;
      if (error instanceof EducationCloudError && error.code === "access") { this.handleFailure(error); return; }
      if (error instanceof EducationCloudError && (error.code === "conflict" || (error.code === "contract" && !error.mayHaveCommitted))) {
        this.pending = null;
        this.message = error.message;
        // A failed command never rebases or discards the user's input. Read explicitly to compare.
      } else {
        request.stage = "indeterminate";
        this.phase = "unavailable"; this.snapshot = null; this.lastLoadedAt = null;
        this.message = "저장 결과를 확인하지 못했습니다. 입력과 요청 ID를 보관했습니다. 같은 요청 결과를 다시 확인해 주세요.";
      }
    } finally {
      if (this.current(generation, scope)) { this.busy = false; this.changed(); }
    }
  }
}
