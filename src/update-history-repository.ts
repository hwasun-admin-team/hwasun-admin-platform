import type { SupabaseClient } from "@supabase/supabase-js";
import { AccountAccessError, VerifiedAccessRPC } from "./account-access-repository";
import { entryKey, readEntries, type UpdateEntry } from "./update-history-model";

export type HistoryScope = { userId: string; projectId: string; writer: boolean };
type Submission = { id: string; entries: UpdateEntry[] };

export class UpdateHistoryRepository {
  private readonly rpc: VerifiedAccessRPC | null;
  constructor(client: SupabaseClient | null, private readonly preview: boolean) {
    this.rpc = client && new VerifiedAccessRPC(client);
  }

  invalidate() { this.rpc?.invalidate(); }

  async load(scope: HistoryScope, submission?: Submission) {
    if (this.preview) {
      const key = "hwasun.preview.update-history.v1";
      const previous = readEntries(JSON.parse(localStorage.getItem(key) ?? "[]"));
      if (!submission) return { entries: previous, canPublish: true };
      const existing = new Set(previous.map(entryKey));
      const entries = readEntries([...submission.entries.filter(row => !existing.has(entryKey(row))), ...previous]);
      localStorage.setItem(key, JSON.stringify(entries));
      return { entries, canPublish: true };
    }
    if (!this.rpc || submission && !scope.writer) throw new AccountAccessError("access", "개발 권한을 확인해 주세요.");
    const result = await this.rpc.call(scope.userId, scope.projectId,
      submission ? "portal_update_history_publish" : "portal_update_history_read", {
        p_project_id: scope.projectId,
        ...(submission && { p_request_id: submission.id, p_entries: submission.entries })
      }, !!submission) as Record<string, unknown> | null;
    if (result?.actorId !== scope.userId || result.projectId !== scope.projectId || typeof result.canPublish !== "boolean")
      throw new AccountAccessError("access", "계정과 프로젝트를 다시 확인해 주세요.");
    const entries = readEntries(result.entries);
    if (submission) {
      const confirmed = new Set(entries.map(entryKey));
      if (!submission.entries.every(item => confirmed.has(entryKey(item)))) throw new Error("미확인");
    }
    return { entries, canPublish: scope.writer && result.canPublish };
  }
}
