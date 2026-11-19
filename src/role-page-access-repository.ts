import type { SupabaseClient } from "@supabase/supabase-js";
import { accessUUID } from "./account-access-model";
import { AccountAccessError, VerifiedAccessRPC } from "./account-access-repository";
import type { OpsScope } from "./operations-types";
import { parseRolePageCommand, parseRolePageReceipt, parseRolePageSnapshot } from "./role-page-access-model";
import type { RolePageAccessCommand, RolePageAccessReceipt, RolePageAccessSnapshot } from "./role-page-access-types";

export interface RolePageAccessRepository {
  read(scope: OpsScope): Promise<RolePageAccessSnapshot>;
  save(scope: OpsScope, requestId: string, command: RolePageAccessCommand): Promise<RolePageAccessReceipt>;
  invalidate(): void;
}
function checkedScope(scope: OpsScope): OpsScope {
  if (!scope || !accessUUID(scope.userId) || !accessUUID(scope.projectId)) throw new AccountAccessError("access", "현재 계정과 기관을 확인해 주세요.");
  return { userId: scope.userId.toLowerCase(), projectId: scope.projectId.toLowerCase() };
}
export class SupabaseRolePageAccessRepository implements RolePageAccessRepository {
  private readonly rpc: VerifiedAccessRPC;
  constructor(client: SupabaseClient) { this.rpc = new VerifiedAccessRPC(client); }
  invalidate() { this.rpc.invalidate(); }
  dispose() { this.rpc.dispose(); }
  async read(input: OpsScope): Promise<RolePageAccessSnapshot> {
    const scope = checkedScope(input);
    const raw = await this.rpc.call(scope.userId, scope.projectId, "portal_role_page_read_v3", { p_project_id: scope.projectId });
    try { return parseRolePageSnapshot(raw, scope); }
    catch { throw new AccountAccessError("unavailable", "현재 계정·기관의 페이지 설정 응답을 확인할 수 없습니다."); }
  }
  async save(input: OpsScope, requestId: string, command: RolePageAccessCommand): Promise<RolePageAccessReceipt> {
    const scope = checkedScope(input);
    if (!accessUUID(requestId)) throw new AccountAccessError("invalid", "저장 요청 번호를 확인해 주세요.");
    const id = requestId.toLowerCase();
    let parsed: RolePageAccessCommand;
    try { parsed = parseRolePageCommand(command); }
    catch { throw new AccountAccessError("invalid", "저장할 역할·페이지·확인 버전을 확인해 주세요."); }
    const raw = await this.rpc.call(scope.userId, scope.projectId, "portal_role_page_command_v3", { p_project_id: scope.projectId, p_request_id: id, p_command: parsed }, true);
    try { return parseRolePageReceipt(raw, scope, id, parsed); }
    catch { throw new AccountAccessError("indeterminate", "저장 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인해 주세요.", true); }
  }
}
