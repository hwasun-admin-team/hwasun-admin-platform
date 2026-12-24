import { useEffect, useSyncExternalStore } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { HelpPopupScope } from "./staff-help-popup-preference";
import { seoulToday } from "./directory-presentation";
import type { WorkReceiptAction } from "./work-receipt-panel";

export type Receipt = {
  kind: "dot" | "stage" | "shared" | "offer";
  id: string; date: string | null; recipientId: string; requesterId: string;
  recipientName: string; requesterName: string; title: string;
  stageName: string | null; parentTitle: string | null;
  dueAt?:string|null;
  startDate: string | null; dueDate: string | null;
  parentStartDate?: string | null; parentDueDate?: string | null;
  stageState?: "requested" | "answered" | "resolved" | null;
  seenAt: string | null; decision: string | null; decidedAt: string | null; remindAt: string | null;
  revision: number; turnAt:string; canRespond: boolean; canNudge: boolean; canDefer: boolean; done: boolean;
  alert: "decision" | "unseen" | "nudge" | "overdue" | "offer" | "changed" | "difficulty" | "question" | "reply" | null;
  difficultyAt?:string|null; lastMessageAt?:string|null; canMessage?:boolean; canViewThread?:boolean;
  alertAt: string | null;
};

export type RequestTopic = "question" | "extend" | "transfer";
export type DotMessage = {
  topic?:RequestTopic;
  id:string; body:string; authorId:string; authorName:string; sentAt:string; kind:"question"|"reply";
};
export type InboxReceipt = Receipt & {
  requestPreview?:string|null; requestBody?:string|null; section?:string|null; canHandoff?:boolean; canExtend?:boolean; daily?:boolean; completedAt?:string|null;
};
export type WorkInboxPage = {rows:InboxReceipt[];fromDate:string;toDate:string;nextDate:string|null};
type ChatCommand = {op:"message"; topic?:RequestTopic; body:string; messageId:string} | {op:"beginDifficulty"};
const targetFields=(r:Receipt)=>({kind:r.kind,id:r.id,date:r.date,recipientId:r.recipientId,
  expectedRevision:r.revision,expectedTurnAt:r.turnAt});

const listeners = new Set<() => void>();
export function subscribeWorkReceipts(fn: () => void) {
  listeners.add(fn);
  return () => {listeners.delete(fn);};
}
const publish = () => listeners.forEach(fn => fn());
const empty: Receipt[] = [];
const labels: Record<string,string> = {
  start:"지금 할래요", working:"이미 진행 중", planning:"일정 계획 중", priority:"우선순위 조율 중",
  hold:"보류", extend:"일정 변경 요청", transfer:"인계 요청", question:"질문 보냄",
};
export const receiptStatus = (r:Receipt) => r.done ? (r.kind==="shared" ? "담당 완료" : r.kind!=="stage" ? "완료"
  : r.stageState==="answered" ? "답변 제출" : r.stageState==="resolved" ? "확인 완료" : "요청 종료") : r.kind!=="dot"&&r.decision==="extend"?"일정 변경 제안":r.kind!=="dot"&&r.decision==="transfer"?"인계 제안":r.decision ? labels[r.decision] || "확인함"
  : r.seenAt ? r.kind==="offer" ? "확인 · 수락 대기" : "봤어요" : "미확인";
export const receiptKey = (r:Receipt) => [r.kind,r.id,r.date,r.recipientId,r.turnAt].join(":");
export function matchesReceipt(r:Receipt,kind:Receipt["kind"],id:string,date?:string|null,recipient?:string|null) {
  return r.kind===kind && r.id===id && (!recipient || r.recipientId===recipient)
    && (date===undefined || r.date===date);
}

type Session = ReturnType<typeof createSession>;
let current: Session | undefined;
const snapshot = () => current?.rows() ?? empty;
export const getWorkReceipt = (kind:Receipt["kind"],id:string,date?:string|null,recipient?:string|null) =>
  snapshot().find(row=>matchesReceipt(row,kind,id,date,recipient));
