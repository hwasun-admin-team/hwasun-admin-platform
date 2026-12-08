import type { SupabaseClient } from "@supabase/supabase-js";
import { opsUUID } from "./operations-model";
import { SharedDutyError, type SharedDutyScope } from "./shared-staff-duty-api";

export const evidenceScopes = {
  private: "나만 보기",
  selected: "일부 공개",
  project: "기관 전체 공개",
} as const;
export type EvidenceVisibility = keyof typeof evidenceScopes;
export type EvidenceTarget = { source: "duty" | "workflow"; parentId: string; fileId: string };
export type EvidencePermissions = { visibilityMode?: EvidenceVisibility; canManageAccess?: boolean; isResponseOriginal?: boolean };
export type EvidencePolicy = { visibility: EvidenceVisibility; recipientIds: string[]; revision: number; canManage: boolean };
export type EvidencePerson = { id: string; name: string; team: string | null };

const invalid = (message: string) => new SharedDutyError("invalid", message);
const denied = () => new SharedDutyError("access", "이 원본의 공개 범위를 변경할 권한이 없습니다.");
const unavailable = () => new SharedDutyError("unavailable", "공개 범위를 확인하지 못했습니다. 최신 범위를 다시 조회해 주세요.");
export const isEvidenceVisibility = (value: unknown): value is EvidenceVisibility =>
  value === "private" || value === "selected" || value === "project";

function parsePolicy(value: unknown): EvidencePolicy {
  const p = value as Partial<EvidencePolicy> | null;
  if (!p || !isEvidenceVisibility(p.visibility) || typeof p.canManage !== "boolean" ||
      !Number.isSafeInteger(p.revision) || p.revision! < 0 ||
      !Array.isArray(p.recipientIds) || !p.recipientIds.every(opsUUID) ||
      new Set(p.recipientIds).size !== p.recipientIds.length ||
      (p.visibility !== "selected" && p.recipientIds.length > 0)) throw unavailable();
  return { visibility: p.visibility, canManage: p.canManage, revision: p.revision!, recipientIds: [...p.recipientIds].sort() };
}

export function createEvidenceAccessApi(client: SupabaseClient, scope: SharedDutyScope, active: () => boolean) {
  const listeners = new Set<(target: EvidenceTarget, visibility: EvidenceVisibility) => void>();
  async function request(target: EvidenceTarget, action: "get" | "people" | "set", visibility: EvidenceVisibility | null = null,
    recipients: string[] = [], revision: number | null = null) {
    if (!active()) throw denied();
    if (!opsUUID(target.fileId) || !opsUUID(target.parentId)) throw invalid("업무와 원본 자료를 다시 선택해 주세요.");
    let result;
    try {
      result = await client.rpc("portal_staff_evidence_access_v1", {
        p_project_id: scope.projectId, p_expected_actor_id: scope.userId, p_source: target.source,
        p_parent_id: target.parentId, p_file_id: target.fileId, p_action: action,
        p_visibility: visibility, p_recipients: recipients, p_expected_revision: revision,
      });
    } catch { if (!active()) throw denied(); throw unavailable(); }
    if (!active()) throw denied();
    if (result.error) {
      if (["42501","28000","PGRST301"].includes(result.error.code)) throw denied();
      if (result.error.code === "40001") throw invalid("다른 변경이 먼저 저장됐습니다. 최신 범위를 다시 조회해 주세요.");
      if (result.error.code === "22023") throw invalid("선택한 직원과 공개 범위를 다시 확인해 주세요.");
      throw unavailable();
    }
    return result.data;
  }
  return {
    subscribe(listener: (target: EvidenceTarget, visibility: EvidenceVisibility) => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async get(target: EvidenceTarget) { return parsePolicy(await request(target, "get")); },
    async people(target: EvidenceTarget): Promise<EvidencePerson[]> {
      const rows = await request(target, "people");
      if (!Array.isArray(rows)) throw unavailable();
      return rows.map(p => {
        if (!p || !opsUUID(p.id) || typeof p.name !== "string" || !p.name.trim() ||
            (p.team != null && typeof p.team !== "string")) throw unavailable();
        return { id: p.id, name: p.name, team: p.team ?? null };
      });
    },
    async save(target: EvidenceTarget, visibility: EvidenceVisibility, recipientIds: string[], expectedRevision: number) {
      const ids = visibility === "selected" ? [...new Set(recipientIds)].sort() : [];
      if (!isEvidenceVisibility(visibility) || !ids.every(opsUUID) || (visibility === "selected" && !ids.length) ||
          !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw invalid("공개 범위와 선택한 직원을 확인해 주세요.");
      const policy = parsePolicy(await request(target, "set", visibility, ids, expectedRevision));
      if (!policy.canManage || policy.visibility !== visibility || policy.recipientIds.join() !== ids.join() ||
          policy.revision < expectedRevision) throw unavailable();
      for (const listener of listeners) listener(target, policy.visibility);
      return policy;
    },
  };
}
export type EvidenceAccessApi = ReturnType<typeof createEvidenceAccessApi>;
