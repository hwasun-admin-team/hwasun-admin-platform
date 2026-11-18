import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  StaffDirectoryCommand,
  StaffDirectoryReceipt,
  StaffDirectoryRepository,
  StaffDirectoryScope,
  StaffDirectorySnapshot,
} from "./staff-directory-types";

const uuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const timestamp = (v: unknown) => typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) && Number.isFinite(Date.parse(v));
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const sourceValid = (v: unknown) => v === null || (object(v) && Object.keys(v).length === 5 &&
  typeof v.sourceName === "string" && v.sourceName.length > 0 && v.sourceName.length <= 200 &&
  typeof v.sheet === "string" && v.sheet.length > 0 && v.sheet.length <= 120 &&
  typeof v.sourceSha256 === "string" && /^[0-9a-f]{64}$/.test(v.sourceSha256) &&
  typeof v.sourceKey === "string" && /^[0-9a-f]{64}$/.test(v.sourceKey) &&
  Number.isInteger(v.row) && Number(v.row) >= 1 && Number(v.row) <= 1000000);

export class StaffDirectoryError extends Error {
  constructor(message: string, readonly uncertain = false, readonly denied = false, readonly conflict = false) {
    super(message);
  }
}

export class SupabaseStaffDirectoryRepository implements StaffDirectoryRepository {
  constructor(private client: SupabaseClient) {}

  private async rpc(scope: StaffDirectoryScope, name: string, extra: Record<string, unknown> = {}) {
    let before;
    try { before = await this.client.auth.getUser(); }
    catch { throw new StaffDirectoryError("로그인 계정을 확인하지 못했습니다. 다시 확인하세요."); }
    if (before.error && before.error.status !== 401 && before.error.status !== 403 && before.error.name !== "AuthSessionMissingError")
      throw new StaffDirectoryError("로그인 확인 연결이 중단되었습니다. 작성 내용을 유지한 채 다시 확인하세요.");
    if (before.error || before.data.user?.id !== scope.userId)
      throw new StaffDirectoryError("로그인 계정을 다시 확인하세요.", false, true);
    const writing = name === "portal_staff_directory_command";
    let result;
    try {
      result = await this.client.rpc(name, {
        p_project_id: scope.projectId,
        p_expected_actor_id: scope.userId,
        ...extra,
      });
    } catch {
      throw new StaffDirectoryError("서버 결과를 확인하지 못했습니다. 같은 입력으로 다시 확인하세요.", writing);
    }
    let after;
    try { after = await this.client.auth.getUser(); }
    catch { throw new StaffDirectoryError("현재 계정을 확인하지 못했습니다. 같은 요청으로 다시 확인하세요.", writing); }
    if (after.error)
      throw new StaffDirectoryError("현재 계정을 확인하지 못했습니다. 같은 요청으로 다시 확인하세요.", writing,
        after.error.status === 401 || after.error.status === 403 || after.error.name === "AuthSessionMissingError");
    if (after.data.user?.id !== scope.userId)
      throw new StaffDirectoryError("계정이 변경되어 요청을 닫았습니다.", writing, true);
    if (result.error) {
      const code = result.error.code;
      const denied = code === "42501";
      const conflict = ["40001", "23505"].includes(code);
      throw new StaffDirectoryError(
        denied ? "현재 기관의 인사관리 권한을 확인하세요."
          : conflict ? "다른 변경 또는 명부 중복을 확인한 뒤 다시 저장하세요."
          : code === "22023" ? result.error.message
          : "서버 결과를 확인하지 못했습니다. 같은 입력으로 다시 확인하세요.",
        writing && !["42501", "40001", "22023", "23505", "23503", "23514", "22P02"].includes(code),
        denied,
        conflict,
      );
    }
    return result.data;
  }

  async read(scope: StaffDirectoryScope): Promise<StaffDirectorySnapshot> {
    const selected = { ...scope };
    const value = await this.rpc(selected, "portal_staff_directory_read");
    if (!value || value.contractVersion !== "staff-directory-1" || value.projectId !== selected.projectId ||
        value.actorId !== selected.userId || !Array.isArray(value.staff) || value.staff.some((r: unknown) => {
          if (!object(r)) return true;
          const record = r;
          if (!uuid(record.id) || !Number.isInteger(record.revision) || Number(record.revision) < 1 || Number(record.revision) > 1000000 ||
              !(record.accountUserId === null || uuid(record.accountUserId)) || !(record.archivedAt === null || timestamp(record.archivedAt)) || !sourceValid(record.source) ||
              !timestamp(record.updatedAt) || !uuid(record.updatedBy) || !object(record.data)) return true;
          const data = record.data as Record<string, unknown>;
          return Object.keys(data).length !== 9 || ["employeeNumber", "name", "department", "position", "email", "phone", "notes"].some(k => typeof data[k] !== "string") ||
            !String(data.employeeNumber).trim() || !String(data.name).trim() ||
            !(data.hireDate === null || (typeof data.hireDate === "string" && /^\d{4}-\d\d-\d\d$/.test(data.hireDate))) ||
            !["unknown", "active", "inactive"].includes(String(data.status));
        })) throw new StaffDirectoryError("직원 명부의 응답을 확인하지 못했습니다.");
    if (value.accounts !== undefined && (!Array.isArray(value.accounts) || value.accounts.some((account: unknown) =>
      !object(account) || !uuid(account.userId) || typeof account.email !== "string" || !account.email || account.email.length > 254)))
      throw new StaffDirectoryError("연결 가능한 계정 목록을 확인하지 못했습니다.");
    return value;
  }

  async command(scope: StaffDirectoryScope, command: StaffDirectoryCommand, requestId: string): Promise<StaffDirectoryReceipt> {
    const selected = { ...scope }, submitted = structuredClone(command);
    const value = await this.rpc(selected, "portal_staff_directory_command", { p_request_id: requestId, p_command: submitted });
    if (!value || value.contractVersion !== "staff-directory-1" || value.requestId !== requestId || value.saved !== true ||
        !Number.isInteger(value.imported) || value.imported < 0 || !Number.isInteger(value.skipped) || value.skipped < 0 ||
        (submitted.type === "importStaff"
          ? value.id !== null || value.revision !== null || value.imported + value.skipped !== submitted.rows.length
          : value.id !== submitted.id || value.revision !== submitted.expectedRevision + 1 || value.imported !== 0 || value.skipped !== 0))
      throw new StaffDirectoryError("저장 결과를 확인하지 못했습니다. 같은 입력으로 다시 확인하세요.", true);
    return value;
  }
}
