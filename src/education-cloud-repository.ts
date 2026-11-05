import type { SupabaseClient } from "@supabase/supabase-js";
import {
  educationTemplateVersion,
  validateEducationState,
  type EducationJournal,
  type EducationSession,
  type JournalContent,
  type JournalContentVersion,
  type SessionInput,
} from "./education-journal";

/** DEV collaboration only. This contract does not confer institutional approval authority. */
export const educationCloudContractVersion = "education-cloud-dev-1" as const;
export type EducationCloudRole = "coordinator" | "developer" | "reviewer";
export type EducationCloudSession = EducationSession & {
  revision: number;
  createdBy: string;
  createdAt: string;
};
export type EducationCloudVersion = JournalContentVersion & {
  createdBy: string;
  createdAt: string;
};
export type EducationCloudEvent = EducationJournal["events"][number] & {
  sequence: number;
  actorId: string;
  createdAt: string;
};
export type EducationCloudJournal = Omit<EducationJournal, "versions" | "events"> & {
  versions: EducationCloudVersion[];
  events: EducationCloudEvent[];
};
export type EducationCloudSnapshot = {
  contractVersion: typeof educationCloudContractVersion;
  projectId: string;
  role: EducationCloudRole;
  sessions: EducationCloudSession[];
  journals: EducationCloudJournal[];
};
type SessionExpectation = { sessionId: string; expectedSessionRevision: number };
type JournalExpectation = SessionExpectation & {
  expectedJournalRevision: number;
  expectedContentVersion: number;
};
export type EducationCloudCommand =
  | { type: "createSession"; input: SessionInput }
  | (SessionExpectation & { type: "setSessionStatus"; status: SessionInput["status"] })
  | (SessionExpectation & {
      type: "saveJournal";
      expectedJournalRevision: number | null;
      content: JournalContent;
    })
  | (JournalExpectation & { type: "submitJournal" })
  | (JournalExpectation & { type: "returnJournal"; reason: string })
  | (JournalExpectation & { type: "finalizeJournal"; reason: string });
export type EducationCloudReceipt = {
  contractVersion: typeof educationCloudContractVersion;
  requestId: string;
  projectId: string;
  actorId: string;
  operation: EducationCloudCommand["type"];
  sessionId: string;
  sessionRevision: number;
  journalRevision: number | null;
  contentVersion: number | null;
  createdAt: string;
};
export interface EducationCloudRepository {
  selectProject(projectId: string): void;
  invalidate(): void;
  load(): Promise<EducationCloudSnapshot>;
  execute(requestId: string, command: EducationCloudCommand): Promise<EducationCloudReceipt>;
  dispose(): void;
}
export type EducationCloudErrorCode = "access" | "conflict" | "contract" | "unavailable" | "indeterminate";
export class EducationCloudError extends Error {
  constructor(
    readonly code: EducationCloudErrorCode,
    message: string,
    readonly requestId?: string,
    readonly mayHaveCommitted = false,
  ) {
    super(message);
    this.name = "EducationCloudError";
  }
}

const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const keys = (v: Record<string, unknown>, required: readonly string[]) =>
  Object.keys(v).length === required.length && required.every(key => Object.hasOwn(v, key));
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: unknown): v is string => typeof v === "string" && uuidPattern.test(v);
const positive = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0 && (v as number) <= 2147483647;
const nullablePositive = (v: unknown) => v === null || positive(v);
const text = (v: unknown, maximum: number, required = false): v is string =>
  typeof v === "string" && v.length <= maximum && (!required || !!v.trim());
const date = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
const timestamp = (v: unknown): v is string => typeof v === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(v) &&
  date(v.slice(0, 10)) && Number.isFinite(Date.parse(v));
const operationNames: EducationCloudCommand["type"][] = ["createSession", "setSessionStatus", "saveJournal", "submitJournal", "returnJournal", "finalizeJournal"];
const validRole = (v: unknown): v is EducationCloudRole => v === "coordinator" || v === "developer" || v === "reviewer";
function invalidContract(): never {
  throw new EducationCloudError("contract", "교육 공동 저장 계약을 확인할 수 없습니다. 입력과 원본을 보관하고 연결 버전을 확인해 주세요.");
}
function sessionInput(v: unknown): v is SessionInput {
  return record(v) && keys(v, ["program", "academicYear", "date", "periodLabel", "instructorAlias", "status"]) &&
    text(v.program, 80, true) && text(v.periodLabel, 40, true) && text(v.instructorAlias, 40, true) &&
    typeof v.academicYear === "string" && /^\d{4}$/.test(v.academicYear) && Number(v.academicYear) >= 1900 && Number(v.academicYear) <= 2200 &&
    date(v.date) && (v.status === "planned" || v.status === "cancelled");
}
function content(v: unknown): v is JournalContent {
  return record(v) && keys(v, ["activity", "nextPlan", "actualMinutes"]) && text(v.activity, 1500) && text(v.nextPlan, 1000) &&
    Number.isSafeInteger(v.actualMinutes) && (v.actualMinutes as number) >= 0 && (v.actualMinutes as number) <= 720;
}

