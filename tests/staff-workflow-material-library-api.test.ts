import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { createStaffWorkflowFilesApi, staffWorkflowOriginalKey, type StaffWorkflowFile } from "../src/staff-workflow-files-api";

async function materialExample() {
  const scope = { projectId: crypto.randomUUID(), userId: crypto.randomUUID() };
  const bytes = new Blob(["합성 시험 자료"]);
  const digest = await crypto.subtle.digest("SHA-256", await bytes.arrayBuffer());
  const original: StaffWorkflowFile = {
    id: crypto.randomUUID(), caseId: crypto.randomUUID(), name: "서명부.txt", kind: "material", mime: "text/plain",
    sha256: Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join(""), size: bytes.size,
    stepKey: "record", dotKey: "sign", uploadedAt: "2026-11-01T00:03:11Z", uploaderName: "담당자",
  };
  const linked: StaffWorkflowFile = {
    ...original, id: crypto.randomUUID(), caseId: crypto.randomUUID(), stepKey: "settle", dotKey: "review",
    originalCaseId: original.caseId, originalFileId: original.id, originalCaseTitle: "지난달 지출",
  };
  const item = { file: original, caseTitle: "지난달 지출", originalCaseTitle: "처음 지출", section: "예산·회계",
    stepTitle: "기록", dotTitle: "확인", sameDot: true };
  const pages = { items: [item], sections: ["예산·회계"], hasMore: false };
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>): Promise<{data:unknown}> => {
    if (name === "portal_staff_workflow_material_library_v1") return { data: pages };
    if (name === "portal_staff_workflow_link_material_v1") return { data: linked };
    if (name === "portal_staff_workflow_unlink_material_v1") return { data: true };
    if (name === "portal_staff_workflow_file_list_v1") return { data: args.p_case_id === linked.caseId ? [linked] : [original] };
    throw new Error(name);
  });
  const download = vi.fn(async (_path: string) => ({ data: bytes }));
  const client = { rpc, storage: { from: () => ({ download }) } } as unknown as SupabaseClient;
  return { scope, original, linked, pages, rpc, client, download };
}

it("searches the actor's library with DOT identity and links the canonical original without uploading new bytes", async () => {
  const { scope, original, linked, pages, rpc, client, download } = await materialExample();
  const api = createStaffWorkflowFilesApi(client, scope, () => true);
  expect(await api.searchMaterials({ query: " 서명 ", section: "예산·회계", dotTitle: "확인", dotKey: "sign", offset: 30 })).toEqual(pages);
  expect(rpc).toHaveBeenCalledWith("portal_staff_workflow_material_library_v1", { p_project_id: scope.projectId,
    p_expected_actor_id: scope.userId, p_query: "서명", p_section: "예산·회계", p_dot_title: "확인", p_dot_key: "sign", p_offset: 30 });
  const saved = await api.linkMaterial(linked.caseId, "settle", "review", original.caseId, original.id);
  expect(staffWorkflowOriginalKey(saved)).toBe(staffWorkflowOriginalKey(original));
  expect(rpc).toHaveBeenCalledWith("portal_staff_workflow_link_material_v1", { p_project_id: scope.projectId,
    p_expected_actor_id: scope.userId, p_case_id: linked.caseId, p_step_key: "settle", p_dot_key: "review",
    p_source_case_id: original.caseId, p_file_id: original.id });
  expect(download).not.toHaveBeenCalled();
  await api.unlinkMaterial(linked.caseId, linked.id);
  expect(rpc).toHaveBeenLastCalledWith("portal_staff_workflow_unlink_material_v1", { p_project_id: scope.projectId,
    p_expected_actor_id: scope.userId, p_case_id: linked.caseId, p_link_id: linked.id });
});

it("requires both the destination and original permissions before releasing the original bytes", async () => {
  const { scope, original, linked, rpc, client, download } = await materialExample();
  const api = createStaffWorkflowFilesApi(client, scope, () => true);
  expect(await (await api.download(linked.caseId, linked)).text()).toBe("합성 시험 자료");
  expect(download).toHaveBeenCalledWith([scope.projectId, original.caseId, original.id].join("/"));
  expect(rpc.mock.calls.map(([,args]) => args.p_case_id)).toEqual([linked.caseId,original.caseId,linked.caseId,original.caseId]);

  rpc.mockResolvedValueOnce({ data: [linked] }).mockResolvedValueOnce({ data: [] });
  await expect(api.download(linked.caseId, linked)).rejects.toMatchObject({ code: "access" });
  expect(download).toHaveBeenCalledTimes(1);

  rpc.mockResolvedValueOnce({ data: [linked] }).mockResolvedValueOnce({ data: [original] }).mockResolvedValueOnce({ data: [] });
  await expect(api.download(linked.caseId, linked)).rejects.toMatchObject({ code: "access" });
  expect(download).toHaveBeenCalledTimes(2);
});

it("rejects inconsistent reference identities and discards a library response after an account switch", async () => {
  const { scope, original, linked, pages, rpc, client, download } = await materialExample();
  let active = true;
  const api = createStaffWorkflowFilesApi(client, scope, () => active);
  rpc.mockResolvedValueOnce({ data: { ...linked, originalFileId: crypto.randomUUID() } });
  await expect(api.linkMaterial(linked.caseId, "settle", "review", original.caseId, original.id)).rejects.toMatchObject({ code: "unavailable" });
  await expect(api.download(linked.caseId, { ...linked, originalCaseId: undefined })).rejects.toMatchObject({ code: "unavailable" });
  expect(download).not.toHaveBeenCalled();
  rpc.mockImplementationOnce(async () => { active = false; return { data: pages }; });
  await expect(api.searchMaterials()).rejects.toMatchObject({ code: "access" });
});

it("rechecks the selected execution and original after downloading a reference, including when the execution was reassigned in flight", async () => {
  const { scope, original, linked, client, rpc, download } = await materialExample();
  const row = { file: original, caseTitle: "이번 달", sourceTitle: "지난달",
    stepTitle: null, dotTitle: null, usedAt: original.uploadedAt, isDefault: true, canSetDefault: false };
  let visible = true;
  rpc.mockImplementation(async name => {
    if (name === "portal_staff_workflow_map_files_v1") return { data: { items: visible ? [row] : [], hasMore:false } };
    if (name === "portal_staff_workflow_file_list_v1") return { data:[original] };
    throw new Error(name);
  });
  const api = createStaffWorkflowFilesApi(client, scope, () => true);
  expect(await api.listReferenceFiles(linked.caseId)).toEqual([row]);
  expect(await api.downloadReference(linked.caseId,original)).toBeInstanceOf(Blob);
  expect(rpc).toHaveBeenCalledWith("portal_staff_workflow_map_files_v1", { p_project_id:scope.projectId,
    p_expected_actor_id:scope.userId, p_context:{caseId:linked.caseId,referencesOnly:true},p_offset:0,
    p_source_case_id:original.caseId, p_file_id:original.id });
  download.mockImplementationOnce(async () => { visible=false; return { data: new Blob(["합성 시험 자료"]) }; });
  await expect(api.downloadReference(linked.caseId,original)).rejects.toMatchObject({ code: "access" });
});
