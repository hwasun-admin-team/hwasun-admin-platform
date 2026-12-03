import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, expect, it, vi } from "vitest";
import { dutyAssigneeLabel, isDutyAssignedTo } from "../src/shared-duty-assignees";
import { reserveSharedDutyRequest } from "../src/shared-duty-request-key";
import { createSharedDutyApi, type SharedDuty, type SharedDutyCommand } from "../src/shared-staff-duty-api";
import { createStaffWorkflowApi, reserveStaffWorkflowRequest } from "../src/staff-workflow-api";
import type { WorkflowCreate } from "../src/staff-workflow-model";

const lead = crypto.randomUUID(), helper = crypto.randomUUID(), third = crypto.randomUUID();
const projectId = crypto.randomUUID(), scope = { projectId, userId: helper };
const task: SharedDuty = {
  id: crypto.randomUUID(), title: "점검", assigneeId: lead, assigneeName: "책임자", assignedByName: "등록자",
  visibility: "private", assignedAt: "2026-12-03T00:00:00Z", completedAt: null, completedByName: null, dueOn: null, structure: null,
};
const create = { op: "create", assigneeId: lead, title: "점검", dueOn: null, visibility: "private" } as const satisfies SharedDutyCommand;
const workflow: WorkflowCreate = { op: "create", category: "general", mode: "new", year: 2026,
  basisVersion: "general-v1", sourceCaseId: null, steps: [], task: create };

afterEach(() => vi.unstubAllGlobals());

it("projects one current task into all assigned calendars and preserves a legacy primary-only record", async () => {
  const combined = { ...task, assignmentRole: "coassignee", coAssignees: [{ id: helper, name: "공동 담당자" }] };
  const rpc = vi.fn().mockResolvedValue({ data: { canManage: false, actorName: "공동 담당자", actorTeam: null,
    assignees: [{ id: helper, name: "공동 담당자", team: null }], tasks: [combined, { ...task, id: crypto.randomUUID() }] } });
  const api = createSharedDutyApi({ rpc } as unknown as SupabaseClient, scope, () => true);
  const { tasks } = await api.list("mine");
  expect(tasks.filter(item => isDutyAssignedTo(item, helper)).map(item => item.id)).toEqual([task.id]);
  expect(tasks.filter(item => isDutyAssignedTo(item, lead))).toHaveLength(2);
  expect(tasks.some(item => isDutyAssignedTo(item, third))).toBe(false);
  expect(tasks[0].assigneeId).toBe(lead);
  expect(dutyAssigneeLabel(tasks[0])).toBe("책임자, 공동 담당자");
  expect(dutyAssigneeLabel(tasks[1])).toBe("책임자");
  expect(rpc).toHaveBeenCalledWith("portal_staff_duty_list_v1", { p_project_id: projectId, p_expected_actor_id: helper, p_view: "mine" });
});

it("canonicalizes recipient sets identically for both write paths and their retry keys", async () => {
  const session = new Map<string,string>();
  vi.stubGlobal("window", { sessionStorage: { getItem: (key: string) => session.get(key), setItem: (k: string,v: string) => session.set(k,v) } });
  const a = { ...create, coAssigneeIds: [third, helper, lead, helper] }, b = { ...create, coAssigneeIds: [helper, third] };
  const request = await reserveSharedDutyRequest(scope, a);
  const flowRequest = await reserveStaffWorkflowRequest(scope, { ...workflow, task: a });
  expect((await reserveSharedDutyRequest(scope, b)).id).toBe(request.id);
  expect((await reserveStaffWorkflowRequest(scope, { ...workflow, task: b })).id).toBe(flowRequest.id);
  expect((await reserveSharedDutyRequest(scope, { ...create, coAssigneeIds: [helper] })).id).not.toBe(request.id);
  expect((await reserveSharedDutyRequest(scope, { ...create, coAssigneeIds: [] })).id).toBe((await reserveSharedDutyRequest(scope, create)).id);
  const rpc = vi.fn().mockResolvedValue({ data: { id: task.id, revision: 1 } });
  const client = { rpc } as unknown as SupabaseClient;
  await createSharedDutyApi(client, scope, () => true).command(a, request.id);
  await createStaffWorkflowApi(client, scope, () => true).command({ ...workflow, task: b }, flowRequest.id);
  const ids = [third, helper].sort();
  expect(rpc.mock.calls[0][1].p_command.coAssigneeIds).toEqual(ids);
  expect(rpc.mock.calls[1][1].p_command.task.coAssigneeIds).toEqual(ids);
});

it("discards malformed assignment rows and explains a stale staff selection on either create route", async () => {
  const rpc = vi.fn().mockResolvedValueOnce({ data: { canManage:false,actorName:"담당",actorTeam:null,assignees:[],
    tasks:[{ ...task, coAssignees:[{ id:lead,name:"중복" }] }] } }).mockResolvedValue({ error: { code:"42501",message:"staff_duty_coassignee_unavailable" } });
  const client = { rpc } as unknown as SupabaseClient;
  const api = createSharedDutyApi(client, scope, () => true);
  await expect(api.list("mine")).rejects.toMatchObject({ code: "unavailable" });
  await expect(api.command(create, crypto.randomUUID())).rejects.toThrow("담당자 목록");
  await expect(createStaffWorkflowApi(client, scope, () => true).command(workflow, crypto.randomUUID())).rejects.toThrow("담당자 목록");
});

it("submits only the identified DOT state at the displayed revision as the signed-in collaborator", async () => {
  const rpc = vi.fn().mockResolvedValueOnce({ data: { id: task.id, revision: 8 } })
    .mockResolvedValue({ error: { code: "40001", message: "staff_workflow_revision_conflict" } });
  const api = createStaffWorkflowApi({ rpc } as unknown as SupabaseClient, scope, () => true);
  const complete = { op: "setDotDone", id: task.id, expectedRevision: 7, stepKey: "pack", dotKey: "label", done: true } as const;
  const requestId = crypto.randomUUID();
  await expect(api.command(complete, requestId)).resolves.toEqual({ id: task.id, revision: 8 });
  expect(rpc).toHaveBeenCalledWith("portal_staff_workflow_command_v1", {
    p_project_id: projectId, p_expected_actor_id: helper, p_request_id: requestId, p_command: complete,
  });
  await expect(api.command({ ...complete, done: false }, crypto.randomUUID())).rejects.toThrow("최신 기록");
});
