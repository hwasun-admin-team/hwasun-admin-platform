import { expect, it } from "vitest";
import type { PeopleCommand, PeopleData, PeopleField, PeopleImportPayload, PeopleSnapshot, PersonRecord } from "../src/people-types";
import { emptyPeopleData, parsePeopleCommand, parsePeopleData, parsePeopleFieldData, parsePeopleImportJSON, parsePeopleReceipt, parsePeopleSnapshot, PeopleValidationError, stablePeopleJSON, validatePeopleValues } from "../src/people-model";

const actor = "91000000-0000-4000-8000-000000000001", projectId = "92000000-0000-4000-8000-000000000001";
const instructor = "93000000-0000-4000-8000-000000000001", learner = "93000000-0000-4000-8000-000000000002", fieldId = "94000000-0000-4000-8000-000000000001", program = "95000000-0000-4000-8000-000000000001", requestId = "96000000-0000-4000-8000-000000000001";
const at = "2026-11-11T00:00:00.000Z";
const data = (overrides: Partial<PeopleData> = {}): PeopleData => ({ ...emptyPeopleData(), name: "합성 검증 인물", ...overrides });
const field = (overrides: Partial<PeopleField["data"]> = {}): PeopleField => ({ id: fieldId, revision: 1, data: { kind: "instructor", label: "합성 자격 항목", type: "text", choices: [], active: true, ...overrides } });
const person = (overrides: Partial<PersonRecord> = {}): PersonRecord => ({ id: instructor, kind: "instructor", revision: 1, baseRevision: null, institutionNumber: null, data: data(), source: null, updatedAt: at, updatedBy: actor, ...overrides });
const snapshot = (overrides: Partial<PeopleSnapshot> = {}): PeopleSnapshot => ({ contractVersion: "people-directory-1", projectId, people: [person()], fields: [], assignments: [], imports: [], ...overrides });
const payload = (overrides: Partial<PeopleImportPayload> = {}): PeopleImportPayload => ({ system: "hamkke-baeum-platform", sourceRevision: 123, extractedAt: at, people: [{ sourceId: "Legacy-Case-1", kind: "instructor", data: data(), maskedPhone: "010-****-1234" }], assignments: [], enrollments: [], ...overrides });
const save = (): Extract<PeopleCommand, { type: "savePerson" }> => ({ type: "savePerson", id: instructor, kind: "instructor", expectedRevision: 0, expectedBaseRevision: null, data: data() });

