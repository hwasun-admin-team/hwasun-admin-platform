import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useResultNotice } from "./status-toast-view";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Task } from "./model";
import { seoulToday } from "./directory-presentation";
import { cleanSheet, initialSheet, isSnapshot, newSheetItem, reconcileSheet, sheetProblem,
  type SheetDoc, type SheetDraft, type SheetItem, type SheetSnapshot } from "./roadmap-sheet-model";
import { RoadmapSheetPrint } from "./roadmap-sheet-print";
import { PlanRegistration, ProgressLabel, ProgressRetry, useRoadmapProgress } from "./roadmap-progress";
import "./roadmap-sheet.css";

type Scope={projectId:string; userId:string};
type Local={ draft?:SheetDraft; preview?:SheetSnapshot; saving?:boolean };
type Props={scope:Scope; local:Local; tasks:Task[]; client:SupabaseClient|null; active:()=>boolean};

export class RoadmapSheetWorkspace {
  private root?:Root;
  private local:Local={};
  private key="";
  unmount(){ this.root?.unmount(); this.root=undefined; }
  clear(){ this.unmount(); this.local={}; this.key=""; }
  get hasPendingWork(){ return !!(this.local.draft||this.local.saving); }
  mount(host:HTMLElement,client:SupabaseClient|null,current:()=>Scope|null,tasks:Task[]){
    const scope=current();
    if(!scope)return;
    const key=JSON.stringify(scope);
    if(this.key!==key)this.clear();
    this.key=key;
    const root=this.root=createRoot(host);
    const active=()=>host.isConnected && root===this.root && key===JSON.stringify(current());
    root.render(<SheetEntry {...{scope,client,local:this.local,tasks,active}}/>);
  }
}

function SheetEntry(props:Props) {
  const [open,setOpen]=useState(()=>new URL(location.href).searchParams.get("sheet")==="1");
  const button=useRef<HTMLButtonElement>(null);
  function change(show:boolean){
    const url=new URL(location.href);
    if(show)url.searchParams.set("sheet","1"); else url.searchParams.delete("sheet");
    history.replaceState(history.state,"",url);
    setOpen(show);
    if(!show)requestAnimationFrame(()=>button.current?.focus());
  }
  if(!open)return <section className="rs-entry">
    <div><strong>기관 과제 발굴 · 업무 배분</strong>
      <p>분야별로 아이디어를 모으고 팀과 담당자를 정하세요. 회의용 빈 양식도 인쇄할 수 있습니다.</p></div>
    <button type="button" ref={button} className="rs-primary" onClick={()=>change(true)}>
      {props.local.draft?"배분표 초안 계속 작성":"A4 업무 배분표 열기"}</button>
  </section>;
  return <Sheet {...props} back={()=>change(false)}/>;
}

const fresh=(doc:SheetDoc,revision:number):SheetDraft=>({base:doc,doc,revision,selected:doc.items[0]?.id??""});
const cleanTitle=(s:string)=>s.trim().replace(/[\r\n\t]+/g," ").slice(0,140);

