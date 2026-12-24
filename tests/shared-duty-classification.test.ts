import { expect, it } from "vitest";
import { boardQuickId, railBoardTemplates } from "../src/shared-duty-board-defaults";
import { registrationCatalog } from "../src/shared-duty-classification";
import { availableEntrySuggestions } from "../src/shared-duty-entry-hierarchy";
import type { SharedDutyTemplate } from "../src/shared-staff-duty";
import type { SharedDuty } from "../src/shared-staff-duty-api";
import type { WorkflowProcedureTemplate } from "../src/staff-workflow-model";

const actor = "me";
const education = { id:"education", title:"교육운영", menuKey:"education" };
const finance = { id:"finance", title:"예산·회계", menuKey:"finance" };
const alias = { id:"finance-custom", title:"결산 관리", menuKey:"finance" };
const custom = { id:"office", title:"방학 중 준비", menuKey:null };
const domains = [alias,custom,education];
const common = (id:string, section=education):SharedDutyTemplate => ({
  id, title:"분류 "+id, domainKey:section.id, roleId:null, assigned:false,
  structure:{section:section.title,workType:null,checklist:[]},
});
const own = {...common("own"),assigned:true,roleId:"educator"};
const other = {...common("other"),roleId:"education-lead"};
const procedure = (id:string, extra:Partial<WorkflowProcedureTemplate>={}):WorkflowProcedureTemplate => ({
  id,domainKey:education.id,section:education.title,middleTitle:"절차 "+id,revision:1,category:"general",steps:[],...extra,
});
function task(id:string, source?:string, extra:Partial<SharedDuty>={}):SharedDuty {
  return { id,title:"기록 "+id,assigneeId:actor,assigneeName:"직원",assignedByName:"직원",
    assignedAt:"2027-03-20T09:00:00+09:00",visibility:"private",dueOn:null,completedAt:null,completedByName:null,
    structure:{section:education.title,workType:null,checklist:[]},
    ...(source ? {boardSource:{taskId:source,itemId:null}} : {}), ...extra };
}
type Input = Parameters<typeof registrationCatalog>[0];
function catalog(options:Partial<Input>={}) {
  return registrationCatalog({
    domains,canonical:[finance,education],menus:["education"],manager:false,actor,today:"2027-03-31",
    sections:new Map(),middle:new Map(),board:[],procedures:[],tasks:[],...options,
  });
}

it("applies both the verified role and menu rules, including renamed domains and personal aliases",()=>{
  const board=railBoardTemplates([other,own,common("open"),common("budget",alias),common("reassigned")],[
    {actorId:actor,own:true,taskId:"budget",itemId:null,domainId:education.id,title:"이름 변경"},
    {actorId:actor,own:true,taskId:"reassigned",itemId:null,domainId:alias.id},
  ],domains);
  const staff=catalog({board});
  expect(staff.parents.map(row=>row.id)).toEqual(["own","open"]);
  expect(staff.names).toEqual([education.title,custom.title,"기타"]);
  expect(staff.allows("  예산·회계  ")).toBe(false);
  expect(staff.allows(alias.title.normalize("NFD"))).toBe(false);
  expect(staff.allows("사용자 별칭",alias.id)).toBe(false);
  expect(staff.allows(custom.title,custom.id)).toBe(true);
  expect(catalog({board,manager:true}).parents.map(row=>row.id)).toEqual(["own","other","open"]);
  expect(catalog({board,manager:true,menus:["education","finance"]}).parents).toHaveLength(5);
});

it("keeps directly assigned work first, then ranks personal and collaborative usage by count and recency",()=>{
  const board=railBoardTemplates([common("old"),common("recent"),common("frequent"),own]);
  const tasks=[
    task("old-1","old"),task("recent-1","recent",{assignedAt:"2027-03-21T11:30:00+09:00"}),
    task("personal","frequent"), task("shared","frequent",{assigneeId:"another",coAssignees:[{id:actor,name:"직원"}]}),
    task("other-private","old",{assigneeId:"another"}),task("viewer","old",{assigneeId:"another",visibility:"team"}),
  ];
  const options=catalog({board,tasks,manager:true});
  expect(options.parents.map(row=>row.id)).toEqual(["own","frequent","recent","old"]);
  expect(options.shortcuts.map(row=>row.value)).toEqual(["own","frequent","recent"]);
  expect(board.map(row=>row.id)).toEqual(["old","recent","frequent","own"]);
});

