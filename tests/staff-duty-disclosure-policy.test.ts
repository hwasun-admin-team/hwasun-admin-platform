import { test } from "vitest";
import assert from "node:assert/strict";
import { approveRequest, mayReadSharedItem, projectSharedStages, replaceRepresentative, startScopedSharing, type Duty } from "../src/staff-duty-disclosure-policy";

const old: Duty = { id:"duty", mode:"legacy", creatorId:"creator", originalPrimaryId:"lead",
  stages:[{id:"prep",title:"준비",status:"진행 중"},{id:"result",title:"내부 결재",status:"진행 전"}],
  items:[{id:"visible",stageId:"prep",kind:"dot",title:"증빙 취합"},
    {id:"withheld",stageId:"prep",kind:"dot",title:"내부 정산표 대조"},
    {id:"hidden-file",stageId:"prep",kind:"file",title:"비공개 문서.pdf",parentDotId:"visible"},
    {id:"nested-file",stageId:"prep",kind:"file",title:"내부 이체.pdf",parentDotId:"withheld"},
    {id:"external",stageId:"prep",kind:"file",title:"다른 팀 자료.pdf"},
    {id:"final",stageId:"result",kind:"file",title:"정산 결재안.pdf"}],
  shares:[], grants:[] };
const active = (id: string) => id !== "removed";
const permissions = {activeMember:active, canReleaseItem:(id:string)=>id!=="external"};
const shares = [{recipientId:"edu",stageIds:["prep"],itemIds:["visible"]}];
const scoped = startScopedSharing(old,shares,"share-settings",active);
const request = {actorId:"lead",recipientId:"edu",stageId:"prep",choice:"selection" as const,itemIds:["hidden-file"],now:10};
const grant = approveRequest(scoped,request,active,permissions.canReleaseItem);

test("existing shares stay unchanged unless explicitly saved",()=>{
  assert.equal(startScopedSharing(old,shares,"task-edit",active),old);
  assert.deepEqual(projectSharedStages(old,"edu",10,permissions),{mode:"legacy"});
  assert.equal(scoped.representativeId,"lead");
  assert.equal(old.mode,"legacy");
});
test("existing unclear primary is not replaced by guessing on an active account",()=>{
  assert.throws(()=>startScopedSharing({...old,originalPrimaryId:"removed"},shares,"share-settings",active));
  assert.equal(startScopedSharing({...old,originalPrimaryId:undefined},shares,"share-settings",active).representativeId,"creator");
});
test("co-assignment does not grant approval and changing a representative requires management permission",()=>{
  assert.throws(()=>approveRequest(scoped,{...request,actorId:"peer"},active,permissions.canReleaseItem));
  assert.throws(()=>replaceRepresentative(scoped,"peer",false,active));
  const next = replaceRepresentative(scoped,"peer",true,active);
  assert.throws(()=>approveRequest(next,request,active,permissions.canReleaseItem));
  assert.doesNotThrow(()=>approveRequest(next,{...request,actorId:"peer"},active,permissions.canReleaseItem));
});
test("the response includes stage progress but none of the hidden titles or ids",()=>{
  const json=JSON.stringify(projectSharedStages(scoped,"edu",10,permissions));
  assert.match(json,/진행 중/);
  assert.match(json,/공개 요청이 필요합니다/);
  for(const s of ["withheld","hidden-file","내부 이체","내부 결재","정산 결재안"]) assert.ok(!json.includes(s),s);
  assert.equal(mayReadSharedItem(scoped,"edu","nested-file",10,permissions),false);
});
test("selection opens only the named attachment, for only the requester",()=>{
  const next={...scoped,grants:[grant]};
  assert.equal(mayReadSharedItem(next,"edu","hidden-file",10,permissions),true);
  assert.equal(mayReadSharedItem(next,"peer","hidden-file",10,permissions),false);
  assert.equal(mayReadSharedItem(next,"edu","final",10,permissions),false);
});
test("stage approval snapshots only authorized items and excludes later items",()=>{
  const group=approveRequest(scoped,{...request,choice:"stage"},active,permissions.canReleaseItem);
  const next: Duty={...scoped,grants:[group],items:[...scoped.items,{id:"new",stageId:"prep",kind:"file",title:"새 문서"}]};
  assert.equal(mayReadSharedItem(next,"edu","withheld",10,permissions),true);
  for(const id of ["external","final","new"]) assert.equal(mayReadSharedItem(next,"edu",id,10,permissions),false,id);
});
test("expiry, revocation, and removal block later online access",()=>{
  const next={...scoped,grants:[grant]};
  assert.equal(grant.expiresAt,10+7*86_400_000);
  assert.equal(mayReadSharedItem(next,"edu","hidden-file",grant.expiresAt-1,permissions),true);
  assert.equal(mayReadSharedItem(next,"edu","hidden-file",grant.expiresAt,permissions),false);
  assert.equal(mayReadSharedItem({...next,grants:[{...grant,revokedAt:10}]},"edu","hidden-file",10,permissions),false);
  assert.equal(mayReadSharedItem(next,"edu","hidden-file",10,{...permissions,activeMember:()=>false}),false);
});
test("selection denies a stale or unauthorized item instead of quietly broadening access",()=>{
  for(const id of ["external","final","removed"]) assert.throws(()=>approveRequest(scoped,{...request,itemIds:[id]},active,permissions.canReleaseItem));
});

test("removing a participant or stage cannot reactivate a previously approved grant when re-added", () => {
  const approved = { ...scoped, grants: [grant] };
  for (const changedShares of [[], [{ ...shares[0], stageIds: [], itemIds: [] }]]) {
    const removed = startScopedSharing(approved, changedShares, "share-settings", active);
    assert.equal(mayReadSharedItem(removed, "edu", "hidden-file", 10, permissions), false);
    const readded = startScopedSharing(removed, shares, "share-settings", active);
    assert.equal(readded.grants.length, 1); // audit record kept
    assert.equal(readded.grants[0].invalidatedBySettings, true);
    assert.equal(mayReadSharedItem(readded, "edu", "hidden-file", 10, permissions), false);
  }
  const unchanged = startScopedSharing(approved, shares, "share-settings", active);
  assert.equal(mayReadSharedItem(unchanged, "edu", "hidden-file", 10, permissions), true);
});

test("moving a base-shared item to another stage does not carry the visibility along", () => {
  const both = startScopedSharing(old, [{ ...shares[0], stageIds: ["prep", "result"] }], "share-settings", active);
  assert.equal(mayReadSharedItem(both, "edu", "visible", 10, permissions), true);
  const moved = { ...both, items: both.items.map(item => item.id === "visible" ? { ...item, stageId: "result" } : item) };
  assert.equal(mayReadSharedItem(moved, "edu", "visible", 10, permissions), false);
  const newlySaved = startScopedSharing(moved, [{ ...shares[0], stageIds: ["prep", "result"] }], "share-settings", active);
  assert.equal(mayReadSharedItem(newlySaved, "edu", "visible", 10, permissions), true);
});

test("invalid settings are rejected rather than guessing the intended permissions", () => {
  for (const invalid of [
    [{ ...shares[0], stageIds: ["missing"] }],
    [{ ...shares[0], itemIds: ["final"] }],
    [{ ...shares[0], recipientId: "removed" }],
    [...shares, ...shares],
  ]) assert.throws(() => startScopedSharing(old, invalid, "share-settings", active));
  assert.equal(mayReadSharedItem(scoped, "edu", "visible", -1, permissions), false);
});
