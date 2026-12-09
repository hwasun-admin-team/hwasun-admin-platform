import type { Page } from "@playwright/test";
import { replyRolePageRead, isStageHelpSummaryPath, replyEmptyStageHelpSummary } from "../role-page-fixture";
import type {
  EducationCloudCommand, EducationCloudJournal, EducationCloudReceipt,
  EducationCloudRole, EducationCloudSession, EducationCloudSnapshot,
} from "../../src/education-cloud-repository";

export const educationOrigin = "https://gbqmrsyjxdoyusfcjlna.supabase.co";
export const actors = {
  a: "10000000-0000-4000-8000-000000000001",
  b: "10000000-0000-4000-8000-000000000002",
  n: "10000000-0000-4000-8000-000000000003",
};
export const projects = {
  first: "20000000-0000-4000-8000-000000000001",
  second: "20000000-0000-4000-8000-000000000002",
  other: "20000000-0000-4000-8000-000000000003",
};
export const sessions = {
  first: "30000000-0000-4000-8000-000000000001",
  second: "30000000-0000-4000-8000-000000000002",
  other: "30000000-0000-4000-8000-000000000003",
};
const version = "education-cloud-dev-1" as const;
const at = "2026-11-05T12:00:00.000Z";
function user(name: keyof typeof actors) {
  return { id: actors[name], aud: "authenticated", role: "authenticated", email: `${name}@example.invalid`, app_metadata: {}, user_metadata: {}, created_at: at };
}
function session(name: keyof typeof actors) {
  return {
    access_token: `${btoa("{}")}.${btoa(JSON.stringify({ sub: actors[name], exp: Math.floor(Date.now() / 1000) + 3600 }))}.fixture`,
    refresh_token: `education-fixture-${name}`, token_type: "bearer", expires_in: 3600, user: user(name),
  };
}
type Attempt = { projectId: string; actorId: string; requestId: string; command: EducationCloudCommand };
type ProjectState = Pick<EducationCloudSnapshot, "sessions" | "journals">;
const clone = <T>(value: T): T => structuredClone(value);