it("keeps unknown personal facts blank and clones only the declared profile contract", () => {
  const empty = emptyPeopleData("learner"); expect(empty.phone).toBe(""); expect(empty.birthDate).toBe(""); expect(empty.engagementType).toBe("unspecified"); expect(empty.extraValues).toEqual({});
  const input = save(), parsed = parsePeopleCommand(input);
  if (input.type === "savePerson") input.data.name = "click 이후 변경";
  expect(parsed.type === "savePerson" && parsed.data.name).toBe("합성 검증 인물");
  expect(() => parsePeopleData({ ...data(), canApprove: true })).toThrow(PeopleValidationError);
  expect(() => parsePeopleCommand({ ...save(), role: "admin" })).toThrow(PeopleValidationError);
});
it("validates actual dates and shared learner limits without silently truncating fields", () => {
  expect(parsePeopleData(data({ birthDate: "2000-02-29", startDate: "", endDate: "", notes: "문자열은\n그대로 보관" }))).toMatchObject({ birthDate: "2000-02-29" });
  for (const invalid of [{ birthDate: "2001-02-29" }, { birthDate: "1899-12-31" }, { startDate: "2026-12-01", endDate: "2026-11-30" }, { notes: "x".repeat(1001) }, { phone: "x".repeat(81) }, { name: " \t" }, { specialty: "\u0000" }]) expect(() => parsePeopleData(data(invalid))).toThrow(PeopleValidationError);
});
it("validates typed extra values while retaining archived values under stable field IDs", () => {
  const original = data({ extraValues: { [fieldId]: "보존한 자격 정보" } });
  validatePeopleValues(original, [field({ label: "변경한 제목", active: false })], "instructor");
  expect(parsePeopleSnapshot(snapshot({ fields: [field({ label: "변경한 제목", active: false })], people: [person({ data: original })] }), projectId).people[0].data.extraValues).toEqual(original.extraValues);
  expect(() => validatePeopleValues(original, [field({ kind: "learner" })], "instructor")).toThrow();
  expect(() => validatePeopleValues(original, [], "instructor")).toThrow();
  expect(() => validatePeopleValues(original, [field({ type: "number" })], "instructor")).toThrow();
});
it("distinguishes absent values, false booleans and literal numeric/date/choice types", () => {
  validatePeopleValues(data({ extraValues: { [fieldId]: null } }), [field({ type: "boolean" })], "instructor");
  validatePeopleValues(data({ extraValues: { [fieldId]: "" } }), [field({ type: "date" })], "instructor");
  validatePeopleValues(data({ extraValues: { [fieldId]: false } }), [field({ type: "boolean" })], "instructor");
  validatePeopleValues(data({ extraValues: { [fieldId]: 0 } }), [field({ type: "number" })], "instructor");
  validatePeopleValues(data({ extraValues: { [fieldId]: "2026-11-11" } }), [field({ type: "date" })], "instructor");
  validatePeopleValues(data({ extraValues: { [fieldId]: "선택A" } }), [field({ type: "choice", choices: ["선택A", "선택B"] })], "instructor");
  for (const [definition, value] of [[field({ type: "number" }), "0"], [field({ type: "date" }), "2026-02-30"], [field({ type: "choice", choices: ["선택A"] }), "선택B"], [field({ type: "boolean" }), "false"]] as const) expect(() => validatePeopleValues(data({ extraValues: { [fieldId]: value } }), [definition], "instructor")).toThrow(PeopleValidationError);
  expect(() => parsePeopleData(data({ extraValues: { unknown: "value" } }))).toThrow();
  expect(() => parsePeopleData(data({ extraValues: { [fieldId]: Infinity } }))).toThrow();
  expect(() => validatePeopleValues(data({ extraValues: { [fieldId]: "" } }), [field({ type: "boolean" })], "instructor")).toThrow();
});
it("keeps choice definitions explicit and rejects incompatible or duplicate metadata", () => {
  expect(parsePeopleFieldData(field({ type: "choice", choices: ["입력값"] }).data).choices).toEqual(["입력값"]);
  for (const invalid of [{ ...field().data, type: "script" }, { ...field().data, type: "choice", choices: [] }, { ...field().data, type: "choice", choices: ["A", "A"] }, { ...field().data, choices: ["text에 선택지 주입"] }, { ...field().data, label: "" }]) expect(() => parsePeopleFieldData(invalid)).toThrow();
});
it("accepts legacy source identifiers exactly and never upgrades a masked phone into a real phone", () => {
  const parsed = parsePeopleImportJSON("\uFEFF" + JSON.stringify(payload()));
  expect(parsed.people[0].sourceId).toBe("Legacy-Case-1"); expect(parsed.people[0].maskedPhone).toBe("010-****-1234"); expect(parsed.people[0].data.phone).toBe("");
  expect(() => parsePeopleImportJSON(JSON.stringify(payload({ people: [{ ...payload().people[0], data: data({ phone: "010-****-1234" }) }] })))).toThrow(PeopleValidationError);
  expect(() => parsePeopleImportJSON(JSON.stringify({ ...payload(), users: [], passwordHash: "must-not-be-imported" }))).toThrow();
  expect(() => parsePeopleImportJSON(JSON.stringify(payload({ people: [{ ...payload().people[0], loginId: "not-an-app-account-grant" } as never] })))).toThrow();
  expect(() => parsePeopleImportJSON("{broken")).toThrow();
  expect(() => parsePeopleImportJSON(" ".repeat(1024 * 1024 + 1))).toThrow();
});
it("rejects duplicate source identities and relation ambiguity without name based merging", () => {
  const p = payload();
  expect(() => parsePeopleImportJSON(JSON.stringify({ ...p, people: [] }))).toThrow();
  expect(() => parsePeopleImportJSON(JSON.stringify({ ...p, people: [...p.people, ...p.people] }))).toThrow();
  expect(parsePeopleImportJSON(JSON.stringify({ ...p, people: [...p.people, { ...p.people[0], sourceId: "different-source-same-name" }] })).people).toHaveLength(2);
  expect(() => parsePeopleImportJSON(JSON.stringify({ ...p, assignments: [{ sourceProgramId: "P1", sourceInstructorId: "T1" }, { sourceProgramId: "P1", sourceInstructorId: "T2" }] }))).toThrow();
  expect(() => parsePeopleImportJSON(JSON.stringify({ ...p, enrollments: [{ sourceProgramId: "P1", sourceLearnerId: "S1" }, { sourceProgramId: "P1", sourceLearnerId: "S1" }] }))).toThrow();
});
it("accepts a virtual learner profile only when the authoritative old ledger supplies a valid base revision", () => {
  const virtual = person({ id: learner, kind: "learner", revision: 0, baseRevision: 7, institutionNumber: "HSL-SYNTHETIC", data: data({ guardianName: "합성 보호자" }) });
  expect(parsePeopleSnapshot(snapshot({ people: [virtual] }), projectId).people[0]).toEqual(virtual);
  expect(parsePeopleCommand({ type: "savePerson", id: learner, kind: "learner", expectedRevision: 0, expectedBaseRevision: 7, data: virtual.data })).toMatchObject({ expectedBaseRevision: 7 });
  expect(() => parsePeopleCommand({ ...save(), kind: "learner", expectedBaseRevision: null })).toThrow();
  expect(() => parsePeopleSnapshot(snapshot({ people: [{ ...virtual, baseRevision: 0 }] }), projectId)).toThrow();
  expect(() => parsePeopleSnapshot(snapshot(), learner)).toThrow();
});
it("checks snapshot cross references, provenance uniqueness and per-project response shape", () => {
  const source = { system: "hamkke-baeum-platform" as const, id: "teacher-legacy", revision: 123, maskedPhone: "", importedAt: at };
  const valid = snapshot({ people: [person({ source })], assignments: [{ programId: program, instructorId: instructor, revision: 1, notes: "" }] });
  expect(parsePeopleSnapshot(valid, projectId).assignments[0].instructorId).toBe(instructor);
  expect(() => parsePeopleSnapshot({ ...valid, canApprove: true }, projectId)).toThrow();
  expect(() => parsePeopleSnapshot({ ...valid, people: [...valid.people, person({ id: learner, source })] }, projectId)).toThrow();
  expect(() => parsePeopleSnapshot({ ...valid, assignments: [{ ...valid.assignments[0], instructorId: learner }] }, projectId)).toThrow();
});
it("checks command acknowledgments against exact record versions and import totals", () => {
  const cmd = save(), receipt = { contractVersion: "people-directory-1", requestId, id: instructor, revision: 1, imported: 0, skipped: 0, unresolved: 0 };
  expect(parsePeopleReceipt(receipt, cmd, requestId)).toEqual(receipt);
  expect(parsePeopleReceipt({ ...receipt, unresolved: 2 }, cmd, requestId).unresolved).toBe(2);
  expect(() => parsePeopleReceipt({ ...receipt, id: learner, unresolved: 1 }, { ...cmd, id: learner, kind: "learner", expectedBaseRevision: 0 }, requestId)).toThrow();
  expect(() => parsePeopleReceipt({ ...receipt, unresolved: 1001 }, cmd, requestId)).toThrow();
  expect(() => parsePeopleReceipt({ ...receipt, revision: 2 }, cmd, requestId)).toThrow();
  const imp: PeopleCommand = { type: "importPeople", payload: payload() };
  expect(parsePeopleReceipt({ ...receipt, id: null, revision: null, imported: 1 }, imp, requestId).imported).toBe(1);
  expect(() => parsePeopleReceipt({ ...receipt, id: null, revision: null }, imp, requestId)).toThrow();
  expect(() => parsePeopleReceipt({ ...receipt, id: null, revision: null, imported: 1, unresolved: 1 }, imp, requestId)).toThrow();
  expect(stablePeopleJSON({ b: 2, a: { c: 3, a: 1 } })).toBe(stablePeopleJSON({ a: { a: 1, c: 3 }, b: 2 }));
});
