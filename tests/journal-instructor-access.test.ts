import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { AccountEntryWorkspace, TeacherProgramsWorkspace } from "../src/account-access-workspace";
import type { AccessPort, AccessState } from "../src/account-access-types";
import type { JournalSnapshot } from "../src/journal-model";
import { JournalRepository } from "../src/journal-repository";
import { actor, entry, otherActor, otherProject, person, program, project, request, teacherPrograms } from "./account-access-client-fixture";

function instructorPortal() {
  const state: AccessState = {
    actorId: actor, entry: entry(actor, project, "instructor"), programs: teacherPrograms(), admin: null,
    phase: "ready", busy: false, mutationOutcome: "none", message: "",
  };
  const port: AccessPort = {
    state: () => state, subscribe: () => () => {}, refresh: vi.fn(), loadAdmin: vi.fn(), loadPrograms: vi.fn(), execute: vi.fn(),
  };
  return { state, port };
}

it("offers continuation only for a linked, authorized instructor's active programs", () => {
  const { state, port } = instructorPortal();
  const workspace = new TeacherProgramsWorkspace(port, () => true);
  const button = 'data-go="교육일지 작업실"';
  expect(workspace.view(project)).toContain(button);
  expect(new TeacherProgramsWorkspace(port, () => false).view(project)).not.toContain(button);
  expect(workspace.view(otherProject)).not.toContain(button);
  state.programs!.programs[0].data.active = false;
  expect(workspace.view(project)).not.toContain(button);
  state.programs = teacherPrograms();
  state.programs.instructorId = otherActor;
  expect(workspace.view(project)).not.toContain("합성 수업");
  expect(workspace.view(project)).toContain("권한 연결 신청");
  state.programs = teacherPrograms();
  state.entry!.projects[0].permissions.documents.read = false;
  expect(workspace.view(project)).not.toContain(button);
  expect(workspace.view(project)).toContain("교육자료 조회 권한을 요청");
});

it("distinguishes roster connection, class assignment and additional page access", () => {
  const { state, port } = instructorPortal();
  const account = new AccountEntryWorkspace(port);
  expect(account.view()).toContain("교육원에 배정을 확인");
  expect(account.view()).toContain("추가 권한 요청");
  state.entry!.projects = [];
  expect(account.view()).toContain("권한 연결 신청");
  expect(account.view()).toContain("강사 명부의 이름과 전화번호");
});

it("checks instructor identity and role on journal reads and write receipts", async () => {
  const snapshot: JournalSnapshot = {
    actorId: actor, projectId: project, canManage: false, canReview: false, instructors: [], journals: [],
    programs: [{ ...teacherPrograms().programs[0], instructorId: person, assignmentRevision: 1, canWrite: true }],
  };
  const rpc = vi.fn().mockResolvedValue({data: snapshot, error: null});
  const scope = {client: { rpc } as unknown as SupabaseClient, userId: actor, projectId: project, instructorId: person};
  const repo = new JournalRepository(scope);
  await expect(repo.read()).resolves.toEqual(snapshot);
  await expect(new JournalRepository({...scope, instructorId:null}).read()).rejects.toMatchObject({kind:"denied"});
  for (const invalid of [
    { actorId: otherActor }, { projectId: otherProject }, { instructorId: otherActor },
    { canManage: true }, { canReview: true }, { canApprove: true },
    { instructors: [{ id: otherActor, name: "다른 강사", linked: true }] },
    { programs: [{ ...snapshot.programs[0], instructorId: otherActor }] },
    { journals: [{ programId:program, instructorId:otherActor, photos:[null,null] }] },
  ]) {
    rpc.mockResolvedValue({ data: { ...snapshot, ...invalid }, error: null });
    await expect(repo.read()).rejects.toMatchObject({kind:"denied"});
    await expect(repo.write({ type: "submit", programId:program, instructorId:person, session:1,
      expectedRevision:1, assignmentRevision:1, programRevision:1 }, request)).rejects.toMatchObject({kind:"denied"});
  }
});
