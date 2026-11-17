import type { SupabaseClient } from "@supabase/supabase-js";
import {
  vaultRecord,
  type VaultScope,
  type VaultRecord,
  type VaultFile,
} from "./instructor-payment-model";
export type VaultCommand = {
  type: "save" | "reserve" | "commit" | "review" | "linkJournal";
  id: string;
  instructorId: string;
  kind: VaultRecord["kind"];
  expectedRevision: number;
  data: object;
};
export class InstructorVaultRepository {
  constructor(private client: SupabaseClient) {}
  private async actor(scope: VaultScope) {
    const { data, error } = await this.client.auth.getUser();
    if (error || data.user?.id !== scope.userId)
      throw Error("로그인 계정이 변경되었습니다.");
  }
  private async rpc(scope: VaultScope, name: string, extra: object) {
    await this.actor(scope);
    const { data, error } = await this.client.rpc(name, {
      p_project_id: scope.projectId,
      p_expected_actor_id: scope.userId,
      ...extra,
    });
    await this.actor(scope);
    if (error) {
      if (error.code === "40001")
        throw Error("다른 담당자가 수정했습니다. 새로고침 후 대조하세요.");
      if (error.code === "42501")
        throw Error("강사 보호 서류 관리자 권한이 필요합니다.");
      if (error.code === "PGRST202" || error.code === "42883")
        throw Error(
          "강사 보호 원장 서버 적용 대기 · 실제 저장·업로드는 아직 사용할 수 없습니다.",
        );
      throw Error(
        "처리 결과를 확인하지 못했습니다. 같은 요청으로 재확인하세요.",
      );
    }
    return data;
  }
  async read(scope: VaultScope) {
    const v = await this.rpc(scope, "portal_instructor_vault_read", {});
    if (
      v?.version !== "instructor-vault-1" ||
      v.projectId !== scope.projectId ||
      !Array.isArray(v.records)
    )
      throw Error("서버 원장 형식을 확인하지 못했습니다.");
    const records = v.records.map(vaultRecord);
    if (records.some((r: VaultRecord) => r.project_id !== scope.projectId))
      throw Error("기관이 다른 응답입니다.");
    return records as VaultRecord[];
  }
  async execute(scope: VaultScope, requestId: string, command: VaultCommand) {
    const r = vaultRecord(
      await this.rpc(scope, "portal_instructor_vault_command", {
        p_request_id: requestId,
        p_command: command,
      }),
    );
    if (
      r.project_id !== scope.projectId ||
      r.id !== command.id ||
      r.instructor_id !== command.instructorId
    )
      throw Error("저장 응답이 다릅니다. 같은 요청으로 확인하세요.");
    return r;
  }
  async uploadBytes(scope: VaultScope, record: VaultRecord, file: File) {
    await this.actor(scope);
    const data = record.data as VaultFile;
    if (
      data.state !== "pending" ||
      record.project_id !== scope.projectId ||
      data.path !==
        scope.projectId + "/" + record.instructor_id + "/" + record.id
    )
      throw Error("파일 경로를 확인하지 못했습니다.");
    const result = await this.client.storage
      .from("hwasun-instructor-vault")
      .upload(data.path, file, { contentType: data.mime, upsert: false });
    if (result.error && result.error.message !== "The resource already exists")
      throw Error(
        "파일 업로드 결과 확인이 필요합니다. 같은 파일로 재시도하세요.",
      );
    await this.actor(scope);
  }
  async download(scope: VaultScope, record: VaultRecord) {
    await this.actor(scope);
    const d = record.data as VaultFile;
    if (d.state !== "committed") throw Error("확정된 원본이 아닙니다.");
    const { data, error } = await this.client.storage
      .from("hwasun-instructor-vault")
      .download(d.path);
    await this.actor(scope);
    if (error || !data) throw Error("보호 파일을 열 수 없습니다.");
    const bytes = new Uint8Array(await data.arrayBuffer());
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const hash = [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    if (hash !== d.sha256) throw Error("파일 원본 검증에 실패했습니다.");
    return bytes;
  }
}