/** Clones the command before authentication/network awaits; caller edits cannot alter an in-flight request. */
export function parseEducationCloudCommand(value: unknown): EducationCloudCommand {
  if (!record(value) || !operationNames.includes(value.type as EducationCloudCommand["type"])) invalidContract();
  if (value.type === "createSession") {
    if (!keys(value, ["type", "input"]) || !sessionInput(value.input)) invalidContract();
  } else {
    if (!uuid(value.sessionId) || !positive(value.expectedSessionRevision)) invalidContract();
    if (value.type === "setSessionStatus") {
      if (!keys(value, ["type", "sessionId", "expectedSessionRevision", "status"]) || (value.status !== "planned" && value.status !== "cancelled")) invalidContract();
    } else if (value.type === "saveJournal") {
      if (!keys(value, ["type", "sessionId", "expectedSessionRevision", "expectedJournalRevision", "content"]) || !nullablePositive(value.expectedJournalRevision) || !content(value.content)) invalidContract();
    } else {
      const expected = ["type", "sessionId", "expectedSessionRevision", "expectedJournalRevision", "expectedContentVersion"];
      if (value.type !== "submitJournal") expected.push("reason");
      if (!keys(value, expected) || !positive(value.expectedJournalRevision) || !positive(value.expectedContentVersion) ||
          (value.type !== "submitJournal" && !text(value.reason, 500, value.type === "returnJournal"))) invalidContract();
    }
  }
  return structuredClone(value) as EducationCloudCommand;
}

export function parseEducationCloudSnapshot(value: unknown): EducationCloudSnapshot {
  if (!record(value) || !keys(value, ["contractVersion", "projectId", "role", "sessions", "journals"]) ||
      value.contractVersion !== educationCloudContractVersion || !uuid(value.projectId) || !validRole(value.role) ||
      !Array.isArray(value.sessions) || value.sessions.length > 200 || !Array.isArray(value.journals) || value.journals.length > 200) invalidContract();
  const sessions: EducationSession[] = value.sessions.map((v: unknown) => {
    if (!record(v) || !keys(v, ["id", "revision", "program", "academicYear", "date", "periodLabel", "instructorAlias", "status", "createdBy", "createdAt"]) ||
        !uuid(v.id) || !positive(v.revision) || !uuid(v.createdBy) || !timestamp(v.createdAt)) invalidContract();
    const { id, revision: _, createdBy: _by, createdAt: _at, ...input } = v;
    if (!sessionInput(input)) invalidContract();
    return { id, ...input };
  });
  const journals: EducationJournal[] = value.journals.map((v: unknown) => {
    if (!record(v) || !keys(v, ["sessionId", "revision", "status", "versions", "submittedVersion", "finalizedVersion", "events"]) ||
        !uuid(v.sessionId) || !Array.isArray(v.versions) || v.versions.length > 100 || !Array.isArray(v.events) || v.events.length > 400) invalidContract();
    const versions = v.versions.map((version: unknown) => {
      if (!record(version) || !keys(version, ["version", "templateVersion", "activity", "nextPlan", "actualMinutes", "createdBy", "createdAt"]) ||
          !uuid(version.createdBy) || !timestamp(version.createdAt) || !positive(version.version) || version.templateVersion !== educationTemplateVersion) invalidContract();
      const { createdBy: _by, createdAt: _at, version: number, templateVersion, ...fields } = version;
      if (!content(fields)) invalidContract();
      return { ...fields, version: number, templateVersion };
    });
    const events = v.events.map((event: unknown, index: number) => {
      if (!record(event) || !keys(event, ["sequence", "action", "version", "reason", "actorId", "createdAt"]) ||
          event.sequence !== index + 1 || !uuid(event.actorId) || !timestamp(event.createdAt)) invalidContract();
      const { sequence: _, actorId: _actor, createdAt: _at, ...fields } = event;
      return fields;
    });
    return { ...v, versions, events } as EducationJournal;
  });
  if (new Set(sessions.map(session => session.id)).size !== sessions.length ||
      new Set(journals.map(journal => journal.sessionId)).size !== journals.length ||
      journals.some(journal => !sessions.some(session => session.id === journal.sessionId))) invalidContract();
  // The database owns cross-session normalized identity. PostgreSQL lower() and JS locale casing
  // can differ (e.g. contextual Greek sigma); local demo deduplication must not reject a valid read.
  // Reuse the strict field/event replay for each server UUID and its own journal instead.
  for (const session of sessions) {
    const journal = journals.find(journal => journal.sessionId === session.id);
    if (!validateEducationState({ schemaVersion: 1, revision: 0, sessions: [session], journals: journal ? [journal] : [] })) invalidContract();
  }
  return structuredClone(value) as EducationCloudSnapshot;
}

