import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { PortalRepository } from "./repository";
import type { Command } from "./commands";
import type { State } from "./model";
export const approvedProjectRef = "gbqmrsyjxdoyusfcjlna";
export function configuredClient(url: string, key: string): SupabaseClient {
  if (
    url !== `https://${approvedProjectRef}.supabase.co` ||
    !key.startsWith("sb_publishable_")
  )
    throw new Error(
      "승인된 개발 프로젝트 URL과 publishable 키만 사용할 수 있습니다.",
    );
  return createClient(url, key, {
    auth: {
      flowType: "pkce",
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
}
export class SupabaseRepository implements PortalRepository {
  role = "";
  userId = "";
  projectId = "";
  constructor(readonly client: SupabaseClient) {}
  async load(): Promise<State> {
    this.role = "";
    this.userId = "";
    this.projectId = "";
    const {
      data: { user },
      error,
    } = await this.client.auth.getUser();
    if (error || !user)
      throw new Error(
        "기존 승인 계정으로 로그인한 세션이 필요합니다. 계정 생성·초대는 아직 진행하지 않았습니다.",
      );
    this.userId = user.id;
    const membership = await this.client
      .from("portal_memberships")
      .select("project_id,role")
      .eq("user_id", user.id)
      .single();
    if (membership.error || !membership.data)
      throw new Error("이 공동제작 프로젝트의 회원 권한이 없습니다.");
    this.projectId = membership.data.project_id;
    this.role = membership.data.role;
    const names = [
      "tasks",
      "feedback",
      "decisions",
      "phases",
      "reviews",
      "replies",
    ];
    const results = await Promise.all(
      names.map((n) =>
        this.client
          .from(`portal_${n}`)
          .select("*")
          .eq("project_id", this.projectId),
      ),
    );
    if (results.some((r) => r.error))
      throw new Error(
        "공용 자료 조회 실패: 연결과 권한을 확인한 후 다시 불러오세요.",
      );
    const [tasks, feedback, decisions, phases, reviews, replies] = results.map(
      (r) => r.data!,
    );
    return {
      schemaVersion: 1,
      tasks,
      decisions,
      phases: phases
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((p) => p.name),
      feedback: feedback
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map((f) => {
          const latest = reviews
            .filter((r) => r.feedback_id === f.id)
            .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
          return {
            ...f,
            author: f.author_id,
            createdAt: f.created_at,
            result: latest?.result,
            verifiedVersion: latest?.version,
          };
        }),
      replies: replies.map((r) => ({
        id: r.id,
        feedbackId: r.feedback_id,
        author: r.author_id,
        body: r.body,
      })),
      reviews: reviews.map((r) => ({
        id: r.id,
        feedbackId: r.feedback_id,
        reviewer: r.reviewer_id,
        version: r.version,
        result: r.result,
        createdAt: r.created_at,
      })),
    };
  }
  private async insert(table: string, row: Record<string, unknown>) {
    const result = await this.client
      .from(table)
      .insert(row)
      .select("id")
      .single();
    if (!result.error) return;
    if (result.error.code === "23505") {
      const existing = await this.client
        .from(table)
        .select("*")
        .eq("id", row.id)
        .single();
      if (
        !existing.error &&
        Object.entries(row).every(([k, v]) => existing.data[k] === v)
      )
        return;
      throw new Error("이미 등록한 의견입니다. 새로 불러와 확인해 주세요.");
    }
    throw new Error(
      "공용 저장 실패: 권한 또는 연결을 확인하세요. 입력을 보관하고 다시 불러오세요.",
    );
  }
  async execute(command: Command): Promise<void> {
    if (!this.projectId || !this.userId)
      throw new Error("로그인 및 회원 확인 후 저장할 수 있습니다.");
    const project_id = this.projectId;
    if (command.type === "feedback") {
      const f = command.item;
      return this.insert("portal_feedback", {
        id: f.id,
        project_id,
        page: f.page,
        version: f.version,
        target: f.target,
        description: f.description.trim(),
        kind: f.kind,
      });
    }
    if (command.type === "review")
      return this.insert("portal_reviews", {
        id: command.id,
        project_id,
        feedback_id: command.feedback.id,
        page: command.feedback.page,
        target: command.feedback.target,
        version: command.version,
        result: command.result,
      });
    if (command.type === "reply")
      return this.insert("portal_replies", {
        id: command.id,
        project_id,
        feedback_id: command.feedbackId,
        body: command.body.trim(),
      });
    const table =
      command.type === "task"
        ? "portal_tasks"
        : command.type === "status"
          ? "portal_feedback"
          : "portal_decisions";
    const patch =
      command.type === "task"
        ? command.patch
        : command.type === "status"
          ? { status: command.status }
          : { resolved: command.resolved };
    const result = await this.client
      .from(table)
      .update(patch)
      .eq("project_id", project_id)
      .eq("id", command.id)
      .eq("revision", command.revision)
      .select("id");
    if (result.error)
      throw new Error(
        "공용 저장 실패: 이 작업의 권한 또는 연결을 확인해 주세요.",
      );
    if (result.data.length !== 1)
      throw new Error(
        "다른 사람이 수정했거나 수정 권한이 없습니다. 입력을 보관하고 새로 불러와 주세요.",
      );
  }
}
