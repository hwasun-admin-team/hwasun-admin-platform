import {it,expect} from "vitest";
import {academicPreview,institutionCalendarBadge,parseInstitutionEvents} from "../src/institution-calendar";
it("keeps academic draft provenance separate and does not write or promote it",()=>{
 const data={schema:1,revision:1,notes:{},teachingDays:{},events:[{id:"synthetic",start:"2026-12-10",end:"2026-12-10",text:"합성 초안",category:"event",academic:true,color:"#fff3a5"}]};
 const entries=academicPreview({getItem:()=>JSON.stringify(data)});
 expect(entries).toMatchObject([{id:"draft:synthetic",title:"합성 초안",source:"draft",revision:0,kind:"event",academicCategory:"event"}]);
 expect(()=>parseInstitutionEvents({projectId:"p",actorId:"u",canManage:false,events:entries},"p","u")).toThrow();
 expect(()=>parseInstitutionEvents({projectId:"other",actorId:"u",canManage:false,events:[]},"p","u")).toThrow();
});

it.each([
  ["외부 수업 종료 예정일", "수업"],
  ["겨울 방학 시작", "수업"],
  ["간식 제공 시작", "식사"],
  ["급식 종료", "식사"],
  ["보호자 간담회", "행사"],
  ["소방안전교육", "행사"],
  ["교재교구 구입", "일반 계획"],
])("labels the draft schedule %s as %s", (title, label) => {
  expect(institutionCalendarBadge({ source: "draft", kind: "other", academicCategory: "plan", title }).label).toBe(label);
});