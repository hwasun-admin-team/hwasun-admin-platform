import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { CalendarMemoScope } from "./shared-duty-calendar-memos";
import "./calendar-day-order.css";

export type DayItem = { key:string; title:string; done:boolean };
type Order = { revision:number; keys:string[] };
const encoder = new TextEncoder();

// Identity only, never a title or a snapshot of a revoked duty.
export function dayKey(project:string, actor:string, date:string, identity:string) {
  return bytesToHex(sha256(encoder.encode(JSON.stringify([project,actor,date,identity]))));
}

export function rankDay<T extends DayItem>(items:T[], keys:readonly string[]) {
  const rank = new Map(keys.map((key,i)=>[key,i]));
  return [...items].sort((a,b)=>Number(a.done)-Number(b.done)
    || (rank.get(a.key) ?? keys.length)-(rank.get(b.key) ?? keys.length));
}

// Replace only visible slots. Completed, temporarily hidden and filtered-out
// items retain their positions. A new task can immediately occupy any slot.
export function reorderDay(keys:readonly string[], visible:string[], from:number, to:number) {
  if (!visible[from] || !visible[to] || from===to || new Set(visible).size!==visible.length) return null;
  const newOrder=[...visible];
  newOrder.splice(to,0,...newOrder.splice(from,1));
  const previous=new Set(keys), shown=new Set(visible);
  let i=0;
  return [...keys,...visible.filter(key=>!previous.has(key))].map(key=>shown.has(key)?newOrder[i++]:key);
}

export function useDayOrder(scope:CalendarMemoScope|undefined, actor:string, date:string, busy:boolean) {
  const project=scope?.projectId, client=scope?.client;
  const target=useMemo(()=>client && project && actor ? {client,project,actor,date} : null,[client,project,actor,date]);
  const [snapshot,setSnapshot]=useState<{target:typeof target; order?:Order; error?:string; saving?:boolean; note?:string}>();
  const [editing,setEditing]=useState<typeof target>(null);
  const state=snapshot?.target===target?snapshot:undefined;
  const version=useRef(0);
  const lock=useRef<typeof target>(null);
  const channel=useRef<BroadcastChannel|null>(null);
  const execute=useCallback(async (keys?:string[], expected?:number, note?:string)=>{
    if (!target || lock.current===target) return;
    const writing=keys!==undefined;
    const request=++version.current;
    if (writing) {
      lock.current=target;
      setSnapshot(s=>s?.target===target?{...s,saving:true,error:undefined,note:undefined}:s);
    }
    try {
      const {data,error}=await target.client.rpc("portal_staff_duty_day_order_v1",{
        p_project_id:target.project,p_expected_actor_id:target.actor,p_day:target.date,
        p_expected_revision:expected??null,p_keys:keys??null
      });
      if (request!==version.current) return;
      if (error?.code==="40001") {
        setSnapshot({target,error:"다른 창에서 순서를 바꿨습니다. 최신 순서를 확인한 뒤 다시 옮겨 주세요."});
        return;
      }
      if (error || data?.date!==target.date || !Number.isSafeInteger(data.revision) || data.revision<0
        || !Array.isArray(data.keys) || data.keys.length>3000 || new Set(data.keys).size!==data.keys.length
        || data.keys.some((k:unknown)=>typeof k!=="string" || !/^[0-9a-f]{64}$/.test(k))
        || (writing && JSON.stringify(keys)!==JSON.stringify(data.keys))) throw new Error();
      setSnapshot({target,order:{keys:data.keys,revision:data.revision},note});
      if (writing) channel.current?.postMessage("refresh");
    } catch {
      if (request===version.current) setSnapshot({target,error:writing
        ?"순서 저장 결과를 확인하지 못했습니다. 현재 순서를 다시 불러와 주세요."
        :"개인 순서를 확인하지 못해 자동 정렬로 표시합니다."});
    } finally {
      if (writing && lock.current===target) lock.current=null;
    }
  },[target]);
  useEffect(()=>{
    if (!target) return;
    const refresh=()=>{void execute();};
    refresh();
    window.addEventListener("focus",refresh);
    try {
      const bus=new BroadcastChannel(["duty-order",target.project,target.actor,target.date].join(":"));
      channel.current=bus;
      bus.onmessage=refresh;
    } catch { /* An independent window still uses the server revision. */ }
    return ()=>{
      version.current++;
      channel.current?.close();
      channel.current=null;
      window.removeEventListener("focus",refresh);
    };
  },[execute,target]);
  const manual=!!state?.order?.keys.length;
  const enabled=!!state?.order && !busy && !state.saving;
  const open=!!target && target===editing;
  return {
    keys:state?.order?.keys??[], open, enabled,
    controls:(count:number)=>target && (count>1 || manual || open) && <section className="day-order" aria-label="개인 처리 순서">
      <div><button type="button" aria-expanded={open} disabled={state?.saving} onClick={()=>setEditing(open?null:target)}>
        {open?"순서 조정 닫기":manual?"내 처리 순서 변경":"내 처리 순서 정하기"}</button>
        {manual && <button type="button" disabled={!enabled} onClick={()=>void execute([],state?.order?.revision,"자동 정렬로 돌아왔습니다.")}>자동 정렬 복원</button>}
      </div>
      {open && <p>나에게만 적용됩니다. 새 업무는 목록에서 원하는 위치로 옮기세요. 완료한 업무는 맨 아래에 표시하고 다시 시작하면 원래 순서로 돌아옵니다.</p>}
      {state?.error && <p role="alert">{state.error} <button type="button" onClick={()=>void execute()}>다시 불러오기</button></p>}
      <span role="status">{state?.saving?"순서 저장 중":state?.note}</span>
    </section>,
    move:(items:DayItem[],from:number,to:number)=>{
      if (!enabled || !open || !state?.order) return;
      const next=reorderDay(state.order.keys,items.filter(r=>!r.done).map(r=>r.key),from,to);
      if (next) void execute(next,state.order.revision,(to+1)+"번째로 옮겼습니다.");
    }
  };
}