export function useWorkReceipts(date?:string|null) {
  const rows = useSyncExternalStore(subscribeWorkReceipts, snapshot, () => empty);
  const session = current;
  useEffect(()=> date && session ? session.watch(date) : undefined,[date,session]);
  return rows;
}
export const receiptAlerts = () => current?.alerts() ?? empty;
export const alertKey = (r:Receipt) => [receiptKey(r),r.alert,r.alertAt].join(":");
export function acknowledgeReceiptAlert(r:Receipt) { current?.acknowledge(r); }
export function refreshWorkReceipts(){ current?.refresh(); }
export const inboxIdentity=()=>current?.identity;
export const currentWorkAssignee=()=>current?.userId;
export const readWorkInbox=async(date?:string)=>{
  if(!current)throw new Error("먼저 로그인해 주세요.");
  return current.inbox(date);
};
export function bindWorkReceipts(client:SupabaseClient, scope:HelpPopupScope, active:()=>boolean) {
  const session = createSession(client,scope,active);
  current=session;
  publish();
  return () => { if(current===session){ current=undefined;publish(); } };
}
function createSession(client:SupabaseClient, scope:HelpPopupScope, active:()=>boolean) {
  let visible:Receipt[] = [], warnings:Receipt[] = [], epoch=0, fetching=false, queued=false;
  const watched = new Map<string,number>();
  const pending = new Set<string>();
  const starting = new Map<string, Promise<void>>();
  const memoryKey = "hwasun.receipt.alerts.v1:"+scope.projectId+":"+scope.userId;
  let read:string[]=[];
  try {
    const saved=JSON.parse(localStorage.getItem(memoryKey) || "[]");
    if(Array.isArray(saved))read=saved.filter(x=>typeof x==="string").slice(-200);
  }catch { /* memory only */ }
  const valid=()=>current===session && active();
  function notify(){
    warnings=visible.filter(r=>r.alert && r.alertAt && !r.done && !read.includes(alertKey(r)))
      .sort((a,b)=>Date.parse(b.alertAt!)-Date.parse(a.alertAt!));
    publish();
  }
  function acknowledge(row:Receipt) {
    if(!valid()||!row.alertAt||!warnings.some(r=>alertKey(row)===alertKey(r)))return;
    read=[...read.slice(-199),alertKey(row)];
    try { localStorage.setItem(memoryKey,JSON.stringify(read)); } catch { /* memory only */ }
    notify();
  }
  async function rpc(command:Record<string,unknown>) {
    const {data,error}=await client.rpc("portal_staff_work_receipts_v1",{
      p_project_id:scope.projectId,p_actor_id:scope.userId,p_command:command,
    });
    if(!valid()||error||!Array.isArray(data?.rows)) throw new Error("상태가 바뀌었거나 저장하지 못했습니다. 최신 내용을 확인하고 다시 시도해 주세요.");
    return data.rows as Receipt[];
  }
  async function refresh() {
    if(!valid())return;
    if(fetching){queued=true;return;}
    const version=epoch;
    fetching=true;
    try {
      const dates=[...watched.keys()].filter(x=>x!==seoulToday());
      const [base,...days]=await Promise.all([rpc({op:"list"}),...dates.map(date=>rpc({op:"list",date}))]);
      if(!valid()||epoch!==version)return;
      const map=new Map(base.map(r=>[receiptKey(r),r]));
      days.forEach((rows,i)=>rows.forEach(r=>{
        if(r.date===dates[i]&&!map.has(receiptKey(r)))map.set(receiptKey(r),r);
      }));
      const next=[...map.values()];
      if(JSON.stringify(visible)!==JSON.stringify(next)){visible=next;notify();}
    } catch {
      // Never retain another user's receipt or show stale actions after loss of visibility.
      if(valid()&&epoch===version&&visible.length){ visible=[];notify(); }
    } finally {
      fetching=false;
      if(queued && valid()){queued=false;void refresh();}
    }
  }
  function watch(date:string) {
    const n=watched.get(date)??0;
    watched.set(date,n+1);
    if(!n&&date!==seoulToday())void refresh();
    return ()=>{const count=watched.get(date)??0;if(count<=1)watched.delete(date);else watched.set(date,count-1);};
  }
  async function thread(r:Receipt):Promise<DotMessage[]> {
    const key=receiptKey(r);
    const allowed=()=>valid() && visible.some(x=>receiptKey(x)===key && x.canViewThread);
    if(!allowed())throw new Error("이 대화를 볼 권한이 없습니다.");
    const {data,error}=await client.rpc("portal_staff_work_receipts_v1", {
      p_project_id:scope.projectId,p_actor_id:scope.userId,p_command:{op:"thread",...targetFields(r)},
    });
    if(error||!allowed()||!Array.isArray(data?.messages))throw new Error("대화를 불러오지 못했습니다.");
    return data.messages;
  }
  function begin(row:Receipt) {
    const key=receiptKey(row);
    const prior=starting.get(key);
    if(prior)return prior;
    const task=write(row,{op:"beginDifficulty"}).finally(()=>starting.delete(key));
    starting.set(key,task);
    return task;
  }
  async function write(row:Receipt,action:WorkReceiptAction|"nudge"|ChatCommand,revisitAt?:string) {
    const k=receiptKey(row);
    const nudge=action==="nudge";
    const sending=typeof action==="object" && action.op==="message";
    const before=starting.get(k);
    if(before)await before.catch(()=>undefined);
    const live=visible.find(r=>receiptKey(r)===k);
    if(!valid()||!live||live.revision!==row.revision||pending.has(k)||live.done||!(sending?live.canMessage:nudge?live.canNudge:live.canRespond)){
      throw new Error("이미 변경된 업무입니다. 상태를 다시 확인해 주세요.");
    }
    pending.add(k);
    try {
      const rows=await rpc(typeof action==="object"?{...action,...targetFields(row)}:
        {op:nudge?"nudge":"respond",...targetFields(row),
        ...(revisitAt && (action==="planning"||action==="priority") ? {revisitAt} : {}),
        ...(action==="tomorrow"||action==="3h"?{delay:action}:action==="seen"||nudge?{}:{decision:action})});
      if(!valid())return;
      ++epoch;
      const updated=rows.find(r=>receiptKey(r)===k);
      visible=updated?visible.map(r=>receiptKey(r)===k?updated:r):visible.filter(r=>receiptKey(r)!==k);
      notify();
    } finally {
      pending.delete(k);
      if(valid())void refresh();
    }
  }
  async function inbox(date?:string):Promise<WorkInboxPage>{
    if(!valid())throw new Error("현재 업무를 열 수 없습니다.");
    const {data,error}=await client.rpc("portal_staff_work_receipts_v1",{
      p_project_id:scope.projectId,p_actor_id:scope.userId,p_command:date?{op:"inbox",date}:{op:"inbox"},
    });
    if(!valid()||error||!Array.isArray(data?.rows)||!data.fromDate||!data.toDate)throw new Error("업무 목록을 불러오지 못했습니다.");
    return {...data,rows:(data.rows as InboxReceipt[]).filter(r=>r.recipientId===scope.userId)};
  }
  const session={userId:scope.userId,inbox,rows:():Receipt[]=>valid()?visible:empty, alerts:():Receipt[]=>valid()?warnings:empty,
    identity:scope.projectId+":"+scope.userId,watch,acknowledge,refresh,write,thread,begin};
  return session;
}
function write(row:Receipt,action:WorkReceiptAction|"nudge",revisitAt?:string){
  if(!current) return Promise.reject(new Error("업무 권한을 다시 확인해 주세요."));
  return current.write(row,action,revisitAt);
}
export const respondToWork=(row:Receipt, action:WorkReceiptAction,revisitAt?:string)=>write(row,action,revisitAt);
export const nudgeWork=(row:Receipt)=>write(row,"nudge");
const expired=()=>Promise.reject(new Error("현재 업무를 다시 열어 주세요."));
export const dotTurnKey=(r:Receipt)=>(current?.identity??"")+":"+receiptKey(r);
export const beginDifficulty=(r:Receipt)=>current?.begin(r)??expired();
export const dotThread=(r:Receipt):Promise<DotMessage[]>=>current?.thread(r)??expired();
export const sendDotMessage=(r:Receipt,body:string,messageId:string,topic?:RequestTopic)=>current?.write(r,{
  op:"message",body,messageId,...(topic && (r.kind==="shared"||r.kind==="stage") && r.recipientId===current.userId?{topic}:{}),
})??expired();