function Sheet({scope,client,local,tasks,active,back}:Props & {back:()=>void}){
  const [snapshot,setSnapshot]=useState<SheetSnapshot>();
  const [draft,setDraft]=useState<SheetDraft>();
  const [conflict,setConflict]=useState<SheetSnapshot>();
  const [updating,setUpdating]=useState(false);
  const [registering,setRegistering]=useState(false);
  const [planning,setPlanning]=useState("");
  const progress=useRoadmapProgress(client,scope,snapshot?.document?snapshot:undefined);
  const busy=updating||registering;
  const planButton=useRef<HTMLButtonElement>(null);
  const [notice,setNotice, toastMode] = useResultNotice();
  const [error,setError]=useState("");
  const [category,setCategory]=useState("");
  const [categoryName,setCategoryName]=useState<string>();
  const [filter,setFilter]=useState("");
  const [team,setTeam]=useState("");
  const [query,setQuery]=useState("");
  const [blank,setBlank]=useState(false);
  const [importing,setImporting]=useState(false);
  const nameInput=useRef<HTMLInputElement>(null);
  const editor=useRef<HTMLElement>(null);
  const list=useRef<HTMLElement>(null);
  const titleInput=useRef<HTMLInputElement>(null);

  const live=useRef(false);
  const running=useRef(false);
  const doc=draft?.doc;
  const item=doc?.items.find(row=>row.id===draft?.selected);
  const dirty=draft && draft.doc!==draft.base;
  const canEdit=!!snapshot?.canEdit;
  const people=snapshot?.people??[];
  const current=item&&progress.forItem(item);
  const mine=item?.assigneeId===scope.userId;
  const canPlan=mine && !current && progress.data?.canRegister && item?.status!=="완료";
  const inPlan=planning===item?.id && mine && !current && !dirty && !conflict;
  function closePlan(){
    setPlanning("");
    requestAnimationFrame(()=>{(planButton.current??editor.current)?.focus();});
  }
  const person=(id:string)=>people.find(p=>p.id===id);
  const assigned=(id:string)=>id?(person(id)?.name||"이전 담당자"):"미배정";
  const teamChoices=[...new Set(["교육팀","행정팀","공통",...people.map(p=>p.team),...(doc?.items??[]).map(i=>i.team)].filter(Boolean))];
  const valid=()=>active()&&live.current;
  useLayoutEffect(()=>{if(draft)local.draft=dirty?draft:undefined;},[draft,dirty,local]);
  useEffect(()=>{live.current=true; void update();return ()=>{live.current=false;};},[]);
  useEffect(()=>{
    const reset=()=>setBlank(false);
    window.addEventListener("afterprint",reset);
    return ()=>window.removeEventListener("afterprint",reset);
  },[]);
  useEffect(()=>{if(categoryName!==undefined)nameInput.current?.focus();},[categoryName===undefined]);

  function display(value:SheetSnapshot, saved:boolean){
    const latest=value.document??initialSheet();
    const cached=local.draft;
    setSnapshot(value);
    setConflict(undefined);
    if(!saved&&cached&&value.canEdit){
      const merged=reconcileSheet(cached,latest);
      if(merged.conflicts.length) {
        setDraft(cached);
        setConflict(value);
        setError("다른 사람과 함께 수정한 과제가 있습니다. 내 초안을 유지했습니다. 겹친 항목은 "+merged.conflicts.join(", ")+"입니다.");
        return;
      }
      setDraft({...cached,doc:merged.doc,base:latest,revision:value.revision});
      setNotice(cached.revision===value.revision?"작성하던 초안을 유지했습니다.":"다른 사람의 변경을 초안에 합쳤습니다. 검토 후 저장하세요.");
    } else {
      local.draft=undefined;
      const next=fresh(latest,value.revision);
      if(latest.items.some(row=>row.id===draft?.selected))next.selected=draft!.selected;
      setDraft(next);
      setNotice(saved?(client?"공용 배분표를 저장했습니다.":"이 화면의 체험 자료에 저장했습니다."):value.document?"최신 배분표를 불러왔습니다.":"", saved);
    }
  }

  async function update(write?:SheetDoc, openPlan?:string){
    if(!valid()||running.current||local.saving)return;
    if(write){
      const problem=sheetProblem(write);
      if(problem){
        const invalid=write.items.find(i=>!i.title.trim());
        if(invalid)choose(invalid.id,true);
        setError(problem);return;
      }
    }
    running.current=true;
    local.saving=!!write;
    setUpdating(true);setError("");setNotice("");
    async function request(payload?:SheetDoc):Promise<SheetSnapshot>{
      if(!client){
        if(payload)local.preview={revision:(local.preview?.revision??0)+1,document:payload,canEdit:true,people:[{id:scope.userId,name:"체험 담당자",team:"교육팀"}]};
        return local.preview??{revision:0,document:null,canEdit:true,people:[{id:scope.userId,name:"체험 담당자",team:"교육팀"}]};
      }
      const {data,error}=await client.rpc("portal_roadmap_sheet_v1",{p_project_id:scope.projectId,p_expected_actor_id:scope.userId,
        ...(payload?{p_revision:draft?.revision,p_document:payload}:{})});
      if(error)throw error;
      if(!isSnapshot(data))throw new Error("invalid snapshot");
      return data;
    }
    try {
      let result:SheetSnapshot;
      try { result=await request(write); }
      catch(reason){
        if(!write||(reason as {code?:string})?.code!=="40001"||!valid())throw reason;
        result=await request();
        if(!valid())return;
        display(result,false);
        if(!result.canEdit)setNotice("배정이 변경되었습니다. 최신 목록에서 담당자를 다시 확인하세요.");
        return;
      }
      if(valid()){
        display(result,!!write);
        if(openPlan&&result.document?.items.some(i=>i.id===openPlan&&i.assigneeId===scope.userId))setPlanning(openPlan);
      }
    }catch(reason){
      if(!valid())return;
      const code=(reason as {code?:string})?.code;
      if(code==="42501"||code==="28000"||code==="PGRST301"){
        local.draft=undefined;setDraft(undefined);setSnapshot(undefined);setConflict(undefined);
        setError("로드맵 접근 권한을 확인해 주세요.");
      }else if(code==="22023")setError("입력 내용과 현재 배정할 수 있는 직원을 확인한 뒤 다시 저장하세요.");
      else setError(write?"저장하지 못했습니다. 입력을 유지했습니다. 최신 자료를 확인하거나 다시 저장하세요.":"배분표를 불러오지 못했습니다. 연결을 확인하고 다시 조회하세요.");
    }finally{
      local.saving=false; running.current=false;
      if(valid())setUpdating(false);
    }
  }

  function edit(next:SheetDoc,selected=draft?.selected??""){
    if(!draft||busy||!canEdit)return;
    setPlanning("");
    setDraft({...draft,doc:next,selected});setError("");setNotice("");
  }
  function patch(changes:Partial<SheetItem>){
    if(doc&&item)edit({...doc,items:doc.items.map(i=>i===item?{...i,...changes}:i)});
  }
  function choose(id:string,focus=false){
    if(!draft)return;
    setPlanning("");
    setDraft({...draft,selected:id});
    if(focus||window.innerWidth<=740)requestAnimationFrame(()=>{editor.current?.scrollIntoView({block:"nearest"});(focus&&canEdit?titleInput.current:editor.current)?.focus({preventScroll:true});});
  }
  function resetFilters(){setFilter("");setQuery("");setTeam("");setCategory("");}
  function addCategory(){
    const title=categoryName?.trim();
    if(!title||!doc)return;
    if(doc.categories.some(c=>c.title.trim()===title)){setError("같은 분야가 있습니다. 다른 이름을 입력하세요.");nameInput.current?.focus();return;}
    const id=crypto.randomUUID();
    edit({...doc,categories:[...doc.categories,{id,title}]},"");
    resetFilters();setCategory(id);setCategoryName(undefined);
  }
  function add(source?:Task){
    if(!doc||!canEdit)return;
    const row=newSheetItem(category||item?.categoryId||doc.categories[0].id);
    if(source){
      row.title=cleanTitle(source.title);
      row.idea=("프로젝트 나무 · "+source.phase+"\n"+(source.blocked||"다음 행동과 완료 기준을 적어 주세요.")).slice(0,600);
      setImporting(false);
    }
    edit({...doc,items:[...doc.items,row]},row.id);
    setQuery("");setFilter("");setTeam("");
    requestAnimationFrame(()=>{titleInput.current?.focus();editor.current?.scrollIntoView({block:"nearest"});});
  }
  function take(row:SheetItem){
    if(!doc||busy||!snapshot?.document||row.assigneeId&&row.assigneeId!==scope.userId)return;
    const updated={...doc,items:doc.items.map(i=>i===row?{...row,assigneeId:row.assigneeId?"":scope.userId}:i)};
    if(canEdit)edit(updated);else void update(updated);
  }
  const visible=doc?.items.filter(i=>(!category||category===i.categoryId)&&(!team||(team===":none:"?!i.team:i.team===team))&&
    (!filter||(filter==="mine"?i.assigneeId===scope.userId&&i.status!=="완료":filter==="free"?!i.assigneeId&&i.status!=="완료":
    filter==="open"?i.status!=="완료":filter==="high"?i.priority==="우선"&&i.status!=="완료":i.status==="완료"))&&
    (!query.trim()||[i.title,i.idea,i.team,assigned(i.assigneeId),doc.categories.find(c=>c.id===i.categoryId)?.title].join(" ").toLowerCase().includes(query.trim().toLowerCase())))??[];
  const ordered=doc?.categories.flatMap(c=>visible.filter(i=>i.categoryId===c.id))??[];
  // A deliberate filter change selects a matching task. Typing in the editor
  // itself must never switch tasks, even if the edit stops matching a filter.
  useEffect(()=>{
    if(draft&&!ordered.some(i=>i.id===draft.selected))setDraft({...draft,selected:ordered[0]?.id??""});
  },[category,team,filter,query]);
  const selected=doc?.categories.find(c=>c.id===category);
  const pending=doc?.items.filter(i=>i.status!=="완료")??[];
  const tree=tasks.filter(t=>t.status!=="완료"&&!doc?.items.some(i=>i.title===cleanTitle(t.title)));
  function print(empty:boolean){flushSync(()=>setBlank(empty)); window.print();}
  return <section className="rs-open" aria-label="기관 과제 발굴과 업무 배분">
    <header className="rs-mainhead">
      <div><h1>기관 과제 발굴 · 업무 배분</h1><p>과제를 골라 다음 행동을 정하고, 팀과 담당자를 나눠 보세요.</p></div>
      <button type="button" onClick={back} disabled={busy}>프로젝트 나무</button>
    </header>
    <div className="rs-topbar">
      <button type="button" disabled={busy} onClick={()=>void update()}>새로고침</button>
      <button type="button" onClick={()=>print(true)}>빈 양식 인쇄</button>
      <button type="button" onClick={()=>print(false)} disabled={!visible.length}>현재 목록 인쇄</button>
      {canEdit&&<button type="button" className="rs-primary" disabled={busy||!!conflict||!doc||!dirty&&!!snapshot?.document}
        onClick={()=>doc&&void update(cleanSheet(doc))}>공용 저장</button>}
    </div>
    {error&&<p className="rs-error" role="alert">{error}</p>}
    {conflict&&<div className="rs-flex"><button type="button" disabled={busy} onClick={()=>{
      if(!window.confirm("내 초안을 버리고 최신 공용 배분표로 바꿀까요?"))return;
      local.draft=undefined;display(conflict,false);setError("");resetFilters();
    }}>공용본 다시 열기</button>
    <button type="button" onClick={()=>{
      if(!draft||!window.confirm("겹친 항목은 내 초안으로 선택할까요? 다른 사람의 변경과 함께 검토한 뒤 저장할 수 있습니다."))return;
      const latest=conflict.document??initialSheet();
      const merged=reconcileSheet(draft,latest).doc;
      const missing=draft.doc.categories.filter(c=>!merged.categories.some(m=>m.id===c.id)&&merged.items.some(i=>i.categoryId===c.id));
      merged.categories.push(...missing);
      setDraft({...draft,revision:conflict.revision,base:latest,doc:merged});setConflict(undefined);setError("");setNotice("병합한 내용을 검토한 뒤 공용 저장하세요.");
    }}>겹친 항목에 내 초안 사용</button></div>}
    <p className="rs-note" role="status" data-status-toast={toastMode}>{registering?"내 캘린더에 등록하고 있습니다.":busy?"공용 배분표를 확인하고 있습니다.":notice||(dirty?
      "저장 전 초안 · 인쇄에는 현재 입력과 필터가 반영됩니다.":!snapshot?.document&&snapshot?
      "1월 로드맵의 추천 과제 12개를 담았습니다. 팀은 제안이며 담당자는 아직 정해지지 않았습니다.":"")}</p>
    {doc&&snapshot&&draft&&<>
      {progress.data?.failed&&<ProgressRetry refresh={progress.refresh}/>}
      <div className="rs-stats" inert={registering} role="group" aria-label="배분 현황">
        {([["","전체",doc.items.length],["open","남은 과제",pending.length],["free","담당 미정",pending.filter(i=>!i.assigneeId).length],
          ["mine","내 할 일",pending.filter(i=>i.assigneeId===scope.userId).length],["high","우선 과제",pending.filter(i=>i.priority==="우선").length],
          ["done","완료",doc.items.length-pending.length]] as const).map(([id,label,count])=>
          <button type="button" key={id} aria-pressed={filter===id} onClick={()=>{resetFilters();setFilter(id);}}>{label} <b>{count}</b></button>)}
      </div>
      <div className="rs-board">
        <aside className="rs-list" inert={registering} tabIndex={-1} ref={list}>
          <div className="rs-between"><h2>기관 과제 <small>{visible.length}건</small></h2>
            {canEdit&&<button type="button" disabled={busy||doc.categories.length>=60} onClick={()=>setCategoryName("")}>분야 추가</button>}</div>
          {categoryName!==undefined&&<div className="rs-new">
            <input ref={nameInput} aria-label="새 분야 이름" placeholder="새 분야 이름" maxLength={100} value={categoryName} onChange={e=>setCategoryName(e.target.value)}
              onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing){e.preventDefault();addCategory();}if(e.key==="Escape")setCategoryName(undefined);}}/>
            <div className="rs-flex"><button type="button" onClick={()=>setCategoryName(undefined)}>취소</button>
            <button type="button" disabled={busy||!categoryName.trim()} onClick={addCategory}>분야 만들기</button></div>
          </div>}
          <input type="search" aria-label="과제 검색" placeholder="과제·아이디어·담당자 검색" value={query} onChange={e=>setQuery(e.target.value)}/>
          <div className="rs-pair">
            <select aria-label="분야 필터" value={category} onChange={e=>setCategory(e.target.value)}>
              <option value="">모든 분야</option>{doc.categories.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select>
            <select aria-label="팀 필터" value={team} onChange={e=>setTeam(e.target.value)}><option value="">모든 팀</option><option value=":none:">팀 미정</option>
              {teamChoices.map(t=><option key={t}>{t}</option>)}</select>
          </div>
          {selected&&canEdit&&<div className="rs-flex">
            <button type="button" disabled={busy} onClick={()=>{
              const title=window.prompt("분야 이름",selected.title)?.trim();
              if(!title)return;
              if(title.length>100||doc.categories.some(c=>c!==selected&&c.title===title)){setError("다른 분야와 겹치지 않는 이름을 100자 이내로 입력하세요.");return;}
              edit({...doc,categories:doc.categories.map(c=>c===selected?{...c,title}:c)});
            }}>분야 이름 변경</button>
            {!doc.items.some(i=>i.categoryId===category)&&doc.categories.length>1&&<button type="button" disabled={busy} onClick={()=>{
              edit({...doc,categories:doc.categories.filter(c=>c!==selected)});setCategory("");
            }}>빈 분야 삭제</button>}
          </div>}
          <div className="rs-groups" tabIndex={0} role="region" aria-label="분야별 과제">
            {doc.categories.map(c=>{
              const rows=ordered.filter(i=>i.categoryId===c.id);
              if(!rows.length)return null;
              return <section key={c.id}><h3>{c.title} <small>{rows.length}</small></h3>{rows.map(i=>
                <button type="button" key={i.id} aria-pressed={draft.selected===i.id} onClick={()=>choose(i.id)}>
                  <span>{i.title||"새 과제"}</span><small>{[i.team,assigned(i.assigneeId),i.status,i.priority==="우선"&&"우선"].filter(Boolean).join(" · ")}</small>
                  <ProgressLabel small row={progress.forItem(i)}/>
                </button>)}</section>;
            })}
            {!ordered.length&&<p>표시할 과제가 없습니다. {canEdit?"이 분야에 과제를 추가하거나 필터를 바꿔 보세요.":"필터를 바꿔 보세요."}</p>}
          </div>
          {canEdit&&<div className="rs-flex">
            <button type="button" disabled={busy||doc.items.length>=250} onClick={()=>add()}>과제 추가</button>
            {tree.length>0&&<button type="button" disabled={busy||doc.items.length>=250} onClick={()=>setImporting(!importing)} aria-expanded={importing}>나무에서 가져오기</button>}
          </div>}
          {canEdit&&importing&&<div className="rs-new"><p>제목과 진행 과제를 복사합니다. 원래 작업은 유지됩니다.</p>
            {tree.map(t=><button type="button" disabled={busy||doc.items.length>=250} key={t.id} onClick={()=>add(t)}>{t.title}</button>)}</div>}
        </aside>
        <section className="rs-editor" aria-label="아이디어 구체화" tabIndex={-1} ref={editor}>
          {inPlan&&item&&client ? <PlanRegistration key={item.id} item={item} client={client} scope={scope} revision={draft.revision}
            locked={busy} onBusy={value=>{local.saving=value;if(valid())setRegistering(value);}} onClose={closePlan} onRefresh={progress.refresh}
            onSuccess={row=>{
              progress.registered(row);closePlan();
              setNotice("내 캘린더에 등록했습니다. 점 업무를 완료하면 진행률이 자동으로 바뀝니다.",true);
            }}/> : <>
          <div className="rs-between"><h2>아이디어 구체화</h2>
            {item&&canEdit&&<button type="button" onClick={()=>{setCategory(item.categoryId);
              const next=newSheetItem(item.categoryId);next.team=item.team;
              edit({...doc,items:[...doc.items,next]},next.id);setQuery("");setFilter("");setTeam("");
              requestAnimationFrame(()=>titleInput.current?.focus());
            }} disabled={busy||doc.items.length>=250}>같은 분야에 과제 추가</button>}</div>
          {!item?<p>왼쪽 목록에서 과제를 고르거나 새 과제를 추가하세요.</p>:<>
            <ProgressLabel row={current}/>
            {canPlan&&<div className="rc-start">
              <div><strong>내 캘린더에 연결</strong><small>주차별 할 일과 마감일을 정하세요.</small></div>
              <button type="button" className="rs-primary" disabled={busy||!!conflict} ref={planButton}
                onClick={()=>dirty?void update(cleanSheet(doc),item.id):setPlanning(item.id)}>
                {dirty?"공용 저장 후 주차별 계획 작성":"주차별 계획 작성"}</button>
            </div>}
            <fieldset disabled={busy||!canEdit}>
              <div className="rs-pair">
                <label>분야<select aria-label="분야" value={item.categoryId} onChange={e=>{patch({categoryId:e.target.value});setCategory("");}}>
                  {doc.categories.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
                <label>우선순위<select aria-label="우선순위" value={item.priority} onChange={e=>patch({priority:e.target.value as SheetItem["priority"]})}>
                  {["우선","일반","나중"].map(p=><option key={p}>{p}</option>)}</select></label>
              </div>
              <label>과제명<input ref={titleInput} value={item.title} required maxLength={140} onChange={e=>patch({title:e.target.value})}/></label>
              <label>아이디어와 다음 행동<textarea aria-label="아이디어와 다음 행동" rows={6} maxLength={600} placeholder="어떤 불편을 해결할까요? 먼저 해 볼 일과 완료 기준을 적어 보세요."
                value={item.idea} onChange={e=>patch({idea:e.target.value})}/></label>
              <div className="rs-pair">
                <label>담당 팀<input list="rs-teams" placeholder="팀 선택 또는 입력" maxLength={30} value={item.team} onChange={e=>patch({team:e.target.value})}/></label>
                <datalist id="rs-teams">{teamChoices.map(t=><option key={t} value={t}/>)}</datalist>
                <label>담당자<select aria-label="담당자" value={item.assigneeId} onChange={e=>{const id=e.target.value;patch({assigneeId:id,team:item.team||person(id)?.team||""});}}>
                  <option value="">미배정</option>
                  {item.assigneeId&&!person(item.assigneeId)&&<option value={item.assigneeId}>이전 담당자</option>}
                  {[...people].sort((a,b)=>Number(b.team===item.team)-Number(a.team===item.team)||a.name.localeCompare(b.name,"ko")).map(p=>
                    <option key={p.id} value={p.id}>{p.name}{p.id===scope.userId?" (나)":""}{p.team?" · "+p.team:""}</option>)}
                </select></label>
                <label>기한<input type="date" min="1900-01-01" max="2200-12-31" value={item.dueOn} onChange={e=>patch({dueOn:e.target.value})}/></label>
                <label>진행 상태<select aria-label="진행 상태" value={item.status} onChange={e=>patch({status:e.target.value as SheetItem["status"]})}>
                  {["구상","진행","완료"].map(status=><option key={status}>{status}</option>)}</select></label>
              </div>
            </fieldset>
            {item.status!=="완료"&&item.dueOn&&item.dueOn<seoulToday()&&<p className="rs-error">기한이 지났습니다. 진행 상태를 확인하세요.</p>}
            <div className="rs-between">
              {(!item.assigneeId||item.assigneeId===scope.userId)&&item.status!=="완료"&&person(scope.userId)&&(snapshot.document||canEdit)&&
                <button type="button" disabled={busy} onClick={()=>canEdit?patch({assigneeId:item.assigneeId?"":scope.userId,team:item.team||person(scope.userId)?.team||""}):take(item)}>
                  {item.assigneeId?"내 배정 해제":"내가 맡기"}{canEdit?"":" · 즉시 저장"}</button>}
              {canEdit&&<button type="button" disabled={busy} className="rs-delete" onClick={()=>{
                if(item.title&&!window.confirm("선택한 과제를 배분표에서 제외할까요? 공용 저장 전까지 원래 자료에 반영되지 않습니다."))return;
                const items=doc.items.filter(i=>i!==item);edit({...doc,items},items.find(i=>i.categoryId===item.categoryId)?.id??items[0]?.id??"");
              }}>과제 제외</button>}
            </div>
          </>}
          <p className="rs-sub">{current?"캘린더의 점 업무로 진행률을 계산합니다. 배분표의 진행 상태는 그대로 유지됩니다.":
            canEdit?"배분표 저장과 캘린더 등록은 별도입니다. 담당자가 주차별 계획을 작성해 직접 등록합니다.":
            "공용 저장된 미배정 과제는 ‘내가 맡기’로 선택할 수 있습니다."}</p>
          <div className="rs-mobile-actions">
            <button type="button" onClick={()=>{list.current?.focus();list.current?.scrollIntoView({block:"start"});}}>과제 목록으로</button>
            {canEdit&&dirty&&<button type="button" className="rs-primary" disabled={busy||!!conflict} onClick={()=>void update(cleanSheet(doc))}>변경 저장</button>}
          </div>
          </>}
        </section>
      </div>
      <section className="rs-load" inert={registering}><h2>팀별 남은 과제</h2>
        {pending.length===0&&<p>남은 과제가 없습니다.</p>}
        {[...new Set(pending.map(i=>i.team))].map(t=>{
          const list=pending.filter(i=>i.team===t);
          return <div key={t}><button type="button" onClick={()=>{
            resetFilters();setTeam(t||":none:");setFilter("open");
            editor.current?.closest(".rs-board")?.scrollIntoView({block:"start"});
          }}>{t||"팀 미정"} · {list.length}건</button>
            {[...new Set(list.map(i=>i.assigneeId))].map(id=><span key={id}>{assigned(id)} {list.filter(i=>i.assigneeId===id).length}건</span>)}</div>;
        })}
      </section>
    </>}
    <RoadmapSheetPrint categories={doc?.categories??[]} items={ordered} people={people} blank={blank}/>
  </section>;
}
