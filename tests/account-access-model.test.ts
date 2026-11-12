import { expect, it, vi } from "vitest";
import { AccessValidationError, emptyAccessPermissions, parseAccessAdmin, parseAccessCommand, parseAccessEntry, parseAccessPermissions, parseAccessReceipt, parseLifecycleCommand, parseLifecycleReceipt, parseLifecycleSnapshot, parseTeacherPrograms } from "../src/account-access-model";
import { accessCommand, accessReceipt, actor, admin, entry, learner, lifecycleCommand, lifecycleReceipt, lifecycleSnapshot, otherActor, otherProject, permissions, person, project, request, teacherPrograms } from "./account-access-client-fixture";

it("accepts an unlinked authenticated entry without granting a project or exposing another request's candidates", () => {
  const input = { ...entry(), projects: [] };
  expect(parseAccessEntry(input, actor).projects).toEqual([]);
  expect(() => parseAccessEntry({ ...input, actorId: otherActor }, actor)).toThrow(AccessValidationError);
  input.requests.push({ ...admin().requests[0], candidateIds: [person] } as never);
  expect(() => parseAccessEntry(input, actor)).toThrow(AccessValidationError);
});
it("bounds staff permissions, dependencies, unsupported deletion and the narrower instructor scope", () => {
  const value = emptyAccessPermissions(); value.learners.write = true;
  expect(() => parseAccessPermissions(value)).toThrow(); value.learners.read = true;
  expect(parseAccessPermissions(value).learners.write).toBe(true);
  value.enrollments.read = true; expect(() => parseAccessPermissions(value)).toThrow(); value.programs.read = true;
  expect(parseAccessPermissions(value).enrollments.read).toBe(true);
  value.programs.delete = true; expect(() => parseAccessPermissions(value)).toThrow();
  expect(parseAccessPermissions(permissions("instructor"), "instructor").learners.read).toBe(false);
  const teacher = permissions("instructor"); teacher.learners.read = true; expect(() => parseAccessPermissions(teacher, "instructor")).toThrow();
  expect(parseAccessPermissions(permissions("operator"), "operator").documents.write).toBe(true);
});
it("requires a full unmasked phone and exact command fields without reading injected accessors", () => {
  expect(parseAccessCommand({ type: "requestLink", institutionCode: "synthetic-institution", name: "합성 강사", phone: "+82 10-0000-0000" })).toMatchObject({ type: "requestLink" });
  expect(parseAccessCommand({ type: "requestLink", institutionCode: "synthetic-institution", name: "합성 강사", phone: "02-000-0000" })).toMatchObject({ type: "requestLink" });
  for (const phone of ["0000", "010-****-0000", "name@example.invalid"]) expect(() => parseAccessCommand({ type: "requestLink", institutionCode: "synthetic-institution", name: "합성 강사", phone })).toThrow();
  expect(() => parseAccessCommand({ ...accessCommand(), isAdmin: true })).toThrow();
  const getter = vi.fn(() => "requestLink"); const input = Object.defineProperty({}, "type", { enumerable: true, get: getter });
  expect(() => parseAccessCommand(input)).toThrow(); expect(getter).not.toHaveBeenCalled();
});
it("checks admin project, candidate relations and protected account identity shapes", () => {
  expect(parseAccessAdmin(admin(), project).requests[0].candidateIds).toEqual([person]);
  expect(() => parseAccessAdmin(admin(otherProject), project)).toThrow();
  const bad = admin(); bad.requests[0].candidateIds = [learner]; expect(() => parseAccessAdmin(bad, project)).toThrow();
  const wrong = admin(); wrong.accounts[0].instructorId = person; expect(() => parseAccessAdmin(wrong, project)).toThrow();
  const unlinked = admin(); unlinked.accounts[0] = { ...unlinked.accounts[0], kind: "instructor", status: "revoked", instructorId: null, permissions: emptyAccessPermissions() };
  expect(parseAccessAdmin(unlinked, project).accounts[0].status).toBe("revoked");
});
it("keeps teacher programmes to the explicit educational DTO without phone, guardian or account data", () => {
  const value = teacherPrograms(); expect(parseTeacherPrograms(value, project).programs[0].learners[0].name).toBe("합성 교육생");
  (value.programs[0].learners[0] as unknown as Record<string, unknown>).phone = "000-0000-0000";
  expect(() => parseTeacherPrograms(value, project)).toThrow();
  expect(() => parseTeacherPrograms(teacherPrograms(otherProject), project)).toThrow();
});
it("rejects duplicate subjects and contradictory instructor project claims", () => {
  const duplicate = entry(); duplicate.projects.push(duplicate.projects[0]); expect(() => parseAccessEntry(duplicate, actor)).toThrow();
  const wrong = entry(actor, project, "instructor"); wrong.projects[0].instructorId = null; expect(() => parseAccessEntry(wrong, actor)).toThrow();
});
it("matches account receipts to the exact request, institution identity and expected revision", () => {
  expect(parseAccessReceipt(accessReceipt(), accessCommand(), request, project).id).toBe(project);
  expect(() => parseAccessReceipt({ ...accessReceipt(), id: otherProject }, accessCommand(), request, project)).toThrow();
  expect(() => parseAccessReceipt({ ...accessReceipt(), revision: 9 }, accessCommand(), request, project)).toThrow();
});
it("validates lifecycle three-way versions, explicit reasons and restored state", () => {
  expect(parseLifecycleCommand(lifecycleCommand()).expectedBaseRevision).toBe(1);
  expect(() => parseLifecycleCommand({ ...lifecycleCommand(), expectedBaseRevision: null })).toThrow();
  expect(() => parseLifecycleCommand({ ...lifecycleCommand(), reason: "" })).toThrow();
  expect(parseLifecycleReceipt(lifecycleReceipt(), lifecycleCommand(), request).endedEnrollments).toBe(2);
  const restore = { ...lifecycleCommand(), type: "restore" as const };
  expect(() => parseLifecycleReceipt(lifecycleReceipt(), restore, request)).toThrow();
  expect(parseLifecycleSnapshot(lifecycleSnapshot(), project).records).toEqual([]);
  expect(() => parseLifecycleSnapshot(lifecycleSnapshot(otherProject), project)).toThrow();
});
