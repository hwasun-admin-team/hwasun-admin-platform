import { describe, expect, it } from "vitest";
import { moveDutyWorkDate, placeDutyOnDate } from "../src/staff-duty-calendar-actions";
import {
  acknowledgeDutyHandoff, listDutyHandoffCandidates, proposeDutyHandoff, reviewDutyHandoff, toggleDutyHandoffCompletion,
} from "../src/staff-duty-handoffs";
import { moveDutyTask, validateDutyPlan } from "../src/staff-duty-model";
import { listDutyOccurrences } from "../src/staff-duty-progress";
import { canWriteDutyTip, deleteDutyTip, listDutyTips, saveDutyTip } from "../src/staff-duty-tips";
import { dutyFixture } from "./staff-duty-fixture";

const start = "2027-01-04", end = "2027-01-08";
const proposedAt = start + "T01:00:00Z", reviewedAt = start + "T02:00:00Z", completedAt = start + "T03:00:00Z";

function leaveFixture() {
  const [manager, otherDeputy, owner, deputy] = dutyFixture().roles;
  const plan = dutyFixture({
    roleId: owner.id, schedule: { kind: "weekly", startDate: start, endDate: end, weekdays: [1, 3] },
    checklist: [
      { id: "prepare", title: "자료 취합", schedule: null, workType: null },
      { id: "submit", title: "자료 제출", schedule: null, workType: null },
    ],
  });
  const [leaf, sibling] = listDutyHandoffCandidates(plan, owner.id, start, end);
  const request = {
    id: "leave-first", ownerRoleId: owner.id, deputyRoleId: deputy.id, occurrenceKey: leaf.occurrenceKey,
    itemId: leaf.itemId, startDate: start, endDate: end, instructions: "자료를 취합해 주세요.",
  };
  const pending = proposeDutyHandoff(plan, request, proposedAt);
  const approved = reviewDutyHandoff(pending, request.id, manager.id, "approved", reviewedAt);
  return { plan, leaf, sibling, request, pending, approved, manager, otherDeputy, owner, deputy };
}