/** Synthetic HTTP service. This never calls a live DB or accepts its fixture tokens. */
export async function mockSharedEducation(page: Page, primaryRole: EducationCloudRole = "coordinator") {
  let active: keyof typeof actors = "a", denyMembership = false, failLogout = false;
  let loseNextCommand = false, failNextRead = false, nextSession = 10, holdRead = false, releaseRead: (() => void) | undefined;
  let holdAuth = false, releaseAuth: (() => void) | undefined;
  const unexpected: string[] = [], reads: { projectId: string; actorId: string }[] = [], attempts: Attempt[] = [];
  const operationsReads: { projectId: string; actorId: string }[] = [];
  const deniedEducationReads: { projectId: string; actorId: string }[] = [];
  const receipts = new Map<string, { payload: string; receipt: EducationCloudReceipt }>();
  const personalPages = new Map<string, string[]>();
  const roles = new Map<string, EducationCloudRole>([[projects.first, primaryRole], [projects.second, "developer"], [projects.other, "coordinator"]]);
  const data = new Map<string, ProjectState>();
  for (const [index, project] of Object.values(projects).entries()) {
    const sessionId = Object.values(sessions)[index], actor = index === 2 ? actors.b : actors.a;
    const lesson: EducationCloudSession = {
      id: sessionId, revision: 1, program: ["첫 프로젝트 가상 수업", "둘째 프로젝트 가상 수업", "다른 계정 가상 수업"][index],
      academicYear: "2026", date: "2026-11-05", periodLabel: "오전 1교시", instructorAlias: "가상 강사 A", status: "planned", createdBy: actor, createdAt: at,
    };
    const journal: EducationCloudJournal = {
      sessionId, revision: 1, status: "draft", submittedVersion: null, finalizedVersion: null,
      versions: [{ version: 1, templateVersion: "education-dev-1", activity: `${lesson.program} 서버 초안`, nextPlan: "가상 준비", actualMinutes: 40, createdBy: actor, createdAt: at }],
      events: [{ sequence: 1, action: "save", version: 1, reason: "", actorId: actor, createdAt: at }],
    };
    data.set(project, { sessions: [lesson], journals: [journal] });
  }
  const accessible = (): string[] => active === "n" || denyMembership ? [] : active === "b" ? [projects.other] : [projects.first, projects.second];
  const snapshot = (projectId: string): EducationCloudSnapshot => ({ contractVersion: version, projectId, role: roles.get(projectId)!, ...clone(data.get(projectId)!) });
  const error = (code: string) => ({ code, message: "synthetic education service result" });
  const appendSave = (projectId: string, sessionId: string, activity: string) => {
    const state = data.get(projectId)!, journal = state.journals.find(journal => journal.sessionId === sessionId)!;
    const number = journal.versions.length + 1;
    journal.versions.push({ version: number, templateVersion: "education-dev-1", activity, nextPlan: "서버에서 변경한 가상 준비", actualMinutes: 45, createdBy: actors.a, createdAt: at });
    journal.revision++; journal.status = "draft";
    journal.events.push({ sequence: journal.events.length + 1, action: "save", version: number, reason: "", actorId: actors.a, createdAt: at });
  };
  await page.route(`${educationOrigin}/**`, async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    const ok = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    const denied = () => ok(error("42501"), 403);
    if (path === "/auth/v1/token") {
      const body = request.postDataJSON();
      active = body.email?.startsWith("b@") ? "b" : body.email?.startsWith("n@") ? "n" : "a";
      return ok(session(active));
    }
    if (path === "/auth/v1/user") {
      const captured = user(active);
      if (holdAuth) { holdAuth = false; await new Promise<void>(resolve => { releaseAuth = resolve; }); }
      return ok(captured);
    }
    if (path === "/auth/v1/logout") return failLogout ? ok({ message: "synthetic logout failure" }, 500) : route.fulfill({ status: 204 });
    if (path === "/rest/v1/portal_memberships") return ok(accessible().map(project_id => ({ project_id, role: roles.get(project_id) })));
    if (path === "/rest/v1/portal_projects") {
      const requested = (url.searchParams.get("id") ?? "").slice(4, -1).split(",");
      return ok(accessible().filter(id => requested.includes(id)).map(id => ({ id, name: id === projects.first ? "교육 DEV 첫 프로젝트" : id === projects.second ? "교육 DEV 둘째 프로젝트" : "다른 계정 DEV 프로젝트" })));
    }
    if (path === "/rest/v1/portal_phases") return ok([{ name: "개발", sort_order: 1 }]);
    if (["portal_tasks", "portal_feedback", "portal_decisions", "portal_reviews", "portal_replies"].some(table => path === `/rest/v1/${table}`)) return ok([]);
    if (path === "/rest/v1/rpc/portal_role_page_read_v5" || isStageHelpSummaryPath(path)) {
      const body = request.postDataJSON(), projectId = body.p_project_id;
      if (body.p_expected_actor_id !== actors[active] || !accessible().includes(projectId)) return denied();
      if (isStageHelpSummaryPath(path)) return replyEmptyStageHelpSummary(route, actors[active], projectId);
      const canManage = roles.get(projectId) === "coordinator";
      return replyRolePageRead(route, { actorId: actors[active], projectId, role: canManage ? "operator" : "staff", canManage, legacyWorkspace: true, personalPages: personalPages.get(actors[active] + ":" + projectId),
        allowedPages: canManage ? undefined : ["dashboard-staff", "education-journal", "education-programs", "education-calendar", "operations-inventory", "people-leave", "travel", "tasks", "roadmap", "feedback"] });
    }
    if (path === "/rest/v1/rpc/portal_operations_read") {
      const body = request.postDataJSON(), projectId = body.p_project_id, actorId = body.p_expected_actor_id;
      operationsReads.push({ projectId, actorId });
      if (actorId !== actors[active] || !accessible().includes(projectId) || !["coordinator", "developer"].includes(roles.get(projectId) || "")) return denied();
      return ok({ contractVersion: "operations-ledger-1", projectId, role: "operator", programs: [], learners: [], enrollments: [], items: [], purchases: [], movements: [] });
    }
    if (path === "/rest/v1/rpc/portal_education_read") {
      const body = request.postDataJSON(), projectId = body.p_project_id, actorId = body.p_expected_actor_id;
      reads.push({ projectId, actorId });
      if (actorId !== actors[active] || !accessible().includes(projectId)) {
        deniedEducationReads.push({ projectId, actorId });
        return denied();
      }
      if (failNextRead) { failNextRead = false; return route.abort("failed"); }
      const captured = snapshot(projectId);
      if (holdRead) { holdRead = false; await new Promise<void>(resolve => { releaseRead = resolve; }); }
      return ok(captured);
    }
    if (path === "/rest/v1/rpc/portal_education_command") {
      const body = request.postDataJSON(), projectId: string = body.p_project_id, requestId: string = body.p_request_id;
      const actorId = actors[active], command = clone(body.p_command) as EducationCloudCommand;
      attempts.push({ projectId, actorId, requestId, command });
      if (body.p_expected_actor_id !== actorId || !accessible().includes(projectId)) return denied();
      const role = roles.get(projectId)!, authorCommand = ["createSession", "setSessionStatus", "saveJournal", "submitJournal"].includes(command.type);
      if (!(role === "coordinator" || (authorCommand && role === "developer") || (!authorCommand && role === "reviewer"))) return denied();
      const key = `${actorId}|${projectId}|${requestId}`, payload = JSON.stringify(command), previous = receipts.get(key);
      if (previous) return previous.payload === payload ? ok(previous.receipt) : ok(error("40001"), 409);
      const state = data.get(projectId)!;
      let lesson: EducationCloudSession | undefined, journal: EducationCloudJournal | undefined;
      if (command.type === "createSession") {
        lesson = { ...clone(command.input), id: `30000000-0000-4000-8000-${String(nextSession++).padStart(12, "0")}`, revision: 1, createdBy: actorId, createdAt: at };
        state.sessions.push(lesson);
      } else {
        lesson = state.sessions.find(lesson => lesson.id === command.sessionId);
        if (!lesson || lesson.revision !== command.expectedSessionRevision) return ok(error("40001"), 409);
        journal = state.journals.find(journal => journal.sessionId === lesson!.id);
        if (command.type === "setSessionStatus") {
          if (lesson.status === command.status || (command.status === "cancelled" && journal && ["submitted", "finalized"].includes(journal.status))) return ok(error("40001"), 409);
          lesson.status = command.status; lesson.revision++;
        } else if (command.type === "saveJournal") {
          if ((journal?.revision ?? null) !== command.expectedJournalRevision || lesson.status !== "planned" || (journal && !["draft", "returned"].includes(journal.status))) return ok(error("40001"), 409);
          if (!journal) { journal = { sessionId: lesson.id, revision: 0, status: "draft", versions: [], events: [], submittedVersion: null, finalizedVersion: null }; state.journals.push(journal); }
          const contentVersion = journal.versions.length + 1;
          journal.versions.push({ ...clone(command.content), version: contentVersion, templateVersion: "education-dev-1", createdBy: actorId, createdAt: at });
          journal.revision++; journal.status = "draft";
          journal.events.push({ sequence: journal.events.length + 1, action: "save", version: contentVersion, reason: "", actorId, createdAt: at });
        } else {
          if (!journal || journal.revision !== command.expectedJournalRevision || lesson.status !== "planned") return ok(error("40001"), 409);
          const action = command.type === "submitJournal" ? "submit" : command.type === "returnJournal" ? "return" : "finalize";
          const expectedContent = action === "submit" ? journal.versions.at(-1)!.version : journal.submittedVersion;
          if (expectedContent !== command.expectedContentVersion || (action === "submit" ? journal.status !== "draft" : journal.status !== "submitted")) return ok(error("40001"), 409);
          if (action === "submit" && (!journal.versions.at(-1)!.activity.trim() || journal.versions.at(-1)!.actualMinutes <= 0)) return ok(error("22023"), 400);
          journal.revision++; journal.status = action === "submit" ? "submitted" : action === "return" ? "returned" : "finalized";
          if (action === "submit") journal.submittedVersion = expectedContent;
          if (action === "finalize") journal.finalizedVersion = expectedContent;
          journal.events.push({ sequence: journal.events.length + 1, action, version: command.expectedContentVersion, reason: command.type === "submitJournal" ? "" : command.reason, actorId, createdAt: at });
        }
      }
      const receipt: EducationCloudReceipt = { contractVersion: version, requestId, projectId, actorId, operation: command.type, sessionId: lesson!.id, sessionRevision: lesson!.revision, journalRevision: journal?.revision ?? null, contentVersion: journal?.versions.at(-1)?.version ?? null, createdAt: at };
      receipts.set(key, { payload, receipt: clone(receipt) });
      if (loseNextCommand) { loseNextCommand = false; return route.abort("failed"); }
      return ok(receipt);
    }
    unexpected.push(path);
    return route.abort("failed");
  });
  return {
    reads, operationsReads, attempts, unexpected, deniedEducationReads, data,
    loseNextCommandResponse: () => { loseNextCommand = true; },
    failNextRead: () => { failNextRead = true; },
    holdNextRead: () => { holdRead = true; },
    releaseRead: () => { releaseRead?.(); releaseRead = undefined; },
    hasHeldRead: () => Boolean(releaseRead),
    holdNextAuthUser: () => { holdAuth = true; },
    releaseAuthUser: () => { releaseAuth?.(); releaseAuth = undefined; },
    hasHeldAuthUser: () => Boolean(releaseAuth),
    failLogout: (value = true) => { failLogout = value; },
    revokeMembership: (value = true) => { denyMembership = value; },
    setPersonalPages: (actorId: string, projectId: string, pages: string[]) => { personalPages.set(actorId + ":" + projectId, [...pages]); },
    setRole: (role: EducationCloudRole) => { roles.set(projects.first, role); },
    concurrentSave: (activity: string) => appendSave(projects.first, sessions.first, activity),
    setSubmitted: () => {
      const journal = data.get(projects.first)!.journals[0];
      journal.revision++; journal.status = "submitted"; journal.submittedVersion = journal.versions.at(-1)!.version;
      journal.events.push({ sequence: journal.events.length + 1, action: "submit", version: journal.submittedVersion, reason: "", actorId: actors.a, createdAt: at });
    },
  };
}
