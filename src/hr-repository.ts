import type { SupabaseClient } from "@supabase/supabase-js";
import type { HrSnapshot } from "./hr-model";
import { SupabaseStaffDirectoryRepository } from "./staff-directory-repository";
export type HrScope = { userId: string; projectId: string };
export interface HrRepository {
  read(scope: HrScope): Promise<HrSnapshot>;
  command(
    scope: HrScope,
    id: string,
    command: Record<string, unknown>,
  ): Promise<unknown>;
  attachment(
    scope: HrScope,
    tripId: string,
    id: string,
  ): Promise<{ name: string; base64: string }>;
}
export class HrCloudError extends Error {
  constructor(
    message: string,
    readonly uncertain = false,
    readonly denied = false,
  ) {
    super(message);
  }
}
export class SupabaseHrRepository implements HrRepository {
  constructor(private client: SupabaseClient) {}
  private async rpc(
    scope: HrScope,
    name: string,
    extra: Record<string, unknown> = {},
  ) {
    const before = await this.client.auth.getUser();
    if (before.error || before.data.user?.id !== scope.userId)
      throw new HrCloudError("로그인 계정을 다시 확인하세요.", false, true);
    let result;
    try {
      result = await this.client.rpc(name, {
        p_project_id: scope.projectId,
        p_expected_actor_id: scope.userId,
        ...extra,
      });
    } catch {
      throw new HrCloudError(
        "서버 결과를 확인하지 못했습니다. 같은 입력으로 다시 확인하세요.",
        name === "portal_hr_command",
      );
    }
    const after = await this.client.auth.getUser();
    if (after.error || after.data.user?.id !== scope.userId)
      throw new HrCloudError(
        "계정이 변경되어 요청을 닫았습니다.",
        name === "portal_hr_command",
        true,
      );
    if (result.error)
      throw new HrCloudError(
        result.error.code === "42501"
          ? "인사·행정 권한 또는 프로젝트 참여를 확인하세요."
          : result.error.code === "40001"
            ? "다른 담당자가 변경했습니다. 새로고침 후 다시 확인하세요."
            : result.error.code === "22023"
              ? result.error.message
              : "서버 결과를 확인하지 못했습니다. 저장 요청은 같은 입력으로 다시 확인하세요.",
        ![
          "42501",
          "40001",
          "22023",
          "23505",
          "23503",
          "23514",
          "22P02",
        ].includes(result.error.code) && name === "portal_hr_command",
        result.error.code === "42501",
      );
    return result.data;
  }
  async read(scope: HrScope): Promise<HrSnapshot> {
    const s = await this.rpc(scope, "portal_hr_read");
    if (
      !s ||
      s.projectId !== scope.projectId ||
      s.actorId !== scope.userId ||
      !Array.isArray(s.leaves) ||
      !Array.isArray(s.trips) ||
      !Array.isArray(s.profiles) ||
      !Array.isArray(s.directory) ||
      !Array.isArray(s.grants) ||
      !Array.isArray(s.roles) ||
      typeof s.hr !== "boolean" ||
      typeof s.admin !== "boolean"
    )
      throw new Error("인사 원장의 응답을 확인하지 못했습니다.");
    if (s.hr) {
      const roster = await new SupabaseStaffDirectoryRepository(this.client).read(scope);
      const current = await this.client.auth.getUser();
      if (current.error || current.data.user?.id !== scope.userId) throw new HrCloudError("계정이 변경되어 직원 목록을 닫았습니다.", false, true);
      const active = roster.staff.filter(row => !row.archivedAt && row.data.status !== "inactive");
      s.directoryFilters = active.map(row => ({ department: row.data.department, position: row.data.position }));
      const counts = new Map<string, number>();
      for (const row of active) if (row.accountUserId) counts.set(row.accountUserId, (counts.get(row.accountUserId) ?? 0) + 1);
      s.directory = active.filter(row => row.accountUserId && counts.get(row.accountUserId) === 1).map(row => ({ userId: row.accountUserId!, name: row.data.name, department: row.data.department, position: row.data.position }));
    }
    return s;
  }
  async command(scope: HrScope, id: string, command: Record<string, unknown>) {
    const receipt = await this.rpc(scope, "portal_hr_command", {
      p_request_id: id,
      p_command: command,
    });
    if (receipt?.saved !== true)
      throw new HrCloudError(
        "저장 응답을 확인하지 못했습니다. 같은 입력으로 다시 확인하세요.",
        true,
      );
    return receipt;
  }
  attachment(scope: HrScope, tripId: string, id: string) {
    return this.rpc(scope, "portal_hr_attachment", {
      p_trip_id: tripId,
      p_attachment_id: id,
    });
  }
}
