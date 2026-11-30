import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, expect, it, vi } from "vitest";
import { createStaffWorkflowFilesApi, type StaffWorkflowFile } from "../src/staff-workflow-files-api";

afterEach(() => vi.unstubAllGlobals());

it("recovers the same committed file after a lost response, same-tab reload and new file selection", async () => {
  const scope = { projectId: crypto.randomUUID(), userId: crypto.randomUUID() };
  const caseId = crypto.randomUUID();
  const originalId = crypto.randomUUID();
  const nextId = crypto.randomUUID();
  const reserved = new Map<string, StaffWorkflowFile>();
  const committed = new Map<string, StaffWorkflowFile>();
  const session = new Map<string, string>();
  function openTab() {
    vi.stubGlobal("window", { sessionStorage: {
      getItem: (key: string) => session.get(key) ?? null,
      setItem: (key: string, value: string) => session.set(key, value),
      removeItem: (key: string) => session.delete(key),
    } });
    return createStaffWorkflowFilesApi(client, scope, () => true);
  }

  const upload = vi.fn(async () => ({ error: null }));
  let disconnect = true;
  const requestIds: string[] = [];
  const client = {
    storage: { from: () => ({ upload }) },
    rpc: vi.fn(async (name: string, args: Record<string, string>) => {
      const id = args.p_file_id;
      if (name === "portal_staff_workflow_file_prepare_v1") {
        requestIds.push(id);
        reserved.set(id, { id, caseId, kind: "material", stepKey: args.p_step_key, name: args.p_name,
          mime: args.p_mime, size: Number(args.p_size), sha256: args.p_sha256, uploaderName: "담당자", uploadedAt: "2026-11-30T06:00:00Z" });
        return { data: { path: [scope.projectId,caseId,id].join("/"), file: committed.get(id) ?? null } };
      }
      if (name !== "portal_staff_workflow_file_commit_v1") throw new Error("unexpected RPC");
      const record = reserved.get(id)!;
      committed.set(id, record);
      if (disconnect) { disconnect = false; throw new TypeError("connection lost after commit"); }
      return { data: record };
    }),
  } as unknown as SupabaseClient;

  const selectFile = () => new File(["현장 확인 메모"], "점검 결과.txt", { type: "text/plain" });
  await expect(openTab().upload(caseId, "material", selectFile(), originalId, "inspect")).rejects.toMatchObject({ code: "unavailable" });
  expect([...session.values()]).toEqual([originalId]);
  expect([...session.keys()][0]).toMatch(/^hwasun\.staff-workflow-file\.v1\.[a-f0-9]{64}$/);
  const recovered = await openTab().upload(caseId, "material", selectFile(), nextId, "inspect");
  expect(recovered.id).toBe(originalId);
  expect(requestIds).toEqual([originalId,originalId]);
  expect([...committed.keys()]).toEqual([originalId]);
  expect(upload).toHaveBeenCalledTimes(1);
  expect(session.size).toBe(0);
});
