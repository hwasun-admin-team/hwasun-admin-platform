import type { JournalScope } from "./journal-repository";

export type FlexItem = {
  id: string; mine: boolean; author: string;
  kind: "특강" | "교육보조" | "자원봉사";
  title: string; date: string; startTime: string; endTime: string;
  topic: string; content: string; status: "draft" | "submitted" | "returned" | "reviewed";
  reason: string; revision: number; updatedAt: string;
};
export type FlexCommand = {
  id: string; expectedRevision: number; type: "save" | "save_submit" | "review" | "return";
  title?: string; date?: string; startTime?: string; endTime?: string;
  topic?: string; content?: string; kind?: FlexItem["kind"]; reason?: string;
};
export type FlexSnapshot = {
  actorId: string; projectId: string; canWrite: boolean; canReview: boolean;
  role: string; items: FlexItem[];
};

export class FlexAccessError extends Error {}

export async function journalFlexRead(scope: JournalScope, command?: FlexCommand): Promise<FlexSnapshot> {
  const denied = "특강·활동 일지 권한이 변경되었습니다. 새로 불러와 주세요.";
  if (scope.overviewOnly) throw new FlexAccessError(denied);
  const { data, error } = await scope.client.rpc("portal_journal_flex", {
    p_project_id: scope.projectId, p_expected_actor_id: scope.userId, p_command: command ?? null,
  });
  if (error) {
    if (error.code === "42501") throw new FlexAccessError(denied);
    if (error.code === "23505") throw new Error("같은 수업명·날짜·시작 시각의 기록이 있습니다. 기존 일지를 열어 주세요.");
    if (error.code === "40001") throw new Error("다른 창에서 변경되었습니다. 내용을 복사한 뒤 새로 불러오세요.");
    if (/^22/.test(error.code)) throw new Error("수업일·시각과 필수 내용을 확인하세요. 수업일이 되면 제출할 수 있습니다.");
    throw new Error("저장 상태를 확인할 수 없습니다. 연결을 확인한 뒤 목록을 다시 확인하세요.");
  }
  const snapshot: FlexSnapshot = data;
  if (!snapshot || snapshot.actorId !== scope.userId || snapshot.projectId !== scope.projectId ||
      typeof snapshot.canWrite !== "boolean" || typeof snapshot.canReview !== "boolean" || !Array.isArray(snapshot.items) ||
      (scope.flexOnly || scope.instructorId !== undefined) && snapshot.canReview ||
      snapshot.items.some(item => typeof item.mine !== "boolean" || !item.mine && (!snapshot.canReview || !["submitted","reviewed"].includes(item.status)))) {
    throw new FlexAccessError(denied);
  }
  return snapshot;
}
