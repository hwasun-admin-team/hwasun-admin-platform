import type { SupabaseClient } from "@supabase/supabase-js";
import { accessUUID } from "./account-access-model";
import { seoulToday } from "./directory-presentation";
import {
  seoulClock, validateLedger, type LedgerKind, type LedgerRecord, type LedgerSnapshot, type LedgerValues,
} from "./office-ledger-model";

export type LedgerSave = {
  id: string; expectedRevision: number; values: LedgerValues;
  assigneeId: string | null; reason: string; requestId: string;
};
export interface LedgerApi {
  list(): Promise<LedgerSnapshot>;
  history(id: string): Promise<LedgerRecord[]>;
  save(record: LedgerSave): Promise<LedgerRecord>;
}

const messages = {
  denied: "현재 계정의 소속 기관과 대장 접근 권한을 확인해 주세요.",
  stale: "기록이 변경되었습니다. 최신 내용을 확인한 뒤 다시 작성해 주세요.",
  duplicate: "이미 등록된 번호입니다. 기존 기록과 번호를 확인해 주세요.",
  overlap: "같은 봉사자의 시간이 겹칩니다. 배치와 실제 활동 시간을 확인해 주세요.",
  invalid: "필수 항목과 처리 상태, 날짜, 담당자를 확인해 주세요.",
  failed: "처리 결과를 확인하지 못했습니다. 연결을 확인하고 같은 내용으로 다시 시도해 주세요.",
  integrity: "받은 기록이 요청과 일치하지 않습니다. 목록을 새로고침해 주세요.",
};
export class LedgerError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
    this.name = "LedgerError";
  }
}
function fail(code: LedgerError["code"]): never { throw new LedgerError(code); }

// Response diagnostics can contain a document number, staff information or a database key.
function rejectRequest(error: unknown, status?: number): never {
  const info = error as { code?: string; status?: number; name?: string } | null;
  const code = info?.code;
  if (info?.name === "AuthSessionMissingError" || [status, info?.status].some(v => v === 401 || v === 403) ||
      code && ["42501", "401", "403", "PGRST301", "PGRST302", "PGRST303"].includes(code)) fail("denied");
  if (code === "40001") fail("stale");
  if (code === "23505") fail("duplicate");
  if (code === "23P01") fail("overlap");
  if (code && ["22023", "22007", "23514", "23503", "23502"].includes(code)) fail("invalid");
  fail("failed");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
    Object.values(Object.getOwnPropertyDescriptors(value)).every(d => "value" in d && d.enumerable);
}