export function parseEducationCloudReceipt(value: unknown): EducationCloudReceipt {
  if (!record(value) || !keys(value, ["contractVersion", "requestId", "projectId", "actorId", "operation", "sessionId", "sessionRevision", "journalRevision", "contentVersion", "createdAt"]) ||
      value.contractVersion !== educationCloudContractVersion || !uuid(value.requestId) || !uuid(value.projectId) || !uuid(value.actorId) || !uuid(value.sessionId) ||
      !operationNames.includes(value.operation as EducationCloudCommand["type"]) || !positive(value.sessionRevision) || !nullablePositive(value.journalRevision) ||
      !nullablePositive(value.contentVersion) || !timestamp(value.createdAt)) invalidContract();
  if (value.operation === "createSession" && (value.sessionRevision !== 1 || value.journalRevision !== null || value.contentVersion !== null)) invalidContract();
  if (value.operation !== "createSession" && value.operation !== "setSessionStatus" && (!positive(value.journalRevision) || !positive(value.contentVersion))) invalidContract();
  return structuredClone(value) as EducationCloudReceipt;
}

type Client = Pick<SupabaseClient, "auth" | "rpc">;
type Context = { generation: number; projectId: string; actorId: string };

/** Uses the existing configured authenticated client. Creates no credentials, users, or localStorage fallback. */
export class SupabaseEducationCloudRepository implements EducationCloudRepository {
  private generation = 0;
  private projectId = "";
  private actorId = "";
  private observedActorId: string | null = null;
  private disposed = false;
  private readonly unsubscribe: () => void;
  constructor(private readonly client: Client) {
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      const next = session?.user.id.toLowerCase() ?? "";
      if (event === "SIGNED_OUT" || (this.observedActorId !== null && next !== this.observedActorId) || (this.actorId && next !== this.actorId)) this.invalidate();
      this.observedActorId = next;
    });
    this.unsubscribe = () => subscription.unsubscribe();
  }
  selectProject(projectId: string) {
    if (this.disposed || !uuid(projectId)) invalidContract();
    this.generation++;
    this.projectId = projectId.toLowerCase();
  }
  invalidate() {
    this.generation++;
    this.projectId = "";
    this.actorId = "";
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.invalidate();
    this.unsubscribe();
  }
  private assertCurrent(context: Pick<Context, "generation" | "projectId">, requestId?: string, sent = false) {
    if (this.disposed || context.generation !== this.generation || context.projectId !== this.projectId)
      throw new EducationCloudError("access", "계정 또는 프로젝트가 바뀌어 이전 응답을 폐기했습니다. 현재 계정에서 다시 확인해 주세요.", requestId, sent);
  }
  private async context(): Promise<Context> {
    if (this.disposed || !this.projectId) throw new EducationCloudError("access", "로그인한 계정의 프로젝트를 선택한 뒤 진행해 주세요.");
    const current = { generation: this.generation, projectId: this.projectId };
    let response: Awaited<ReturnType<Client["auth"]["getUser"]>>;
    try { response = await this.client.auth.getUser(); }
    catch { this.assertCurrent(current); throw new EducationCloudError("unavailable", "로그인 연결을 확인하지 못했습니다. 입력을 유지하고 다시 확인해 주세요."); }
    this.assertCurrent(current);
    if (response.error || !response.data.user || !uuid(response.data.user.id)) {
      if (!response.error || response.error.status === 401 || response.error.status === 403 || response.error.name === "AuthSessionMissingError") {
        this.invalidate();
        throw new EducationCloudError("access", "로그인한 계정을 확인할 수 없습니다. 다시 로그인해 주세요.");
      }
      throw new EducationCloudError("unavailable", "로그인 연결을 확인하지 못했습니다. 입력을 유지하고 다시 확인해 주세요.");
    }
    const actorId = response.data.user.id.toLowerCase();
    if ((this.actorId && this.actorId !== actorId) || (this.observedActorId !== null && this.observedActorId !== actorId)) {
      this.invalidate();
      throw new EducationCloudError("access", "로그인 계정이 바뀌었습니다. 현재 계정에서 프로젝트를 다시 선택해 주세요.");
    }
    this.actorId = actorId;
    return { ...current, actorId };
  }
  private serverError(error: { code?: string }, requestId?: string): never {
    if (["42501", "PGRST301", "PGRST302", "PGRST303"].includes(error.code ?? "")) {
      this.invalidate();
      throw new EducationCloudError("access", "현재 계정의 프로젝트 참여 권한과 DEV 동작 권한을 다시 확인해 주세요.", requestId);
    }
    if (["40001", "23505", "P0002"].includes(error.code ?? ""))
      throw new EducationCloudError("conflict", "다른 저장 또는 요청과 충돌했습니다. 입력과 요청 ID를 유지하고 최신 기록을 비교해 주세요.", requestId);
    if (error.code === "22023") throw new EducationCloudError("contract", "교육 공동 저장 요청 형식을 확인해 주세요. 입력과 요청 ID는 유지합니다.", requestId);
    throw new EducationCloudError(requestId ? "indeterminate" : "unavailable", requestId
      ? "저장 결과를 확인하지 못했습니다. 새 요청을 만들지 말고 같은 요청 ID와 내용으로 결과를 다시 확인해 주세요."
      : "교육 공동 자료를 불러오지 못했습니다. 연결을 확인하고 다시 시도해 주세요.", requestId, !!requestId);
  }
  async load(): Promise<EducationCloudSnapshot> {
    const context = await this.context();
    this.assertCurrent(context);
    let response;
    try { response = await this.client.rpc("portal_education_read", { p_project_id: context.projectId, p_expected_actor_id: context.actorId }); }
    catch { this.assertCurrent(context); throw new EducationCloudError("unavailable", "교육 공동 자료를 불러오지 못했습니다. 연결을 확인하고 다시 시도해 주세요."); }
    this.assertCurrent(context);
    if (response.error) this.serverError(response.error);
    const snapshot = parseEducationCloudSnapshot(response.data);
    if (snapshot.projectId.toLowerCase() !== context.projectId) invalidContract();
    return snapshot;
  }
  async execute(requestId: string, command: EducationCloudCommand): Promise<EducationCloudReceipt> {
    if (!uuid(requestId)) invalidContract();
    const request = requestId.toLowerCase(), payload = parseEducationCloudCommand(command);
    const context = await this.context();
    this.assertCurrent(context, request);
    let response;
    try {
      // The SDK may acquire a refreshed/different token asynchronously. The server must compare this
      // precondition to auth.uid(); it never uses a client value as the recorded actor.
      response = await this.client.rpc("portal_education_command", { p_project_id: context.projectId, p_request_id: request, p_expected_actor_id: context.actorId, p_command: payload });
    } catch {
      this.assertCurrent(context, request, true);
      throw new EducationCloudError("indeterminate", "저장 응답을 확인하지 못했습니다. 입력을 유지하고 같은 요청 ID와 내용으로 결과를 다시 확인해 주세요.", request, true);
    }
    this.assertCurrent(context, request, true);
    if (response.error) this.serverError(response.error, request);
    try {
      const receipt = parseEducationCloudReceipt(response.data);
      if (receipt.projectId.toLowerCase() !== context.projectId || receipt.actorId.toLowerCase() !== context.actorId || receipt.requestId.toLowerCase() !== request ||
          receipt.operation !== payload.type || (payload.type !== "createSession" && receipt.sessionId.toLowerCase() !== payload.sessionId.toLowerCase())) invalidContract();
      return receipt;
    } catch (error) {
      if (error instanceof EducationCloudError)
        throw new EducationCloudError("contract", "저장 영수증을 확인할 수 없습니다. 입력을 지우지 말고 같은 요청 ID와 내용으로 결과를 다시 확인해 주세요.", request, true);
      throw error;
    }
  }
}