it("includes exactly 90 Seoul calendar days and does not recommend another staff member's private tasks",()=>{
  const board=railBoardTemplates(["early","first","last","tomorrow","private"].map(id=>common(id)));
  const options=catalog({board,manager:true,tasks:[
    task("1","early",{assignedAt:"2026-12-31T14:59:59.999Z"}),
    task("2","first",{assignedAt:"2026-12-31T15:00:00.000Z"}),
    task("3","last",{assignedAt:"2027-03-31T14:59:59.999Z"}),
    task("4","tomorrow",{assignedAt:"2027-03-31T15:00:00.000Z"}),
    task("5","private",{assigneeId:"another"}),
  ]});
  expect(options.shortcuts.map(row=>row.value)).toEqual(["last","first"]);
});

it("filters unauthorized and retired board links from procedures and matches standalone map labels without changing stored data",()=>{
  const linked=procedure("linked",{boardTaskId:own.id});
  const free=procedure("free",{middleTitle:"일정 ABC",boardTaskId:null});
  const tasks=[task("one"),task("two",other.id),task("three","removed")];
  const original=structuredClone(tasks);
  const options=catalog({board:railBoardTemplates([own,other]),tasks,
    middle:new Map([["one"," 일정 ＡＢＣ "],["two","일정 ABC"],["three","일정 ABC"]]),
    procedures:[linked,free,procedure("wrong-role",{boardTaskId:other.id}),procedure("removed",{boardTaskId:"removed"}),
      procedure("wrong-domain",{domainKey:alias.id}),procedure("wrong-label",{section:finance.title})],
  });
  expect(options.procedures).toEqual([linked,free]);
  expect(options.shortcuts).toEqual([
    {section:education.title,value:own.id,title:own.title},
    {section:education.title,value:"map:free",title:"일정 ABC"},
  ]);
  expect(tasks).toEqual(original);
});

it("uses the resolved section as a fallback shortcut without restoring hidden categories",()=>{
  const options=catalog({tasks:[task("old"),task("custom"),task("restricted")],
    sections:new Map([["custom",custom.title],["old",alias.title],["restricted",finance.title]])});
  expect(options.names[0]).toBe(custom.title);
  expect(options.shortcuts).toEqual([{section:custom.title,value:"",title:""}]);
});

const family:SharedDutyTemplate={...own,checklistSource:[{id:"hidden",title:"회계 서류"},{id:"ok",title:"수업 준비"}],
  structure:{...own.structure,checklist:[{title:"회계 서류",workType:null},{title:"수업 준비",workType:null}]}};
const sourceKey=(itemId:string|null)=>boardQuickId({taskId:family.id,itemId});

it("removes hidden children from parent suggestions without moving the retained child's identity or mutating the board",()=>{
  const board=railBoardTemplates([family],[{actorId:actor,own:true,taskId:family.id,itemId:"hidden",domainId:alias.id}],domains);
  const options=catalog({board});
  expect(options.byKey.has(sourceKey("hidden"))).toBe(false);
  expect(options.byKey.has(sourceKey("ok"))).toBe(true);
  const parent=options.byKey.get(sourceKey(null));
  expect(options.parents).toEqual([parent]);
  const suggestions=availableEntrySuggestions({section:education.title,templateId:family.id,middleTitle:family.title,
    workType:null,checklist:[]},parent);
  expect(suggestions.map(row=>[row.title,row.boardItemId])).toEqual([["수업 준비","ok"]]);
  expect(board[0].structure.checklist).toHaveLength(2);
  expect(board[0].checklistSource?.[0].id).toBe("hidden");
});

it("does not expose a child when its parent was moved into a hidden category by an override",()=>{
  const board=railBoardTemplates([family],[
    {actorId:actor,own:true,taskId:family.id,itemId:null,domainId:alias.id},
    {actorId:actor,own:true,taskId:family.id,itemId:"ok",domainId:education.id},
  ],domains);
  const options=catalog({board});
  expect(options.parents).toEqual([]);
  expect(options.entries).toEqual([]);
  expect(options.byKey.size).toBe(0);
  expect(options.shortcuts).toEqual([]);
});
