import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, expect, it, vi } from "vitest";
import { createStaffWorkflowApi } from "../src/staff-workflow-api";
import { createStaffWorkflowFilesApi, type StaffWorkflowFile } from "../src/staff-workflow-files-api";

afterEach(() => vi.unstubAllGlobals());

const scope = { userId: crypto.randomUUID(), projectId: crypto.randomUUID() };
const ribbon = crypto.randomUUID(), dot = crypto.randomUUID(), delivery = crypto.randomUUID();
const now = "2026-12-02T02:00:00Z";
const link = {
  id: crypto.randomUUID(), caseId: ribbon, caseTitle: "정기 점검", stepKey: "review", stepTitle: "현장 확인",
  dutyId: dot, childIndex: null, occurrenceOn: "2026-12-01", title: "측정 기록", completedAt: now,
  linkedAt: now, hasWorkflow: true, canShareFiles: true, sourceCaseId: dot, files: [],
};
const flow = { links: [link], handoffs: [], recipients: [] };

it("returns the same recorded occurrence from either side and rejects a mismatched server response", async () => {
  const rpc = vi.fn(async () => ({ data: flow }));
  const api = createStaffWorkflowApi({ rpc } as unknown as SupabaseClient, scope, () => true);
  expect((await api.flow(ribbon)).links).toEqual([link]);
  expect((await api.flow(null, dot)).links).toEqual([link]);
  expect(rpc).toHaveBeenCalledWith("portal_staff_workflow_flow_v1", {
    p_project_id: scope.projectId, p_expected_actor_id: scope.userId, p_case_id: null, p_duty_id: dot,
  });
  await expect(api.flow(null, crypto.randomUUID())).rejects.toMatchObject({ code: "unavailable" });
  await expect(api.flow(null)).rejects.toMatchObject({ code: "unavailable" });
});

it("replays an unacknowledged link with the same scoped request id", async () => {
  const rows = new Map<string, string>();
  vi.stubGlobal("window", { sessionStorage: {
    getItem: (key: string) => rows.get(key),
    setItem: (key: string, value: string) => rows.set(key, value),
    removeItem: (key: string) => rows.delete(key),
  } });
  const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => ({ data: { id: link.id } }));
  rpc.mockRejectedValueOnce(new TypeError("response lost"));
  const api = createStaffWorkflowApi({ rpc } as unknown as SupabaseClient, scope, () => true);
  const command = { op: "link", caseId: ribbon, stepKey: link.stepKey, dutyId: dot, occurrenceOn: link.occurrenceOn, childIndex: null } as const;
  await expect(api.flowCommand(command)).rejects.toThrow();
  expect(rows.size).toBe(1);
  await expect(api.flowCommand(command)).resolves.toEqual({ id: link.id });
  expect(rpc.mock.calls[0][1]).toEqual(rpc.mock.calls[1][1]);
  expect(rows.size).toBe(0);
});

it("pins a file selection to its recorded link and rejects a response referring to a different link", async () => {
  const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => ({ data: { id: crypto.randomUUID() } }));
  const api = createStaffWorkflowApi({ rpc } as unknown as SupabaseClient, scope, () => true);
  const command = { op: "link", caseId: ribbon, stepKey: link.stepKey, dutyId: dot, occurrenceOn: link.occurrenceOn,
    childIndex: null, linkId: link.id, expectedLinkRevision: 2, fileIds: [] } as const;
  await expect(api.flowCommand({ ...command, fileIds: [] })).rejects.toMatchObject({ code: "unavailable" });
  expect(rpc).toHaveBeenCalledWith("portal_staff_workflow_flow_command_v1", expect.objectContaining({ p_command: command }));
});

it("rechecks the selected original DOT file in a cross-team delivery after downloading", async () => {
  const blob = new Blob(["source"]);
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer())), b => b.toString(16).padStart(2, "0")).join("");
  const file: StaffWorkflowFile = { id: crypto.randomUUID(), caseId: dot, kind: "material", stepKey: "record",
    name: "현장.txt", mime: "text/plain", size: blob.size, sha256: hash, uploadedAt: now, uploaderName: "담당자" };
  const history = { id: delivery, caseId: ribbon, caseTitle: "정기 점검", stepKey: "review", stepTitle: "확인",
    state: "sent", senderId: crypto.randomUUID(), senderName: "교육", recipientId: scope.userId, recipientName: "행정",
    sentAt: now, respondedAt: null, note: "검토", responseNote: "", files: [file] };
  const result = { data: { links: [], recipients: [], handoffs: [history] } };
  const rpc = vi.fn(async () => result);
  const download = vi.fn(async () => ({ data: blob }));
  const client = { rpc, storage: { from: () => ({ download }) } } as unknown as SupabaseClient;
  expect((await createStaffWorkflowApi(client, scope, () => true).flow(null)).handoffs[0].files).toEqual([file]);
  const api = createStaffWorkflowFilesApi(client, scope, () => true);
  await expect(api.downloadHandoff(delivery, file)).resolves.toBe(blob);
  expect(download).toHaveBeenCalledWith([scope.projectId, dot, file.id].join("/"));
  rpc.mockResolvedValueOnce(result).mockResolvedValueOnce({ data: { links: [], recipients: [], handoffs: [] } });
  await expect(api.downloadHandoff(delivery, file)).rejects.toMatchObject({ code: "access" });
  await expect(api.downloadHandoff(delivery, { ...file, id: crypto.randomUUID() })).rejects.toMatchObject({ code: "access" });
  expect(download).toHaveBeenCalledTimes(2);
});
