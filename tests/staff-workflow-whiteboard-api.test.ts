import { afterEach, expect, it, vi } from "vitest";
import { createStaffWorkflowMapApi } from "../src/staff-workflow-map-api";
import { parseStaffWorkflowFile } from "../src/staff-workflow-files-api";
import type { WorkflowMapCase } from "../src/staff-workflow-map";
import { parseRegistrationSource, validWorkflowMapNodeId } from "../src/staff-workflow-whiteboard";

const scope = { projectId: crypto.randomUUID(), userId: crypto.randomUUID() };
const source = crypto.randomUUID(), duty = "duty:" + source, stage = duty + "/stage:inspect", dot = stage + "/dot:photo";
const caseA = { id: source, revision: 8 } as WorkflowMapCase;
const caseB = { id: crypto.randomUUID(), revision: 2 } as WorkflowMapCase;
afterEach(() => vi.unstubAllGlobals());

it("retains distinct hierarchy, positional checklist and occurrence IDs, even with identical labels", () => {
  for (const id of [duty, stage, dot, duty + "/child:12", duty + "/child:12/date:2028-02-29", duty + "/date:2026-12-03"])
    expect(validWorkflowMapNodeId(id)).toBe(true);
  for (const id of [stage + "/date:2026-12-03", duty + "/child:00", duty + "/date:2026-02-29", stage + "/dot:", "duty:unknown"])
    expect(validWorkflowMapNodeId(id)).toBe(false);
  const origin = { nodeId: dot, sourceDutyId: source, period: "week", anchorOn: "2026-12-03" };
  expect(parseRegistrationSource(origin, () => { throw Error(); })).toEqual(origin);
  expect(() => parseRegistrationSource({ ...origin, sourceDutyId: crypto.randomUUID() }, () => { throw Error(); })).toThrow();
});

it("saves only a position patch and revision, and reads the shared state through the batched map", async () => {
  const state = { rootDutyId: source, title: "검수", revision: 2, canEdit: true, positions: [{ nodeId: dot, x: -25.5, y: 81 }] };
  const call = vi.fn().mockResolvedValueOnce(state)
    .mockResolvedValueOnce({ cases: [], links: [], whiteboards: [state], relatedBands: [] });
  const api = createStaffWorkflowMapApi(scope, call);
  expect(await api.saveWhiteboard(source, 1, { positions: state.positions })).toEqual(state);
  expect(call.mock.calls[0][1]).toMatchObject({ p_root_duty_id: source, p_expected_revision: 1, p_patch: { positions: state.positions } });
  expect((await api.read()).whiteboards).toEqual([state]);
  await expect(api.saveWhiteboard(source, 1, { positions: [{ nodeId: dot, x: Infinity, y: 0 }] })).rejects.toThrow();
  await expect(api.saveWhiteboard(source, 1, { positions: [{ nodeId: duty + "/child:2", x: 10, y: 20 }] })).rejects.toThrow("최신 캘린더");
  expect(call).toHaveBeenCalledTimes(2);
});

it("replays a lost response for the same selection and accounts for every selected record once", async () => {
  const stored = new Map<string, string>();
  vi.stubGlobal("window", { sessionStorage: { getItem: (k: string) => stored.get(k), setItem: (k: string, v: string) => stored.set(k,v),
    removeItem: (k: string) => stored.delete(k) } });
  const result = { created: [{ nodeId: stage, dutyId: crypto.randomUUID() }], covered: [{ nodeId: dot, byNodeId: stage }],
    startOn: "2026-11-30", dueOn: "2026-12-06" };
  const call = vi.fn().mockRejectedValueOnce(Error("lost response")).mockResolvedValueOnce(result)
    .mockResolvedValueOnce({ ...result, covered: [] });
  const api = createStaffWorkflowMapApi(scope, call);
  await expect(api.register([dot, stage], "week", "2026-12-03")).rejects.toThrow();
  expect(await api.register([stage, dot, stage], "week", "2026-12-03")).toEqual(result);
  expect(call.mock.calls[1]).toEqual(call.mock.calls[0]);
  await expect(api.register([stage, dot], "week", "2026-12-03")).rejects.toThrow();
  await expect(api.register([duty + "/child:2"], "week", "2026-12-03")).rejects.toThrow("새로고침");
  await expect(api.register([stage], "week", "2200-12-31")).rejects.toThrow("날짜와 기간");
  expect(call).toHaveBeenCalledTimes(3);
});

