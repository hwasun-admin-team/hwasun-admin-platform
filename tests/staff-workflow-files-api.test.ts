import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, expect, it, vi } from "vitest";
import { createStaffWorkflowFilesApi, type StaffWorkflowFile } from "../src/staff-workflow-files-api";

afterEach(() => vi.unstubAllGlobals());

it("renames an editable DOT original only in its current case, with its existing filename as the version check", async () => {
  const scope = { projectId: crypto.randomUUID(), userId: crypto.randomUUID() };
  const file: StaffWorkflowFile = {
    id: crypto.randomUUID(), caseId: crypto.randomUUID(), stepKey: "ready", dotKey: "review", kind: "material",
    name: "검토.초안.pdf", canRename: true, mime: "application/pdf", size: 3, sha256: "b".repeat(64),
    uploaderName: "담당자", uploadedAt: "2026-12-15T01:00:00Z",
  };
  const rpc = vi.fn().mockResolvedValueOnce({ error: { code: "40001" } }).mockResolvedValueOnce({ data: true });
  let active = true;
  const api = createStaffWorkflowFilesApi({rpc} as unknown as SupabaseClient, scope, () => active);
  for (const name of [".pdf", "검토.txt", "자료/검토.pdf", "x".repeat(197) + ".pdf"]) {
    await expect(api.renameDotFile(file, name)).rejects.toMatchObject({code: "invalid"});
  }
  await expect(api.renameDotFile({...file, canRename: false}, "새 이름.pdf")).rejects.toMatchObject({code: "invalid"});
  await expect(api.renameDotFile({...file, originalFileId: crypto.randomUUID()}, "새 이름.pdf")).rejects.toMatchObject({code: "invalid"});
  expect(rpc).not.toHaveBeenCalled();
  await expect(api.renameDotFile(file, "검토 완료.pdf")).rejects.toThrow("이미 파일명이 변경되었습니다");
  await api.renameDotFile(file, "검토 완료.pdf");
  expect(rpc).toHaveBeenLastCalledWith("portal_staff_workflow_dot_file_rename_v1", {
    p_project_id: scope.projectId, p_expected_actor_id: scope.userId, p_case_id: file.caseId,
    p_step_key: "ready", p_dot_key: "review", p_file_id: file.id, p_expected_name: file.name, p_name: "검토 완료.pdf",
  });
  active = false;
  await expect(api.renameDotFile(file, "다른 이름.pdf")).rejects.toMatchObject({code: "access"});
  expect(rpc).toHaveBeenCalledTimes(2);
});

it("retries the same target and original set across a lost append response, and verifies the returned duty", async () => {
  const scope = { projectId: crypto.randomUUID(), userId: crypto.randomUUID() };
  const dutyId = crypto.randomUUID(), sourceCaseId = crypto.randomUUID();
  const first = { sourceCaseId, fileId: crypto.randomUUID() };
  const next = { sourceCaseId, fileId: crypto.randomUUID() };
  const session = new Map<string, string>();
  vi.stubGlobal("window", { sessionStorage: {
    getItem: (key: string) => session.get(key) ?? null,
    setItem: (key: string, value: string) => session.set(key, value),
    removeItem: (key: string) => session.delete(key),
  } });
  const rpc = vi.fn()
    .mockRejectedValueOnce(new TypeError("network interrupted"))
    .mockResolvedValueOnce({data:{id:sourceCaseId}})
    .mockResolvedValueOnce({data:{id:dutyId}});
  const api = () => createStaffWorkflowFilesApi({rpc} as unknown as SupabaseClient, scope, () => true);
  await expect(api().addReferenceFiles(dutyId,[first,next,next])).rejects.toMatchObject({code:"unavailable"});
  const requestId = [...session.values()][0];
  await expect(api().addReferenceFiles(dutyId,[next,first])).rejects.toMatchObject({code:"unavailable"});
  await api().addReferenceFiles(dutyId,[first,next]);
  for (const [name,args] of rpc.mock.calls) {
    expect(name).toBe("portal_staff_duty_add_reference_files_v1");
    expect(args).toMatchObject({p_project_id:scope.projectId,p_expected_actor_id:scope.userId,p_request_id:requestId,p_duty_id:dutyId});
    expect(args.p_files).toEqual(rpc.mock.calls[0][1].p_files);
    expect(args.p_files).toHaveLength(2);
  }
  expect(session.size).toBe(0);
});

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
