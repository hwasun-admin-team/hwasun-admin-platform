import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { sharedPortalTables, type SharedPortalTable, type PortalRepository } from "./repository";
import type { Command } from "./commands";
import type { OpsScope } from "./operations-types";
import type { State } from "./model";
import { resolveBusinessAccess, type BusinessAccess } from "./business-access";
import { fetchSignupAwareAccess } from "./account-access-repository";
import { isApprovedVolunteer } from "./account-labels";
import { parseAccessEntry } from "./account-access-model";
import type { AccessProject } from "./account-access-types";
import { readSignupProfileMetadata, type SignupProfile } from "./signup-profile";
export class AccessUnavailable extends Error {}
export class EmailConfirmationRequired extends AccessUnavailable {
  constructor() { super("이메일 확인이 필요합니다. 가장 최근 가입 메일에서 이메일을 확인한 뒤 다시 로그인해 주세요."); }
}
function needsEmailConfirmation(user: { email?: string; email_confirmed_at?: string; app_metadata?: { provider?: string } }) {
  return !!user.email && !user.email_confirmed_at && (Object.hasOwn(user, "email_confirmed_at") || user.app_metadata?.provider === "email");
}
export class AccessRetryable extends Error {}
export class AccessRecheckRequired extends Error {}
export class RevisionConflict extends AccessRecheckRequired {}
function checkAccessError(error: { code?: string } | null, status?: number) {
  if (
    error &&
    (["42501", "PGRST301", "PGRST302", "PGRST303"].includes(error.code ?? "") ||
      status === 401 ||
      status === 403)
  )
    throw new AccessRecheckRequired(
      "공용 저장 권한을 확인해야 합니다. 자료를 다시 확인해 주세요.",
    );
}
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
  businessAccess: BusinessAccess | null = null;
  accountAccess: AccessProject | null = null;
  approvedVolunteer = false;
  applicationState: "pending" | "unlinked" | "unverified" | null = null;
  role = "";
  userId = "";
  userEmail = "";
  /** Editable, self-declared contact information. Never used to resolve access. */
  signupProfile: SignupProfile | null = null;
  projectId = "";
  projects: { id: string; name: string; role: string }[] = [];
  private selectedProject = "";
  private generation = 0;
  constructor(readonly client: SupabaseClient) {}
  invalidate() {
    this.generation++;
    this.applicationState = null;
    this.businessAccess = null;
    this.accountAccess = null;
    this.approvedVolunteer = false;
    this.role = "";
    this.userId = "";
    this.userEmail = "";
    this.signupProfile = null;
    this.projectId = "";
    this.projects = [];
    this.selectedProject = "";
  }
  selectProject(id: string) {
    if (!this.projects.some((p) => p.id === id))
      throw new Error("허용되지 않은 프로젝트입니다.");
    this.generation++;
    this.applicationState = null;
    this.businessAccess = null;
    this.accountAccess = null;
    this.approvedVolunteer = false;
    this.selectedProject = id;
    this.projectId = "";
    this.role = "";
  }
  /** Approved business accounts never inherit the collaboration member's broad data reads. */
  private async loadManagedProject(actorId: string, assertCurrent: () => void): Promise<State> {
    let result, withSignups: boolean;
    try {
      const read = await fetchSignupAwareAccess(this.client, "portal_account_entry", { p_expected_actor_id: actorId }, assertCurrent);
      result = read.response; withSignups = read.withSignups;
    }
    catch { assertCurrent(); throw new AccessRetryable("업무 계정 연결 상태를 확인하지 못했습니다. 다시 불러와 주세요."); }
    assertCurrent();
    if (result.error) {
      if (["42501", "PGRST301", "PGRST302", "PGRST303"].includes(String(result.error.code))) throw new AccessUnavailable("이메일 확인과 업무 계정 연결 승인을 확인해 주세요.");
      throw new AccessRetryable("업무 계정 연결 상태를 확인하지 못했습니다. 다시 불러와 주세요.");
    }
    let entry;
    try { entry = parseAccessEntry(result.data, actorId, withSignups); }
    catch { throw new AccessRetryable("업무 계정 응답을 확인하지 못했습니다. 다시 불러와 주세요."); }
    let fresh;
    this.signupProfile = null;
    try { fresh = await this.client.auth.getUser(); }
    catch { assertCurrent(); throw new AccessRetryable("업무 계정의 로그인 연결을 다시 확인하지 못했습니다. 다시 불러와 주세요."); }
    assertCurrent();
    if (fresh.error && fresh.error.status !== 401 && fresh.error.status !== 403 && fresh.error.name !== "AuthSessionMissingError") throw new AccessRetryable("업무 계정의 로그인 연결을 다시 확인하지 못했습니다. 다시 불러와 주세요.");
    if (fresh.error || fresh.data.user?.id !== actorId) {
      this.invalidate();
      throw new AccessUnavailable("로그인 계정이 바뀌었습니다. 다시 로그인해 주세요.");
    }
    if (needsEmailConfirmation(fresh.data.user)) {
      this.invalidate(); this.applicationState = "unverified";
      throw new EmailConfirmationRequired();
    }
    this.signupProfile = readSignupProfileMetadata(fresh.data.user.user_metadata);
    const approved = entry.projects.filter(project => project.mode === "staff" || project.mode === "instructor");
    this.projects = approved.map(project => ({ id: project.id, name: project.label, role: project.mode }));
    if (!approved.length) {
      this.selectedProject = "";
      this.applicationState = entry.requests.some(request => request.status === "pending") ? "pending" : "unlinked";
      throw new AccessUnavailable(this.applicationState === "pending"
        ? "참여 승인 대기 · 기관에 신청이 접수됐습니다. 내 계정에서 승인 상태를 확인해 주세요."
        : "기관 연결 확인 · 현재 참여 승인 대기 중인 신청이 없습니다. 내 계정에서 연결 상태를 확인하고 필요하면 기관을 선택해 신청하세요.");
    }
    if (this.selectedProject && !approved.some(project => project.id === this.selectedProject)) {
      this.selectedProject = "";
      throw new AccessUnavailable("선택한 업무 계정의 접근 권한이 변경됐습니다. 다시 확인해 주세요.");
    }
    if (!this.selectedProject && approved.length === 1) this.selectedProject = approved[0].id;
    if (!this.selectedProject) throw new Error("사용할 프로젝트를 선택해 주세요.");
    const project = approved.find(project => project.id === this.selectedProject)!;
    this.projectId = project.id; this.role = project.mode; this.accountAccess = structuredClone(project);
    this.approvedVolunteer = isApprovedVolunteer(project, entry.requests);
    this.businessAccess = project.mode === "instructor" ? { role: "instructor" } : { role: "staff", staffFocus: project.permissions.programs.read || project.permissions.learners.read ? "education" : "finance" };
    return { schemaVersion: 1, tasks: [], feedback: [], decisions: [] };
  }
  async load(projectTables?: (scope: OpsScope) => Promise<readonly SharedPortalTable[]>): Promise<State> {
    const generation = ++this.generation;
    this.businessAccess = null;
    this.accountAccess = null;
    this.approvedVolunteer = false;
    this.signupProfile = null;
    const assertCurrent = () => {
      if (generation !== this.generation)
        throw new Error(
          "인증 또는 프로젝트가 변경되어 이전 요청을 폐기했습니다.",
        );
    };
    const read = async <T>(
      operation: () => PromiseLike<T>,
      message: string,
    ): Promise<T> => {
      try {
        return await operation();
      } catch (error) {
        assertCurrent();
        if (
          error instanceof AccessUnavailable ||
          error instanceof AccessRetryable
        )
          throw error;
        throw new AccessRetryable(message);
      }
    };
    this.applicationState = null;
    const priorUser = this.userId;
    this.projects = [];
    this.userEmail = "";
    this.role = "";
    this.projectId = "";
    const {
      data: { user },
      error,
    } = await read(
      () => this.client.auth.getUser(),
      "로그인 연결을 확인하지 못했습니다. 연결 상태를 확인하고 다시 시도해 주세요.",
    );
    assertCurrent();
    if (error || !user) {
      if (
        !error ||
        error.status === 401 ||
        error.status === 403 ||
        error.name === "AuthSessionMissingError"
      ) {
        this.invalidate();
        throw new AccessUnavailable(
          "세션을 확인할 수 없습니다. 다시 로그인해 주세요.",
        );
      }
      throw new AccessRetryable(
        "로그인 연결을 확인하지 못했습니다. 연결 상태를 확인하고 다시 시도해 주세요.",
      );
    }
    if (needsEmailConfirmation(user)) {
      this.invalidate(); this.applicationState = "unverified";
      throw new EmailConfirmationRequired();
    }
    if (priorUser !== user.id) {
      this.selectedProject = "";
      this.projects = [];
    }
    this.userId = user.id;
    // Only the authenticated user returned by getUser, never membership/profile data.
    this.userEmail = user.email ?? "";
    this.signupProfile = readSignupProfileMetadata(user.user_metadata);
    const membershipFailure = () => {
      this.projects = [];
      return new AccessRetryable(
        "회원 정보 연결에 실패했습니다. 연결 상태를 확인하고 다시 불러와 주세요.",
      );
    };
    let membership;
    try {
      membership = await this.client
        .from("portal_memberships")
        .select("project_id,role")
        .eq("user_id", user.id);
    } catch {
      assertCurrent();
      throw membershipFailure();
    }
    assertCurrent();
    if (
      membership.error &&
      (membership.status === 401 || membership.status === 403)
    ) {
      this.projects = [];
      this.selectedProject = "";
      throw new AccessUnavailable(
        "회원 접근 권한을 확인할 수 없습니다. 다시 로그인하거나 담당자에게 확인해 주세요.",
      );
    }
    if (membership.error || !Array.isArray(membership.data))
      throw membershipFailure();
    if (membership.data.length === 0) {
      const managed = await this.loadManagedProject(user.id, assertCurrent);
      if (projectTables) await projectTables({ userId: user.id, projectId: this.projectId });
      assertCurrent();
      return managed;
    }
    if (
      this.selectedProject &&
      !membership.data.some((m) => m.project_id === this.selectedProject)
    ) {
      this.projects = [];
      this.selectedProject = "";
      throw new AccessUnavailable(
        "현재 프로젝트의 참여 권한이 없습니다. 다른 프로젝트를 선택하려면 다시 불러오세요.",
      );
    }
    const projects = await read(
      () =>
        this.client
          .from("portal_projects")
          .select("id,name")
          .in(
            "id",
            membership.data.map((m) => m.project_id),
          ),
      "회원 프로젝트를 불러오지 못했습니다. 다시 시도해 주세요.",
    );
    assertCurrent();
    if (projects.error && (projects.status === 401 || projects.status === 403))
      throw new AccessUnavailable(
        "프로젝트 접근 권한을 확인할 수 없습니다. 담당자에게 확인한 뒤 다시 불러오세요.",
      );
    if (projects.error)
      throw new AccessRetryable(
        "회원 프로젝트를 불러오지 못했습니다. 다시 시도해 주세요.",
      );
    this.projects = (projects.data ?? []).map((p) => ({
      ...p,
      role: membership.data.find((m) => m.project_id === p.id)!.role,
    }));
    if (
      this.selectedProject &&
      !this.projects.some((p) => p.id === this.selectedProject)
    ) {
      this.selectedProject = "";
      throw new AccessUnavailable(
        "현재 프로젝트에 접근할 수 없습니다. 담당자에게 확인해 주세요.",
      );
    }
    if (!this.selectedProject)
      this.selectedProject =
        this.projects.length === 1 ? this.projects[0].id : "";
    if (!this.selectedProject)
      throw new (this.projects.length ? Error : AccessUnavailable)(
        this.projects.length
          ? "사용할 프로젝트를 선택해 주세요."
          : "회원 권한이 있는 프로젝트가 없습니다.",
      );
    const projectId = this.selectedProject;
    const role = this.projects.find((p) => p.id === projectId)!.role;
    const tables = projectTables ? await projectTables({ userId: user.id, projectId }) : sharedPortalTables;
    assertCurrent();
    const results = await read(
      () =>
        Promise.all(
          sharedPortalTables.map((n) => tables.includes(n) ?
            this.client
              .from(`portal_${n}`)
              .select("*")
              .eq("project_id", projectId) : Promise.resolve({ data: [], error: null, status: 200 }),
          ),
        ),
      "공용 자료 조회 실패: 연결 상태를 확인하고 다시 불러오세요.",
    );
    assertCurrent();
    if (results.some((r) => r.error && (r.status === 401 || r.status === 403)))
      throw new AccessUnavailable(
        "프로젝트 자료 접근 권한을 확인할 수 없습니다. 담당자에게 확인한 뒤 다시 불러오세요.",
      );
    if (results.some((r) => r.error))
      throw new AccessRetryable(
        "공용 자료 조회 실패: 연결과 권한을 확인한 후 다시 불러오세요.",
      );
    this.projectId = projectId;
    this.role = role;
    this.businessAccess = resolveBusinessAccess(user, projectId);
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
    checkAccessError(result.error, result.status);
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
    checkAccessError(result.error, result.status);
    if (result.error)
      throw new Error(
        "공용 저장 실패: 이 작업의 권한 또는 연결을 확인해 주세요.",
      );
    if (result.data.length !== 1)
      throw new RevisionConflict(
        "다른 사람이 수정했거나 수정 권한이 없습니다. 입력을 보관하고 새로 불러와 주세요.",
      );
  }
}
