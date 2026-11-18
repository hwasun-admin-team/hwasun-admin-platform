import { vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AccessAdmin, AccessCommand, AccessEntry, AccessPermissions, AccessReceipt, LifecycleCommand, LifecycleReceipt, LifecycleSnapshot, TeacherPrograms } from "../src/account-access-types";
import { emptyAccessPermissions } from "../src/account-access-model";
import { SupabaseAccountAccessRepository, SupabasePeopleLifecycleRepository } from "../src/account-access-repository";

export const actor = "91000000-0000-4000-8000-000000000001", otherActor = "91000000-0000-4000-8000-000000000002", target = "91000000-0000-4000-8000-000000000003";
export const project = "92000000-0000-4000-8000-000000000001", otherProject = "92000000-0000-4000-8000-000000000002";
export const person = "93000000-0000-4000-8000-000000000001", program = "93000000-0000-4000-8000-000000000002", learner = "93000000-0000-4000-8000-000000000003";
export const request = "94000000-0000-4000-8000-000000000001", linkRequest = "94000000-0000-4000-8000-000000000002", stamp = "2026-11-12T00:00:00Z";
export const scope = { userId: actor, projectId: project };
export function permissions(mode: "operator" | "staff" | "instructor" = "staff"): AccessPermissions {
  const value = emptyAccessPermissions();
  for (const category of Object.keys(value) as (keyof AccessPermissions)[]) { value[category].read = mode !== "instructor" || ["programs", "enrollments", "documents"].includes(category); value[category].write = mode === "operator"; value[category].delete = mode === "operator" && ["learners", "instructors"].includes(category); }
  return value;
}
export function entry(user = actor, selected = project, mode: "operator" | "staff" | "instructor" = "operator"): AccessEntry {
  return { contractVersion: "account-access-1", actorId: user, institutions: [{ projectId: selected, code: "synthetic-institution", label: "합성 기관" }], projects: [{ id: selected, code: "synthetic-institution", label: "합성 기관", mode, canManage: mode === "operator", accountRevision: mode === "operator" ? 0 : 1, instructorId: mode === "instructor" ? person : null, permissions: permissions(mode) }], requests: [] };
}
export function admin(selected = project): AccessAdmin {
  return { contractVersion: "account-access-1", projectId: selected, institution: { code: "synthetic-institution", label: "합성 기관", enabled: true, revision: 1 }, instructors: [{ id: person, name: "합성 시험 강사", phone: "000-0000-0000", revision: 1 }], requests: [{ id: linkRequest, projectId: selected, name: "합성 시험 강사", phone: "000-0000-0000", status: "pending", revision: 1, createdAt: stamp, userId: target, email: "synthetic@example.invalid", candidateIds: [person] }], accounts: [{ userId: target, email: "synthetic@example.invalid", name: "합성 업무 담당", kind: "staff", status: "active", instructorId: null, revision: 1, permissions: permissions() }] };
}
export function teacherPrograms(selected = project): TeacherPrograms {
  return { contractVersion: "teacher-programs-1", projectId: selected, instructorId: person, instructorName: "합성 시험 강사", programs: [{ id: program, revision: 1, data: { sourceId: "synthetic-program", title: "합성 수업", category: "합성 분야", academicYear: 2026, semester: 2, weekday: 1, startTime: "10:00", endTime: "10:40", room: "합성 강의실", active: true, scheduleMode: "weekly", sessionDates: [], capacity: null, instructorName: "합성 시험 강사", notes: "" }, learners: [{ id: learner, institutionNumber: "HSL-SYNTHETIC", name: "합성 교육생", status: "active", enrollmentStatus: "active" }] }] };
}
export const accessCommand = (): AccessCommand => ({ type: "configureInstitution", expectedRevision: 1, code: "synthetic-institution", label: "합성 기관", enabled: true });
export function accessReceipt(command: AccessCommand = accessCommand(), id = request, selected: string | null = project): AccessReceipt {
  const creates = command.type === "requestLink" || command.type === "requestSignup";
  const targetId = creates ? linkRequest : "requestId" in command ? command.requestId : command.type === "cancelRequest" ? command.id : "userId" in command ? command.userId : selected;
  return { contractVersion: "account-access-1", requestId: id, id: targetId, revision: creates ? 1 : command.expectedRevision + 1 };
}
export const lifecycleCommand = (): LifecycleCommand => ({ type: "delete", id: learner, kind: "learner", expectedRevision: 0, expectedPersonRevision: 1, expectedBaseRevision: 1, reason: "합성 삭제 사유" });
export const lifecycleSnapshot = (selected = project): LifecycleSnapshot => ({ contractVersion: "people-lifecycle-1", projectId: selected, records: [] });
export const lifecycleReceipt = (command = lifecycleCommand(), id = request): LifecycleReceipt => ({ contractVersion: "people-lifecycle-1", requestId: id, id: command.id, revision: command.expectedRevision + 1, endedEnrollments: command.type === "delete" ? 2 : 0, revokedAccounts: 0 });
export function deferred<T>() { let resolve!: (value: T) => void, reject!: (error: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
export function repositoryFixture() {
  type Change = (event: string, session: { user: { id: string } } | null) => void;
  const changes = new Set<Change>();
  const getUser = vi.fn(async () => ({ data: { user: { id: actor } }, error: null as { status?: number; name?: string } | null })), unsubscribe = vi.fn();
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: null | { code: string; message?: string } }> => {
    const selected = String(args.p_project_id || project), user = String(args.p_expected_actor_id);
    if (name === "portal_account_entry") return { data: entry(user), error: null };
    if (name === "portal_account_admin") {
      const value = admin(selected);
      if (args.p_include_signups === true) value.requests.forEach(row => { row.signupKind = "instructor"; row.source = "manual"; });
      return { data: value, error: null };
    }
    if (name === "portal_teacher_programs") return { data: teacherPrograms(selected), error: null };
    if (name === "portal_people_lifecycle_read") return { data: lifecycleSnapshot(selected), error: null };
    if (name === "portal_people_lifecycle_command") return { data: lifecycleReceipt(args.p_command as LifecycleCommand, String(args.p_request_id)), error: null };
    return { data: accessReceipt(args.p_command as AccessCommand, String(args.p_request_id), args.p_project_id as string | null), error: null };
  });
  const client = { auth: { getUser, onAuthStateChange: (fn: Change) => { changes.add(fn); return { data: { subscription: { unsubscribe: () => { changes.delete(fn); unsubscribe(); } } } }; } }, rpc } as unknown as SupabaseClient;
  return { getUser, rpc, unsubscribe, account: new SupabaseAccountAccessRepository(client), newLifecycle: () => new SupabasePeopleLifecycleRepository(client), change: (id: string, event = "SIGNED_IN") => { for (const change of changes) change(event, id ? { user: { id } } : null); } };
}
