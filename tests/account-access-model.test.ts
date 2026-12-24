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
it("accepts only bounded delivery states on pending admin rows, never an applicant's own entry", () => {
  const data = admin(), row = data.requests[0];
  for (const alertStatus of ["unrequested","pending","sent","failed","unconfirmed"]) {
    const input = {...data,requests:[{...row,alertStatus}]};
    expect(parseAccessAdmin(input,project)).toEqual(input);
  }
  for (const invalid of [{alertStatus:"<invalid>"},{alertStatus:{to:"private"}},{alertStatus:"sent",status:"approved"},
    {alertStatus:"sent",failedAt:"2026-12-15T12:00:00Z"}]) {
    expect(() => parseAccessAdmin({...data,requests:[{...row,...invalid}]},project)).toThrow(AccessValidationError);
  }
  const {userId,email,candidateIds,...own} = row;
  expect(() => parseAccessEntry({...entry(),requests:[{...own,alertStatus:"sent"}]},actor)).toThrow(AccessValidationError);
});
it("only accepts an inventory read/write project for a stock tester", () => {
  const data = entry(actor, project, "staff");
  const permissions = emptyAccessPermissions();
  permissions.inventory = { read: true, write: true, delete: false };
  data.projects[0] = { ...data.projects[0], workScope: "library-inventory", permissions };
  expect(parseAccessEntry(data, actor).projects[0]).toEqual(data.projects[0]);
  permissions.inventory.delete = true;
  expect(() => parseAccessEntry(data, actor)).toThrow(AccessValidationError);
  permissions.inventory.delete = false;
  permissions.learners.read = true;
  expect(() => parseAccessEntry(data, actor)).toThrow(AccessValidationError);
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
it("keeps inventory receiving independent from the legacy ledger and library actions", () => {
  const value = emptyAccessPermissions();
  value.inventory.receive = true;
  expect(parseAccessPermissions(value, "staff").inventory).toEqual({ read: false, write: false, delete: false, receive: true });
  expect(() => parseAccessPermissions(value, "instructor")).toThrow(AccessValidationError);
  const bad = { ...value, inventory: { ...value.inventory, receive: "true" } };
  expect(() => parseAccessPermissions(bad, "staff")).toThrow(AccessValidationError);
  value.inventory.receive = false;
  expect(parseAccessPermissions(value, "staff").inventory.receive).toBe(false);
  expect(() => parseAccessPermissions(value, "instructor")).toThrow(AccessValidationError);
});
it("reads a team default separately from its stored override and can explicitly restore inheritance", () => {
  const data = admin();
  const rights = emptyAccessPermissions();
  rights.inventory.receive = false;
  data.accounts[0] = { ...data.accounts[0], permissions: rights, inventoryReceiveDefault: true, inventoryReceiveEligible: true, inventoryReceiveEffective: false };
  expect(parseAccessAdmin(data, project).accounts[0]).toEqual(data.accounts[0]);
  const save = { type: "saveAccount", userId: actor, expectedRevision: 1, name: "합성 직원", kind: "staff", status: "active", instructorId: null, permissions: rights };
  expect(parseAccessCommand(save)).toMatchObject({ permissions: { inventory: { receive: false } } });
  expect(() => parseAccessCommand({ ...save, inheritInventoryReceiving: true })).toThrow(AccessValidationError);
  const inherit = { ...save, permissions: emptyAccessPermissions(), inheritInventoryReceiving: true };
  expect(parseAccessCommand(inherit)).toEqual(inherit);
  expect(() => parseAccessCommand({ ...inherit, inheritInventoryReceiving: false })).toThrow(AccessValidationError);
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

it("distinguishes verified requests, manual instructor links, and legacy projections", () => {
  const legacy = admin(), manual = { ...legacy.requests[0], signupKind: "instructor", source: "manual" };
  const staff = { ...manual, id: learner, signupKind: "staff", source: "verified_signup", candidateIds: [] };
  const wire = { ...legacy, requests: [manual, staff] };
  const parsed = parseAccessAdmin(wire, project, true);
  expect(parsed.supportsVerifiedSignups).toBe(true);
  expect(parsed.requests).toEqual(wire.requests);
  expect(parseAccessAdmin(legacy, project).supportsVerifiedSignups).toBeUndefined();
  expect(() => parseAccessAdmin(wire, project)).toThrow();
  expect(() => parseAccessAdmin(legacy, project, true)).toThrow();
  expect(() => parseAccessAdmin({ ...wire, requests: [{ ...staff, candidateIds: [person] }] }, project, true)).toThrow();
  const { userId: _user, email: _email, candidateIds: _candidates, ...own } = staff;
  expect(parseAccessEntry({ ...entry(), requests: [own] }, actor, true).requests[0]).toEqual(own);
  for (const row of [{ ...own, signupKind: "operator" }, { ...own, source: "unknown" }, { ...own, email: "" }]) {
    expect(() => parseAccessEntry({ ...entry(), requests: [row] }, actor, true)).toThrow();
  }
});

it("validates explicit signup and binds the original applicant or decision to its receipt", () => {
  const raw = { type: "requestSignup", institutionCode: "synthetic-institution", name: " 합성 담당 ", phone: "+82 10-0000-0000", kind: "staff" };
  const apply = parseAccessCommand(raw);
  expect(apply).toMatchObject({ name: "합성 담당", phone: "01000000000", kind: "staff" });
  expect(parseAccessReceipt(accessReceipt(apply), apply, request, null)).toMatchObject({ revision: 1 });
  expect(() => parseAccessReceipt({ ...accessReceipt(apply), revision: 2 }, apply, request, null)).toThrow();
  for (const invalid of [{ ...raw, permissions: {} }, { ...raw, kind: "operator" }, { ...raw, name: "a\nb" }]) {
    expect(() => parseAccessCommand(invalid)).toThrow();
  }
  const approval = { type: "approveSignup", requestId: learner, expectedRevision: 1, preset: "education", instructorId: null, expectedInstructorRevision: null, expectedAccountRevision: 0 };
  for (const preset of ["education", "admin", "volunteer"]) expect(parseAccessCommand({ ...approval, preset })).toEqual({ ...approval, preset });
  const confirmed = parseAccessCommand({ ...approval, preset: "instructor", instructorId: person, expectedInstructorRevision: 5 });
  expect(parseAccessReceipt(accessReceipt(confirmed), confirmed, request, project)).toMatchObject({ id: learner, revision: 2 });
  for (const invalid of [{ ...approval, preset: "operator" }, { ...approval, preset: "instructor" }, { ...approval, instructorId: person }, { ...approval, expectedRevision: 0 }, { ...approval, expectedRevision: 1000000 }, { ...approval, permissions: permissions() }]) {
    expect(() => parseAccessCommand(invalid)).toThrow();
  }
  const declined = parseAccessCommand({ type: "rejectSignup", requestId: person, expectedRevision: 1, reason: "합성 검토" });
  expect(parseAccessReceipt(accessReceipt(declined), declined, request, project)).toMatchObject({ id: person, revision: 2 });
  expect(() => parseAccessCommand({ ...declined, expectedRevision: 0 })).toThrow();
  expect(() => parseAccessCommand({ ...declined, reason: "" })).toThrow();
  expect(() => parseAccessReceipt(accessReceipt(confirmed), declined, request, project)).toThrow();
});
