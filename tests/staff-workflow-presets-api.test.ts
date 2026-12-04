import { afterEach, expect, it, vi } from "vitest";
import { createWorkMapPresetApi, registrationSelection, type WorkMapRegistrationItem } from "../src/staff-workflow-presets-api";
import type { SharedDuty } from "../src/shared-staff-duty-api";

const scope = {projectId:crypto.randomUUID(),userId:crypto.randomUUID()};
const dutyId = crypto.randomUUID(), id = crypto.randomUUID();
const first: WorkMapRegistrationItem = {dutyId,id:"duty:"+dutyId,title:"집행 요청"};
const child: WorkMapRegistrationItem = {dutyId,id:first.id+"/child:2",title:"검수",childIndex:2,presetDutyRevision:4};
const taskAt = (revision: number) => ({ id:dutyId,revision } as SharedDuty);
afterEach(() => vi.unstubAllGlobals());

it("uses accessible saved labels in their original order and binds only visible indexed children to a revision", async () => {
  const raw = {id,title:"월말",revision:3,items:[{nodeId:child.id,title:child.title},{nodeId:first.id,title:first.title}],
    nodeIds:[child.id,first.id],expectedDuties:{[dutyId]:4},unavailableCount:1};
  const call = vi.fn().mockResolvedValueOnce({presets:[raw]})
    .mockResolvedValueOnce({presets:[{...raw,nodeIds:[first.id,child.id]}]})
    .mockResolvedValueOnce({presets:[{...raw,expectedDuties:{}}]});
  const api = createWorkMapPresetApi(scope,call);
  expect(await api.list()).toEqual([{id,title:raw.title,revision:3,items:[child,first],unavailableCount:1}]);
  await expect(api.list()).rejects.toThrow();
  await expect(api.list()).rejects.toThrow();
});

it("compares stale positional children to the captured revision and registers offscreen authorized children with that revision", () => {
  expect(registrationSelection([child,first,child],[])).toEqual({
    nodeIds:[child.id,first.id],expectedDuties:{[dutyId]:4},stale:false
  });
  expect(registrationSelection([child],[taskAt(5)]).stale).toBe(true);
  expect(registrationSelection([{...child,presetDutyRevision:undefined}],[]).stale).toBe(true);
});

it("resubmits the same preset UUID and command after a lost create response without storing user data locally", async () => {
  const saved = new Map<string,string>();
  vi.stubGlobal("window",{sessionStorage:{
    setItem:(key:string,value:string)=>saved.set(key,value), getItem:(key:string)=>saved.get(key),removeItem:(key:string)=>saved.delete(key)
  }});
  const call = vi.fn().mockRejectedValueOnce(new Error("lost response")).mockImplementation(async (_name,args)=>({id:args.p_preset_id}));
  const api = createWorkMapPresetApi(scope,call);
  await expect(api.saveSelection(null,[child,first],[],"다음 주")).rejects.toThrow("lost response");
  const created = await api.saveSelection(null,[child,first],[],"다음 주");
  expect(call.mock.calls[1]).toEqual(call.mock.calls[0]);
  expect(call.mock.calls[1][1]).toMatchObject({p_request_id:created,p_preset_id:created,p_expected_revision:0,
    p_patch:{title:"다음 주",nodeIds:[child.id,first.id],expectedDuties:{[dutyId]:4}}});
  expect(saved.size).toBe(0);
  const row = {id:created,title:"다음 주",revision:1,items:[child,first],unavailableCount:0};
  await api.rename(row,"금요일");
  expect(call.mock.calls[2][1]).toMatchObject({p_preset_id:created,p_expected_revision:1,p_patch:{title:"금요일"}});
  await api.archive({...row,revision:2});
  expect(call.mock.calls[3][1]).toMatchObject({p_preset_id:created,p_expected_revision:2,p_patch:{archive:true}});
});