export function DayOrderButtons({index,count,title,enabled,move}:{
  index:number;count:number;title:string;enabled:boolean;move:(from:number,to:number)=>void
}) {
  const start=useRef<{pointer:number;x:number;y:number}|undefined>(undefined);
  const [over,setOver]=useState<number>();
  const clear=()=>{start.current=undefined;setOver(undefined);};
  const destination=(x:number,y:number)=> {
    const row=document.elementFromPoint(x,y)?.closest("[data-agenda-task]");
    const value=row?.querySelector<HTMLElement>("[data-order-row]")?.dataset.orderRow;
    return value===undefined?undefined:Number(value);
  };
  return <div className="day-move" data-order-row={index} role="group" aria-label={title+" 처리 순서"}>
    <button type="button" className="day-grip" disabled={!enabled}
      aria-label={title+" 순서 이동"} aria-description="끌거나 위아래 방향키, Home, End를 누르세요."
      onKeyDown={e=>{
        const to=({ArrowUp:index-1,ArrowDown:index+1,Home:0,End:count-1} as Record<string,number>)[e.key];
        if (to!==undefined && !e.nativeEvent.isComposing) {e.preventDefault();move(index,to);}
      }}
      onPointerDown={e=>{
        if (!e.isPrimary || e.button!==0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current={pointer:e.pointerId,x:e.clientX,y:e.clientY};
      }}
      onPointerMove={e=>{
        if (start.current?.pointer!==e.pointerId) return;
        const scroll=e.currentTarget.closest("dialog")??window;
        if (e.clientY<46 || e.clientY>innerHeight-46) scroll.scrollBy(0,e.clientY<46?-20:20);
        setOver(destination(e.clientX,e.clientY));
      }}
      onPointerUp={e=>{
        if (start.current?.pointer!==e.pointerId) return;
        const target=destination(e.clientX,e.clientY);
        if (target!==undefined && Math.hypot(e.clientX-start.current.x,e.clientY-start.current.y)>5) move(index,target);
        clear();
      }} onLostPointerCapture={clear} onPointerCancel={clear}>
      <span aria-hidden="true">⠿</span> {over===undefined?index+1:(over+1)+"번째로"}
    </button>
    <button type="button" disabled={!enabled || !index} onClick={()=>move(index,0)}>맨 위</button>
    <button type="button" disabled={!enabled || !index} onClick={()=>move(index,index-1)}>위</button>
    <button type="button" disabled={!enabled || index===count-1} onClick={()=>move(index,index+1)}>아래</button>
  </div>;
}