function exact(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return isRecord(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function stamp(value: unknown): value is string {
  return typeof value === "string" &&
    /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value.slice(0, 10) + "T00:00:00Z").toISOString().slice(0, 10) === value.slice(0, 10);
}

const clean = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.trim() === value && Array.from(value).length <= max &&
  !/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(value);

const revision = (value: unknown, initial = false): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= (initial ? 0 : 1) && value <= (initial ? 2147483646 : 2147483647);

function parseValues(kind: LedgerKind, input: unknown, writing = false): LedgerValues {
  const error = writing ? "invalid" : "integrity";
  if (!isRecord(input)) fail(error);
  const values = Object.fromEntries(Object.entries(input).map(([key, raw]) => {
    if (typeof raw !== "string") fail(error);
    const value = raw.replace(/\r\n?/g, "\n").trim();
    if (!writing && value !== raw) fail(error);
    return [key, value];
  }));
  // Let the server clock govern previously saved dates. A skewed local clock
  // should not invalidate the entire list or hide an earlier revision.
  const now = writing ? new Date() : null;
  const issues = validateLedger(kind, values, now ? seoulToday(now) : "2200-12-31", [], undefined, now ? seoulClock(now) : "23:59");
  if (Object.keys(issues).length) fail(error);
  return values;
}

function parseRow(kind: LedgerKind, input: unknown): LedgerRecord {
  if (!exact(input, ["id", "revision", "assigneeId", "updatedAt", "reason", "values"]) ||
      !accessUUID(input.id) || !revision(input.revision) || !stamp(input.updatedAt) ||
      input.assigneeId !== null && !accessUUID(input.assigneeId) ||
      !clean(input.reason, 120) || !input.reason || (input.revision === 1) !== (input.reason === "최초 등록")) fail("integrity");
  return { id: input.id.toLowerCase(), revision: input.revision, assigneeId: input.assigneeId?.toLowerCase() ?? null,
    updatedAt: input.updatedAt, reason: input.reason, values: parseValues(kind, input.values) };
}

function parseSnapshot(kind: LedgerKind, input: unknown): LedgerSnapshot {
  if (!exact(input, ["canWrite", "records", "assignees"]) || typeof input.canWrite !== "boolean" ||
      !Array.isArray(input.records) || !Array.isArray(input.assignees) ||
      !input.canWrite && input.assignees.length > 0) fail("integrity");
  const records = input.records.map(row => parseRow(kind, row));
  const assignees = input.assignees.map(row => {
    if (!exact(row, ["id", "name"]) || !accessUUID(row.id) || !clean(row.name, 120) || !row.name) fail("integrity");
    return { id: row.id.toLowerCase(), name: row.name };
  });
  for (const rows of [records, assignees]) {
    if (new Set(rows.map(row => row.id)).size !== rows.length) fail("integrity");
  }
  return { canWrite: input.canWrite, records, assignees };
}

function saveFields(kind: LedgerKind, input: unknown): LedgerSave {
  if (!exact(input, ["id", "requestId", "expectedRevision", "assigneeId", "reason", "values"]) ||
      !accessUUID(input.id) || !accessUUID(input.requestId) || !revision(input.expectedRevision, true) ||
      input.assigneeId !== null && !accessUUID(input.assigneeId) || typeof input.reason !== "string") fail("invalid");
  const reason = input.reason.trim();
  if (!clean(reason, 120) || !reason || (input.expectedRevision === 0) !== (reason === "최초 등록")) fail("invalid");
  const values = parseValues(kind, input.values, true);
  if (input.expectedRevision === 0 && values.status === "취소") fail("invalid");
  return { id: input.id.toLowerCase(), requestId: input.requestId.toLowerCase(), expectedRevision: input.expectedRevision,
    assigneeId: input.assigneeId?.toLowerCase() ?? null, reason, values };
}

export function ledgerApi(client: SupabaseClient, scope: { userId: string; projectId: string },
  kind: LedgerKind, active: () => boolean): LedgerApi {
  const { userId, projectId } = scope;
  function current() {
    if (!active() || scope.userId !== userId || scope.projectId !== projectId ||
        !accessUUID(userId) || !accessUUID(projectId) || !["official", "safety", "volunteer"].includes(kind)) fail("denied");
  }
  async function call<T>(command: object, parse: (input: unknown) => T): Promise<T> {
    current();
    let result;
    try {
      result = await client.rpc("portal_office_ledgers_v1", {
        p_project_id: projectId, p_expected_actor_id: userId, p_kind: kind, p_command: command,
      });
    } catch (error) { current(); rejectRequest(error); }
    current();
    if (result?.error || result?.status >= 400) rejectRequest(result.error, result.status);
    return parse(result?.data);
  }
  return {
    list() { return call({ op: "list" }, data => parseSnapshot(kind, data)); },
    async history(id) {
      current();
      if (!accessUUID(id)) fail("invalid");
      id = id.toLowerCase();
      return call({ op: "history", id }, data => {
        if (!exact(data, ["records"]) || !Array.isArray(data.records) || !data.records.length) fail("integrity");
        const rows = data.records.map(row => parseRow(kind, row));
        if (rows.some((row, i) => row.id !== id || row.revision !== rows.length - i)) fail("integrity");
        return rows;
      });
    },
    async save(input) {
      current();
      const record = saveFields(kind, input);
      return call({ op: "save", ...record }, data => {
        const saved = parseRow(kind, data);
        if (saved.id !== record.id || saved.revision !== record.expectedRevision + 1 ||
            saved.assigneeId !== record.assigneeId || saved.reason !== record.reason ||
            Object.keys(saved.values).length !== Object.keys(record.values).length ||
            Object.entries(record.values).some(([key, value]) => saved.values[key] !== value)) fail("integrity");
        return saved;
      });
    },
  };
}