describe("leave handoffs on the original role's work", () => {
  it("requires current plan roles and an overlapping incomplete leaf, and replays a proposal only once", () => {
    const { plan, pending, leaf, sibling, owner, deputy, manager, request } = leaveFixture();
    expect(plan.version).toBe(3);
    expect(pending.version).toBe(5);
    expect(leaf.occurrenceKey).toBe(sibling.occurrenceKey);
    expect([leaf.itemId, sibling.itemId]).toEqual(["prepare", "submit"]);
    expect(listDutyHandoffCandidates(plan, deputy.id, start, end)).toEqual([]);
    expect(listDutyHandoffCandidates(plan, owner.id, "2027-02-01", "2027-02-08")).toEqual([]);
    expect(proposeDutyHandoff(pending, request, reviewedAt)).toEqual(pending);
    expect(proposeDutyHandoff(pending, { ...request, id: undefined }, reviewedAt)).toEqual(pending);
    expect(() => proposeDutyHandoff(pending, { ...request, itemId: sibling.itemId }, reviewedAt)).toThrow("다른 내용");
    for (const deputyRoleId of [owner.id, "unknown-role"]) {
      expect(() => proposeDutyHandoff(plan, { ...request, deputyRoleId }, proposedAt)).toThrow("대체 직책");
    }
    expect(() => proposeDutyHandoff(plan, { ...request, itemId: null }, proposedAt)).toThrow("세부업무");
    for (const id of [deputy.id, "unknown-role"]) {
      expect(() => reviewDutyHandoff(pending, request.id, id, "approved", reviewedAt)).toThrow("관리자 직책");
    }
    expect(() => toggleDutyHandoffCompletion(pending, request.id, true, deputy.id, completedAt)).toThrow("승인된 인계");
    const rejected = reviewDutyHandoff(pending, request.id, manager.id, "rejected", reviewedAt);
    expect(() => reviewDutyHandoff(rejected, request.id, manager.id, "approved", completedAt)).toThrow("검토가 끝난");
  });

  it("records one delegated completion on the owner's leaf and keeps siblings independent across backup restore", () => {
    const { approved, leaf, sibling, owner, deputy, manager, request } = leaveFixture();
    expect(reviewDutyHandoff(approved, request.id, manager.id, "approved", reviewedAt)).toEqual(approved);
    expect(() => acknowledgeDutyHandoff(approved, request.id, owner.id, completedAt)).toThrow("대체 직책");
    expect(() => toggleDutyHandoffCompletion(approved, request.id, true, deputy.id, completedAt, "2027-01-09")).toThrow("휴가 기간");
    const done = toggleDutyHandoffCompletion(approved, request.id, true, deputy.id, completedAt, start);
    expect(done.progress).toHaveLength(1);
    expect(done.progress[0]).toMatchObject({ taskId: leaf.taskId, roleId: owner.id, byRoleId: deputy.id, checklistItemId: leaf.itemId, handoffId: request.id });
    expect(done.handoffs![0].acknowledgedAt).toBe(completedAt);
    expect(acknowledgeDutyHandoff(done, request.id, deputy.id, end + "T00:00:00Z")).toEqual(done);
    const restored = validateDutyPlan(JSON.parse(JSON.stringify(done)));
    expect(toggleDutyHandoffCompletion(restored, request.id, true, deputy.id, completedAt, start)).toEqual(done);
    const cycle = listDutyOccurrences(restored, start, end).find(item => item.key === leaf.occurrenceKey)!;
    expect(cycle.checklist.map(item => [item.id, item.done])).toEqual([[leaf.itemId, true], [sibling.itemId, false]]);
    expect(listDutyHandoffCandidates(done, owner.id, start, end)).toEqual([sibling]);
    const changed = structuredClone(done);
    changed.progress[0].byRoleId = manager.id;
    expect(() => validateDutyPlan(changed)).toThrow("대체 직책");
  });

  it("allows only one approved delegate per leaf and closes the delegation permanently on reassignment", () => {
    const { pending, approved, leaf, sibling, owner, deputy, otherDeputy, manager, request } = leaveFixture();
    const alternate = { ...request, id: "leave-second", deputyRoleId: otherDeputy.id };
    const competing = proposeDutyHandoff(pending, alternate, proposedAt);
    const accepted = reviewDutyHandoff(competing, request.id, manager.id, "approved", reviewedAt);
    expect(() => reviewDutyHandoff(accepted, alternate.id, manager.id, "approved", reviewedAt)).toThrow("겹");
    expect(() => proposeDutyHandoff(approved, alternate, reviewedAt)).toThrow("이미 승인");
    expect(() => moveDutyWorkDate(approved, leaf.taskId, start, "2027-01-05", leaf.itemId!, leaf.occurrenceKey)).toThrow("진행 중인 인계");
    expect(() => moveDutyWorkDate(approved, leaf.taskId, start, "2027-01-05", sibling.itemId!, sibling.occurrenceKey)).not.toThrow();
    const domainId = approved.tasks[0].domainId;
    const moved = moveDutyTask(approved, leaf.taskId, { domainId, roleId: otherDeputy.id });
    const returned = moveDutyTask(moved, leaf.taskId, { domainId, roleId: owner.id });
    expect(returned.handoffs![0]).toMatchObject({ id: request.id, assignmentEnded: true, status: "approved" });
    expect(() => toggleDutyHandoffCompletion(returned, request.id, true, deputy.id, completedAt)).toThrow();
    expect(proposeDutyHandoff(returned, alternate, completedAt).handoffs).toHaveLength(2);
  });

  it("re-proposes the same leave after new workdays make the original handoff unusable", () => {
    const { approved, leaf, sibling, request, deputy, manager } = leaveFixture();
    const siblingRequest = { ...request, id: "sibling-leave", itemId: sibling.itemId };
    const withSibling = proposeDutyHandoff(approved, siblingRequest, reviewedAt);
    const changed = placeDutyOnDate(withSibling, leaf.taskId, end, "dates", leaf.itemId!);
    expect(() => toggleDutyHandoffCompletion(changed, request.id, true, deputy.id, completedAt, start)).toThrow("작업일");
    expect(proposeDutyHandoff(changed, request, completedAt)).toEqual(changed);
    const newRequest = { ...request, id: "revised-leave" };
    const proposed = proposeDutyHandoff(changed, newRequest, completedAt);
    expect(proposed.handoffs).toHaveLength(3);
    expect(proposed.handoffs![0]).toEqual({ ...approved.handoffs![0], assignmentEnded: true });
    expect(proposed.handoffs![1]).toEqual(withSibling.handoffs![1]);
    expect(proposed.handoffs![2]).toMatchObject({ id: newRequest.id, status: "pending", workDates: [start, "2027-01-06", end] });
    const reviewed = reviewDutyHandoff(proposed, newRequest.id, manager.id, "approved", completedAt);
    const done = toggleDutyHandoffCompletion(reviewed, newRequest.id, true, deputy.id, completedAt, start);
    expect(done.progress).toHaveLength(1);
    expect(done.progress[0].handoffId).toBe(newRequest.id);
    expect(validateDutyPlan(JSON.parse(JSON.stringify(done)))).toEqual(done);
  });

  it("keeps a replaced plan role's history without allowing its approved handoff to block a current deputy", () => {
    const { approved, deputy, otherDeputy, request } = leaveFixture();
    const imported = structuredClone(approved);
    imported.roles.find(role => role.id === deputy.id)!.id = "replacement-role";
    const restored = validateDutyPlan(imported);
    expect(restored.handoffs![0]).toMatchObject({ assignmentEnded: true, id: request.id, deputyRoleId: deputy.id });
    expect(proposeDutyHandoff(restored, { ...request, id: "replacement-leave", deputyRoleId: otherDeputy.id }, completedAt).handoffs).toHaveLength(2);
  });
});

