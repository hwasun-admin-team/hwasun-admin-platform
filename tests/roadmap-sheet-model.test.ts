import {expect,test} from "vitest";
import {initialSheet,cleanSheet,isSnapshot,reconcileSheet,sheetProblem} from "../src/roadmap-sheet-model";

test("the initial guide is a stable unassigned proposal with action prompts",()=>{
  const base=initialSheet();
  expect(base).toEqual(initialSheet());
  expect(base.items).toHaveLength(12);
  expect(base.categories).toHaveLength(11);
  expect(base.items.every(row=>!row.assigneeId&&row.idea.includes("첫 단계")&&row.idea.includes("완료 기준"))).toBe(true);
  expect(sheetProblem(cleanSheet(base))).toBe("");
  expect(isSnapshot({document:base,revision:1,canEdit:true,people:[]})).toBe(true);
});
test("merges independent claims but flags a changed assignment on the same item",()=>{
  const base=initialSheet();
  const doc=structuredClone(base),other=structuredClone(base);
  doc.items[0].assigneeId="local";
  other.items[1].assigneeId="remote";
  const draft={base,doc,revision:1,selected:doc.items[0].id};
  const merged=reconcileSheet(draft,other);
  expect(merged.conflicts).toEqual([]);
  expect(merged.doc.items.slice(0,2).map(row=>row.assigneeId)).toEqual(["local","remote"]);
  other.items[0].assigneeId="remote";
  expect(reconcileSheet(draft,other).conflicts).toEqual([doc.items[0].title]);
  other.items.shift();
  expect(reconcileSheet(draft,other).conflicts).toEqual([doc.items[0].title]);
});
test("invalid category and due date cannot be saved",()=>{
  const doc=initialSheet();
  doc.items[0].dueOn="2027-02-29";
  expect(sheetProblem(doc)).toBeTruthy();
  doc.items[0].dueOn="";
  doc.categories.shift();
  expect(sheetProblem(doc)).toBeTruthy();
});
