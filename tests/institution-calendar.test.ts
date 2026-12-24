import { mergeInstitutionEvents, type InstitutionEvent, saveCalendarEvent, readCalendar } from "../src/institution-calendar-data";
import type { SupabaseClient } from "@supabase/supabase-js";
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
const confirmed: InstitutionEvent = { id: "shared", title: "개강", source:"academic", start:"2026-12-01", end:"2026-12-01", revision:1, kind:"classStart" };
const leave: InstitutionEvent = { ...confirmed, id:"staff", source:"service", kind:"leave", title:"합성 교직원 · 연차" };
const scope = { userId:"user", projectId:"site" };

it("deduplicates confirmed dates against local drafts without conflating separate leave entries", () => {
  const drafts: InstitutionEvent[] = [{ ...confirmed, source:"draft", id:"draft:1", revision:0 }];
  const merged = mergeInstitutionEvents([confirmed,leave,{...leave,id:"second"}], drafts);
  expect(merged.map(e=>e.id).sort()).toEqual(["second","shared","staff"]);
  expect(drafts[0].source).toBe("draft");
});

it("omits private fields, rejects mismatched sources and does not allow editing leave", async () => {
  const value = {actorId:"user",projectId:"site",canManage:true,events:[{...leave, reason:"private", contact:"private"}]};
  expect(parseInstitutionEvents(value,"site","user").events).toEqual([leave]);
  expect(() => parseInstitutionEvents({...value,events:[{...leave,source:"academic"}]},"site","user")).toThrow();
  await expect(saveCalendarEvent({} as SupabaseClient,scope,()=>true,leave)).rejects.toThrow(/학사일정/);
});

it("drops an outstanding calendar response when the actor changes", async () => {
  let actor = "user";
  const client = {
    auth:{getUser: async () => ({data:{user:{id:actor}}})},
    rpc: async () => {
      actor = "another";
      return {data:{actorId:"user",projectId:"site",canManage:true,events:[leave]}};
    },
  } as unknown as SupabaseClient;
  await expect(readCalendar(client,scope,()=>true,"2026-12-01","2026-12-31")).rejects.toThrow(/계정/);
});
