import { expect, it, vi } from "vitest";
import { OperatorValidationError, parseOperatorAdmin, parseOperatorCommand, parseOperatorReceipt } from "../src/operator-access-model";
import { actor, command, otherActor, otherProject, project, receipt, requestId, revoke, scope, snapshot, target } from "./operator-access-client-fixture";

it("distinguishes original operators, approved active staff candidates and prior appointment revisions", () => {
  const parsed = parseOperatorAdmin(snapshot(), scope);
  expect(parsed.operators[0].revision).toBe(0); expect(parsed.candidates[0].operatorRevision).toBe(3);
  const noEmail = snapshot(); noEmail.operators[0].email = ""; noEmail.operators[0].name = ""; expect(parseOperatorAdmin(noEmail, scope).operators[0].email).toBe("");
  expect(() => parseOperatorAdmin(snapshot(otherProject), scope)).toThrow(OperatorValidationError);
  expect(() => parseOperatorAdmin(snapshot(), { userId: target, projectId: project })).toThrow();
});
it("rejects overlapping or duplicated identities and teacher promotion through a staff candidate", () => {
  const overlap = snapshot(); overlap.candidates[0].userId = actor; expect(() => parseOperatorAdmin(overlap, scope)).toThrow();
  const duplicate = snapshot(); duplicate.operators.push(duplicate.operators[0]); expect(() => parseOperatorAdmin(duplicate, scope)).toThrow();
  const teacher = snapshot(); (teacher.candidates[0] as unknown as { kind: string }).kind = "instructor"; expect(() => parseOperatorAdmin(teacher, scope)).toThrow();
  const missing = snapshot(); delete (missing.candidates[0] as unknown as Record<string, unknown>).operatorRevision; expect(() => parseOperatorAdmin(missing, scope)).toThrow();
});
it("refuses getter-driven commands and extra privilege fields before executing them", () => {
  const getter = vi.fn(() => "appointOperator"); const value = Object.defineProperty({}, "type", { enumerable: true, get: getter });
  expect(() => parseOperatorCommand(value)).toThrow(); expect(getter).not.toHaveBeenCalled();
  expect(() => parseOperatorCommand({ ...command(), isOwner: true })).toThrow();
  expect(() => parseOperatorCommand({ ...command(), reason: " \n " })).toThrow();
  expect(() => parseOperatorCommand({ ...command(), expectedAccountRevision: -1 })).toThrow();
  expect(() => parseOperatorCommand({ ...revoke(), expectedRevision: 2147483647 })).toThrow();
});
it("distinguishes a verified legacy member revision zero from a managed account and bounds ledger exhaustion", () => {
  const legacy = snapshot(); legacy.candidates[0] = { ...legacy.candidates[0], source: "legacy", revision: 0, operatorRevision: 0 };
  expect(parseOperatorAdmin(legacy, scope).candidates[0].source).toBe("legacy");
  expect(parseOperatorCommand({ ...command(), expectedAccountRevision: 0, expectedOperatorRevision: 0 })).toMatchObject({ expectedAccountRevision: 0 });
  const wrong = snapshot(); wrong.candidates[0].revision = 0; expect(() => parseOperatorAdmin(wrong, scope)).toThrow();
  legacy.candidates[0].revision = 1; expect(() => parseOperatorAdmin(legacy, scope)).toThrow();
  const huge = snapshot(); huge.operators[0].revision = 1000001; expect(() => parseOperatorAdmin(huge, scope)).toThrow();
  expect(() => parseOperatorCommand({ ...command(), expectedOperatorRevision: 999999 })).toThrow();
  expect(() => parseOperatorCommand({ ...command(), expectedAccountRevision: 1000000 })).toThrow();
  expect(() => parseOperatorCommand({ ...revoke(), expectedRevision: 1000000 })).toThrow();
  const last = { ...revoke(), expectedRevision: 999999 }; expect(parseOperatorReceipt(receipt(last), scope, last, requestId).revision).toBe(1000000);
});
it("binds a mutation receipt to project, request, target, action, status and next ledger revision", () => {
  expect(parseOperatorReceipt(receipt(), scope, command(), requestId)).toEqual(receipt());
  for (const change of [{ projectId: otherProject }, { requestId: otherProject }, { userId: otherActor }, { revision: 5 }, { status: "revoked" }, { type: "revokeOperator" }]) {
    expect(() => parseOperatorReceipt({ ...receipt(), ...change }, scope, command(), requestId)).toThrow();
  }
  expect(parseOperatorReceipt(receipt(revoke()), scope, revoke(), requestId).status).toBe("revoked");
});