it("sends both case revisions for evidence links and prevents edits to a deleted and recreated pair", async () => {
  const link = { id: crypto.randomUUID(), revision: 3, canEdit: true, fileIds: [],
    sourceCaseId: source, targetCaseId: caseB.id };
  const call = vi.fn().mockResolvedValue({ id: link.id });
  const api = createStaffWorkflowMapApi(scope, call);
  const file = crypto.randomUUID();
  await api.saveRelatedBand(caseA, caseB, [file,file], link);
  expect(call.mock.calls[0][1]).toMatchObject({ p_source_revision: 8, p_target_revision: 2, p_link_id: link.id, p_link_revision: 3,
    p_file_ids: [file], p_remove: false });
  await api.removeRelatedBand(link);
  expect(call.mock.calls[1][1]).toMatchObject({ p_source_revision: null, p_target_revision: null, p_link_id: link.id, p_link_revision: 3, p_remove: true });
});

it("accepts related-band material references only with exact case-level scope and without forwarding rights", () => {
  const row = { id: crypto.randomUUID(), caseId: caseB.id, kind: "material", stepKey: null, dotKey: null,
    relatedBandId: crypto.randomUUID(), originalFileId: crypto.randomUUID(), originalCaseId: source, canShareOriginal: false,
    name: "확인.txt", mime: "text/plain", size: 5, sha256: "a".repeat(64), uploadedAt: "2026-12-03T08:00:00Z", uploaderName: "등록자" };
  expect(parseStaffWorkflowFile(row, row.caseId)).toEqual(row);
  for (const altered of [{ ...row, originalFileId: undefined }, { ...row, canShareOriginal: true }, { ...row, stepKey: "foo" }])
    expect(() => parseStaffWorkflowFile(altered, row.caseId)).toThrow();
});

it("fetches map metadata, requests only visible saved roots and sends just one changed card on a drag", async () => {
  const head = {rootDutyId:source, title:"검수", revision:4, canEdit:true};
  const p = {nodeId:dot, x:16, y:89};
  const call = vi.fn().mockResolvedValueOnce({cases:[],links:[],whiteboards:[head]})
    .mockResolvedValueOnce({boards:[{rootDutyId:source,revision:4,positions:[p]}]})
    .mockResolvedValueOnce({...head,revision:5,replayed:false});
  const api = createStaffWorkflowMapApi(scope, call);
  expect((await api.overview()).whiteboards).toEqual([{...head,positions:[]}]);
  expect(await api.loadPositions([])).toEqual([]);
  expect((await api.loadPositions([source,source]))[0].positions).toEqual([p]);
  const patch = {positions:[{...p,x:77}]};
  expect(await api.saveWhiteboardPatch(source,4,patch)).toMatchObject({revision:5,positions:[],replayed:false});
  expect(call.mock.calls.map(([name])=>name)).toEqual(["portal_staff_workflow_map_v2","portal_staff_workflow_map_positions_v1",
    "portal_staff_workflow_whiteboard_save_v2"]);
  expect(call.mock.calls[1][1]).toEqual({p_root_ids:[source]});
  expect(call.mock.calls[2][1].p_patch).toEqual(patch);
  call.mockResolvedValueOnce({boards:[{rootDutyId:caseB.id,revision:4,positions:[]}]});
  await expect(api.loadPositions([source])).rejects.toThrow();
});
