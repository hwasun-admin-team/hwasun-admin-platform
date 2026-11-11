import { describe, expect, it } from "vitest";
import { enrolledCount, itemLoanBalance, opsDate, parseOpsCommand, parseOpsData, parseOpsReceipt, parseOpsSnapshot, programTimetable, purchaseAmount, sourcePrograms, stableOpsJSON, stockQuantity } from "../src/operations-model";
import type { OpsSnapshot } from "../src/operations-types";
const projectId = "71000000-0000-4000-8000-000000000001", actor = "72000000-0000-4000-8000-000000000001", programId = "73000000-0000-4000-8000-000000000001", learnerId = "74000000-0000-4000-8000-000000000001", itemId = "75000000-0000-4000-8000-000000000001";
const row = <T>(data: T, id: string) => ({ id, revision: 1, data, updatedAt: "2026-11-11T08:00:00Z", updatedBy: actor });
const empty = (): OpsSnapshot => ({ contractVersion: "operations-ledger-1", projectId, role: "operator", programs: [], learners: [], enrollments: [], items: [], purchases: [], movements: [] });
const learner = { institutionNumber: "HSL-00000000000000000000000000000001", name: "합성 시험 교육생", phone: "", guardianName: "", guardianPhone: "", status: "active" as const, notes: "" };
const item = { name: "합성 시험 물품", spec: "A", unit: "개", kind: "loan" as const, location: "시험", minimumQuantity: 0, active: true, notes: "" };
describe("operational records", () => {
 it("keeps all 37 source identities and dated exceptions without inventing instructor, capacity or semester dates", () => {
  const programs = sourcePrograms(); expect(programs).toHaveLength(37); expect(new Set(programs.map(p => p.sourceId)).size).toBe(37);
  expect(programs.filter(p => p.active)).toHaveLength(35); expect(programs.filter(p => p.scheduleMode === "specific_dates")).toHaveLength(1);
  expect(programs.every(p => p.capacity === null && p.instructorName === "" && p.notes === "")).toBe(true);
  programs.forEach(p => expect(parseOpsData("program", p)).toEqual(p));
 });
 it("validates real dates, preserved weekdays, optional allocation periods and deferred completion status", () => {
  expect(opsDate("2026-02-30")).toBe(false); expect(opsDate("2024-02-29")).toBe(true);
  const p = sourcePrograms()[0]; expect(() => parseOpsData("program", { ...p, weekday: 0 })).toThrow();
  expect(() => parseOpsData("program", { ...p, startTime: "12:00", endTime: "11:00" })).toThrow();
  expect(() => parseOpsData("program", { ...p, capacity: 0 })).toThrow();
  const e = { programId, learnerId, assignedFrom: "", assignedTo: "", status: "active", notes: "" };
  expect(parseOpsData("enrollment", e)).toEqual(e);
  expect(() => parseOpsData("enrollment", { ...e, status: "completed" })).toThrow();
  expect(() => parseOpsData("enrollment", { ...e, assignedFrom: "2026-12-01", assignedTo: "2026-11-30" })).toThrow();
 });
 it("accepts new learners with an empty server-assigned institution number but requires one for saved rows", () => {
  expect(parseOpsData("learner", { ...learner, institutionNumber: "" })).toMatchObject({ institutionNumber: "" });
  expect(() => parseOpsData("learner", { ...learner, institutionNumber: "" }, true)).toThrow();
  expect(() => parseOpsData("learner", { ...learner, canApprove: true })).toThrow();
 });
 it("refuses fractional stock and unsafe money arithmetic", () => {
  const p = { date: "2026-11-11", vendor: "시험 거래처", documentType: "manual", evidenceId: null, reference: "", lines: [{ itemId, quantity: 3, unitPrice: 1200 }], notes: "" };
  expect(purchaseAmount(parseOpsData("purchase", p))).toBe(3600);
  expect(() => parseOpsData("purchase", { ...p, lines: [{ itemId, quantity: 0.5, unitPrice: 10 }] })).toThrow();
  expect(() => parseOpsData("purchase", { ...p, lines: [{ itemId, quantity: 1000000, unitPrice: 10000000000 }] })).toThrow();
  expect(() => parseOpsData("movement", { date: "2026-11-11", itemId, learnerId: null, kind: "issue", quantity: 1, reason: "시험" })).toThrow();
 });
 it("preserves separately priced receipt lines for the same item through commands, snapshots and stock totals", () => {
  const purchase = { date: "2026-11-11", vendor: "합성 시험 거래처", documentType: "receipt" as const, evidenceId: null, reference: "", lines: [{ itemId, quantity: 1, unitPrice: 100 }, { itemId, quantity: 1, unitPrice: 101 }], notes: "" };
  const command = parseOpsCommand({ type: "save", entity: "purchase", id: actor, expectedRevision: 0, data: purchase });
  expect(command.type).toBe("save");
  if (command.type !== "save" || command.entity !== "purchase") throw new Error("purchase command expected");
  expect(command.data.lines).toEqual(purchase.lines);
  expect(purchaseAmount(command.data)).toBe(201);
  const snapshot = empty(); snapshot.items = [row(item, itemId)]; snapshot.purchases = [row(purchase, actor)];
  const parsed = parseOpsSnapshot(snapshot, projectId);
  expect(parsed.purchases[0].data.lines).toEqual(purchase.lines);
  expect(parsed.purchases[0].data.lines.map(line => line.unitPrice)).toEqual([100, 101]);
  expect(stockQuantity(parsed, itemId)).toBe(2);
  expect(purchaseAmount(parsed.purchases[0].data)).toBe(201);
 });
 it("binds receipts to exact expected revisions and keeps import registration distinct", () => {
  const command = parseOpsCommand({ type: "save", entity: "item", id: itemId, expectedRevision: 2, data: item });
  const receipt = { contractVersion: "operations-ledger-1", requestId: actor, id: itemId, revision: 3, importedCount: 0 };
  expect(parseOpsReceipt(receipt, command, actor)).toEqual(receipt);
  expect(() => parseOpsReceipt({ ...receipt, revision: 4 }, command, actor)).toThrow();
  expect(() => parseOpsCommand({ type: "importPrograms", programs: [sourcePrograms()[0], sourcePrograms()[0]] })).toThrow();
 });
 it("rejects cross-project/private role responses and dangling allocation references", () => {
  expect(parseOpsSnapshot(empty(), projectId)).toEqual(empty());
  expect(() => parseOpsSnapshot({ ...empty(), role: "teacher" })).toThrow();
  expect(() => parseOpsSnapshot(empty(), actor)).toThrow();
  expect(() => parseOpsSnapshot({ ...empty(), enrollments: [row({ programId, learnerId, assignedFrom: "", assignedTo: "", status: "active", notes: "" }, actor)] })).toThrow();
 });
 it("derives stock, loan balance and timetable allocation counts from the same stored records", () => {
  const s = empty(); s.programs = [row(sourcePrograms()[0], programId)]; s.learners = [row(learner, learnerId)]; s.items = [row(item, itemId)];
  s.enrollments = [row({ programId, learnerId, assignedFrom: "", assignedTo: "", status: "active", notes: "" }, actor)];
  s.purchases = [row({ date: "2026-11-11", vendor: "", documentType: "manual", evidenceId: null, reference: "", lines: [{ itemId, quantity: 10, unitPrice: 0 }], notes: "" }, programId)];
  s.movements = [row({ date: "2026-11-11", itemId, learnerId, kind: "issue", quantity: 3, reason: "합성 배부" }, actor), row({ date: "2026-11-11", itemId, learnerId, kind: "return", quantity: 1, reason: "합성 반납" }, learnerId), row({ date: "2026-11-11", itemId, learnerId: null, kind: "adjust", quantity: -1, reason: "합성 정정" }, itemId)];
  expect(stockQuantity(s, itemId)).toBe(7); expect(itemLoanBalance(s, itemId, learnerId)).toBe(2); expect(enrolledCount(s, programId)).toBe(1);
  expect(programTimetable(s, 2026, 2)[0]).toMatchObject({ id: programId, enrolledCount: 1 });
  s.programs[0].data.active = false; expect(programTimetable(s)).toEqual([]);
  expect(parseOpsSnapshot(s)).toEqual(s);
 });
 it("clones commands before any asynchronous work and compares equivalent key orders deterministically", () => {
  const original = { type: "save" as const, entity: "item" as const, id: itemId, expectedRevision: 0, data: { ...item } };
  const parsed = parseOpsCommand(original); original.data.name = "changed";
  expect(parsed.type === "save" && parsed.data).toMatchObject({ name: "합성 시험 물품" });
  expect(stableOpsJSON({ a: 1, b: { c: 2 } })).toBe(stableOpsJSON({ b: { c: 2 }, a: 1 }));
 });
});
