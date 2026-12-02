import { expect, type Route } from "@playwright/test";
import type { StaffPurchaseExecution, StaffPurchaseExecutionCommand } from "../../src/staff-purchase-execution-api";

type Inputs = Pick<StaffPurchaseExecution, "caseId" | "caseTitle" | "requestId" | "lines"> & {
  projectId: string; educationId: string; financeId: string;
  eligibleHandoffs?: () => string[];
};

export function purchaseScenario(input: Inputs) {
  const { caseId, caseTitle, requestId } = input;
  const commands: { actorId: string; command: StaffPurchaseExecutionCommand }[] = [];
  const stamp = "2026-12-02T01:00:00Z";
  let row: StaffPurchaseExecution | null = null;

  async function rpc(route: Route, rpcName: string, actorId: string) {
    const data = route.request().postDataJSON();
    expect(data.p_project_id).toBe(input.projectId);
    expect(data.p_expected_actor_id).toBe(actorId);
    const token = route.request().headers().authorization!.split(" ")[1];
    expect(JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).sub).toBe(actorId);
    const finance = actorId === input.financeId, education = actorId === input.educationId;
    const canPay = finance && row?.state === "requested";
    const canReview = finance && row?.state === "submitted";
    if (rpcName === "portal_staff_purchase_queue_v1") {
      return route.fulfill({ json: { cases: row && (canPay || canReview) ? [
        { caseId, caseTitle, requestId, state: row.state, canPay, canReview },
      ] : [] } });
    }
    if (rpcName === "portal_staff_purchase_execution_v1") {
      if (data.p_case_id) expect(data.p_case_id).toBe(caseId);
      else expect(data.p_purchase_request_id).toBe(requestId);
      return route.fulfill({ json: { execution: row && { ...row, canPay, canReview, canEdit: education,
        inventoryVisible: education, lines: education ? row.lines : [],
        canSubmit: education && !!row.placedAt && (row.state === "paid" || row.state === "returned"),
        eligibleRecipientIds: education ? [input.financeId] : [], eligibleHandoffIds: education ? input.eligibleHandoffs?.() ?? [] : [],
      }, canLink: education && !row } });
    }
    if (rpcName === "portal_staff_purchase_requests_v1") {
      expect(education).toBe(true);
      return route.fulfill({ json: [{ requestId, label: input.lines[0].itemName, requestedOn: "2026-12-01",
        lineCount: input.lines.length, availableCount: input.lines.length }] });
    }
    expect(rpcName).toBe("portal_staff_purchase_execution_command_v1");
    expect(data.p_request_id).toMatch(/^[\da-f-]{36}$/u);
    const command = data.p_command as StaffPurchaseExecutionCommand;
    expect(command.caseId).toBe(caseId);
    commands.push({ actorId, command });
    if (command.op === "link") {
      expect(education).toBe(true);
      expect(row).toBeNull();
      expect(command.requestId).toBe(requestId);
      row = { caseId, caseTitle, requestId, purchaseDocument: { requestedOn: "2026-12-01", lines: input.lines.map(line =>
        ({ itemName: line.itemName, quantity: line.quantity, unitPrice: 1000, vendor: "합성 교육상사" })) }, channel: command.channel, revision: 1, state: "requested", paidOn: null, paidByName: null, paymentNote: "",
        preregisteredAt: null, preregistration: null, preregistrationFileId: null, inspectedAt: null, placedAt: null, photoFileId: null,
        location: "", canSubmit: false, eligibleRecipientIds: [], eligibleHandoffIds: [], receiptFileId: null, statementFileId: null,
        handoffId: null, reviewNote: "", inventoryVisible: true, canEdit: true, canPay: false, canReview: false,
        lines: input.lines, history: [] };
    } else {
      if (!row) throw new Error("Expected an existing purchase execution");
      expect(command.expectedRevision).toBe(row.revision);
      if (command.op === "pay") {
        expect(canPay).toBe(true);
        Object.assign(row, { state: "paid", paidByName: "합성 행정 담당자", paidOn: command.paidOn, paymentNote: command.note });
      } else if (command.op === "preregister") {
        expect(education && row.state === "paid").toBe(true);
        Object.assign(row, { preregistrationFileId: command.documentFileId, preregisteredAt: stamp,
          preregistration: row.lines.some(line => line.received > 0) ? "retrospective" : "before_delivery" });
      } else if (command.op === "inspect") {
        expect(education && !!row.preregisteredAt && row.lines.some(line => line.received > 0)).toBe(true);
        expect(row.lines.every(line => line.received >= line.quantity || line.closed)).toBe(true);
        Object.assign(row, { inspectedAt: stamp, photoFileId: command.photoFileId });
      } else if (command.op === "place") {
        expect(education && !!row.inspectedAt && !!command.location).toBe(true);
        Object.assign(row, { placedAt: stamp, location: command.location });
      } else if (command.op === "submit") {
        expect(education).toBe(true);
        expect(["paid", "returned"]).toContain(row.state);
        expect(row.handoffId).not.toBe(command.handoffId);
        expect(row.placedAt).toBeTruthy();
        expect(input.eligibleHandoffs?.()).toContain(command.handoffId);
        expect(command.receiptFileId || command.statementFileId).toBeTruthy();
        Object.assign(row, { state: "submitted", handoffId: command.handoffId, receiptFileId: command.receiptFileId,
          statementFileId: command.statementFileId });
      } else if (command.op === "return" || command.op === "approve") {
        expect(canReview).toBe(true);
        Object.assign(row, { state: command.op === "return" ? "returned" : "approved", reviewNote: command.note });
      } else {
        throw new Error("Unexpected purchase command in this scenario");
      }
      row.revision++;
    }
    row.history.push({ action: command.op, actorName: finance ? "합성 행정 담당자" : "합성 교육 담당자",
      at: stamp, note: "note" in command ? command.note : "" });
    return route.fulfill({ json: { caseId, requestId, revision: row.revision } });
  }
  return { rpc, commands, get row() { return row; } };
}
