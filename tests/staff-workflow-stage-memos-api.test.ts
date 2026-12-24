import { afterEach, expect, it, vi } from "vitest";
import { createStaffStageMemoApi, type WorkflowStageMemo } from "../src/staff-workflow-stage-memos-api";

const scope = { projectId: crypto.randomUUID(), userId: crypto.randomUUID() };
const caseId = crypto.randomUUID(), stepKey = "review";
const sample: WorkflowStageMemo = { id: crypto.randomUUID(), text: "다음 점검 확인", shared: true, mine: false,
  authorName: "담당자", createdAt: "2026-12-04T00:00:00Z", updatedAt: "2026-12-04T00:30:00Z", revision: 2 };
afterEach(() => vi.unstubAllGlobals());

it("limits calendar batches to 200 distinct cases and rejects foreign or duplicate excerpts", async () => {
  const row = { caseId, stepKey, shared: false, count: 2, title: "준비", excerpt: sample.text };
  const call = vi.fn().mockResolvedValueOnce({previews:[row]}).mockResolvedValueOnce({previews:[]})
    .mockResolvedValueOnce({previews:[row]}).mockResolvedValueOnce({previews:[row,row]})
    .mockResolvedValueOnce({previews:[{...row, excerpt:"가".repeat(97)}]});
  const api = createStaffStageMemoApi(scope,call);
  expect(await api.previews([])).toEqual(new Map());
  const ids = Array.from({length:200}, () => crypto.randomUUID());
  expect(await api.previews([caseId,caseId,...ids])).toEqual(new Map([[caseId,[row]]]));
  expect(call).toHaveBeenCalledTimes(2);
  expect(call.mock.calls[0][1].p_case_ids).toHaveLength(200);
  expect(call.mock.calls[1][1].p_case_ids).toEqual([ids[199]]);
  await expect(api.previews([ids[0]])).rejects.toThrow();
  await expect(api.previews([caseId])).rejects.toThrow();
  await expect(api.previews([caseId])).rejects.toThrow();
});

it("only renders an author's private memo or a shared row, and limits changes to the author", async () => {
  const call = vi.fn().mockResolvedValueOnce({memos:[sample]})
    .mockResolvedValueOnce({memos:[{...sample,shared:false}]}).mockResolvedValueOnce({memos:[sample,sample]});
  const api = createStaffStageMemoApi(scope,call);
  expect(await api.list(caseId,stepKey)).toEqual([sample]);
  await expect(api.list(caseId,stepKey)).rejects.toThrow();
  await expect(api.list(caseId,stepKey)).rejects.toThrow();
  await expect(api.save(caseId,stepKey,sample,sample.text,false)).rejects.toMatchObject({code:"access"});
  expect(call).toHaveBeenCalledTimes(3);
});

it("replays a lost save without putting private text in local storage and checks visibility changes against the current revision", async () => {
  const storage = new Map<string,string>();
  vi.stubGlobal("window",{sessionStorage:{
    getItem:(key:string)=>storage.get(key), setItem:(key:string,value:string)=>storage.set(key,value), removeItem:(key:string)=>storage.delete(key)
  }});
  const call = vi.fn().mockRejectedValueOnce(new Error("lost response"))
    .mockImplementation(async (_name,args)=>({id:args.p_id,revision:args.p_expected_revision+1}));
  const api = createStaffStageMemoApi(scope,call);
  const notify = vi.fn();
  const unsubscribe = api.subscribe(notify);
  await expect(api.save(caseId,stepKey,null,sample.text,false)).rejects.toThrow("lost response");
  expect(notify).not.toHaveBeenCalled();
  expect(storage.size).toBe(1);
  expect(JSON.stringify([...storage])).not.toContain(sample.text);
  await api.save(caseId,stepKey,null,sample.text,false);
  expect(notify).toHaveBeenCalledWith(caseId);
  unsubscribe();
  expect(call.mock.calls[1]).toEqual(call.mock.calls[0]);
  expect(call.mock.calls[1][1]).toMatchObject({p_case_id:caseId,p_step_key:stepKey,p_expected_revision:0,p_shared:false});
  expect(storage.size).toBe(0);
  await api.save(caseId,stepKey,{...sample,mine:true},sample.text,false);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(call.mock.calls[2][1]).toMatchObject({p_id:sample.id,p_text:sample.text,p_expected_revision:2,p_shared:false});
});