describe("task and checklist tips", () => {
  it("scopes tips by author and leaf, deduplicates retries, and keeps independent authors after restore", () => {
    const { approved, pending, request, owner, deputy, otherDeputy, leaf, sibling } = leaveFixture();
    expect(canWriteDutyTip(pending, leaf.taskId, leaf.itemId, deputy.id, start)).toBe(false);
    expect(canWriteDutyTip(approved, leaf.taskId, leaf.itemId, deputy.id, "2027-01-09")).toBe(false);
    for (const id of [otherDeputy.id, "unknown-role"]) {
      expect(() => saveDutyTip(approved, leaf.taskId, leaf.itemId, id, "합성 메모", completedAt, start)).toThrow("본인 직책");
    }
    expect(canWriteDutyTip(approved, leaf.taskId, sibling.itemId, deputy.id, start)).toBe(false);
    const ownerTip = saveDutyTip(approved, leaf.taskId, leaf.itemId, owner.id, " 원 담당 메모 ", reviewedAt, start);
    const both = saveDutyTip(ownerTip, leaf.taskId, leaf.itemId, deputy.id, "대체자 메모", completedAt, start);
    expect(both.version).toBe(6);
    expect(both.handoffs![0].id).toBe(request.id);
    expect(saveDutyTip(both, leaf.taskId, leaf.itemId, deputy.id, "대체자 메모", end + "T00:00:00Z", end)).toEqual(both);
    expect(listDutyTips(both, leaf.taskId, leaf.itemId).map(tip => tip.text)).toEqual(["대체자 메모", "원 담당 메모"]);
    expect(listDutyTips(both, leaf.taskId, null)).toEqual([]);
    expect(listDutyTips(both, leaf.taskId, sibling.itemId)).toEqual([]);
    expect(() => saveDutyTip(both, leaf.taskId, leaf.itemId, deputy.id, "과거 메모", reviewedAt, start)).toThrow("이미 변경");
    expect(() => saveDutyTip(both, leaf.taskId, leaf.itemId, owner.id, "가".repeat(501), completedAt, start)).toThrow("500");
    const remaining = deleteDutyTip(validateDutyPlan(JSON.parse(JSON.stringify(both))), leaf.taskId, leaf.itemId, deputy.id);
    expect(remaining).toEqual(ownerTip);
  });
});
