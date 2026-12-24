import {useState,useRef,useLayoutEffect,type ReactNode} from "react";
import {type SupabaseClient} from "@supabase/supabase-js";
import {SupabaseOfficialDraftRepository} from "./official-draft-repository";
import {seoulToday} from "./directory-presentation";
import {LedgerError, type LedgerApi, type LedgerSave} from "./office-ledger-api";
import {defaultValues, fieldsFor, officialAudiences, receivedScope, seoulClock, validateLedger, volunteerMinutes, type LedgerKind, type LedgerValues, type LedgerRecord, type LedgerSnapshot} from "./office-ledger-model";
import {OfficialFileError} from "./official-files";
import {publicLabel,useIncomingPapers} from "./incoming-official";
import {books,duration,stamp} from "./office-ledger-view";

export function LedgerDialog({title,close,busy,children}:{title:string;close:()=>void;busy?:boolean;children:ReactNode}) {
  const ref=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{
    const node=ref.current!;
    const trigger=document.activeElement;
    node.showModal();
    node.querySelector<HTMLElement>("[data-first]")?.focus({preventScroll:true});
    return ()=>{node.close(); if(trigger instanceof HTMLElement&&trigger.isConnected) trigger.focus({preventScroll:true});};
  },[]);
  return <dialog ref={ref} className="ol-dialog" aria-labelledby="ol-dialog-title" onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <header><h2 id="ol-dialog-title">{title}</h2>
      <button type="button" disabled={busy} aria-label="닫기" onClick={close}>×</button>
    </header>
    {children}
  </dialog>;
}

export function Facts({kind,row}:{kind:LedgerKind;row:LedgerRecord}) {
  const v=row.values;
  const time=kind==="volunteer"?volunteerMinutes(v):0;
  return <dl className="ol-facts">
    {fieldsFor(kind,v).filter(f=>v[f.key]).map(f=>
      <div key={f.key} data-field={f.key} className={f.type==="textarea"||f.key==="title"?"ol-full":""}>
        <dt>{f.label}</dt><dd>{v[f.key]}</dd></div>)}
    {v.direction==="수신"&&<div><dt>공개 범위</dt><dd>{publicLabel(row)}</dd></div>}
    {!!time&&<div className="ol-full"><dt>확인 시간</dt><dd>{duration(time)} ({time}분)</dd></div>}
  </dl>;
}

type PickerProps = {client:SupabaseClient;scope:{userId:string;projectId:string};active:()=>boolean};
type NumberOption = {number:string;title:string;date:string;revision:number;team:string;id:string};

function IssuedNumbers({client,scope,active,choose}:{choose:(n:NumberOption)=>void}&PickerProps) {
  const [rows,setRows]=useState<NumberOption[]>();
  const [query,setQuery]=useState("");
  const [busy,setBusy]=useState(false);
  const [failed,setFailed]=useState(false);
  const epoch=useRef(0);
  useLayoutEffect(()=>()=>{epoch.current++},[]);
  async function load() {
    if(!active()) return;
    setRows(undefined);setFailed(false);setBusy(true);
    const token=++epoch.current;
    try {
      const result=await new SupabaseOfficialDraftRepository(client).read(scope);
      if(!active()||token!==epoch.current) return;
      setRows(result.documents.flatMap(d=>d.number?[{id:d.id,number:d.number,title:d.data.title,date:d.data.date,revision:d.revision,
        team:d.data.team==="education"?"교육팀":"행정팀"}]:[]));
    } catch {if(token===epoch.current) setFailed(true);}
    finally {if(token===epoch.current)setBusy(false);}
  }
  const matches=rows?.filter(r=>[r.number,r.title,r.team].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="ol-issued ol-full">
    <button type="button" disabled={busy} onClick={()=>rows?setRows(undefined):void load()}>{rows?"번호 목록 닫기":busy?"조회 중…":"발급 문서번호 찾기"}</button>
    {failed&&<p role="alert">기안 목록을 확인할 수 없습니다. 기안 열람 권한과 연결을 확인해 주세요.</p>}
    {rows&&<><p>기안하기에서 발급한 번호만 가져옵니다. 발송·회신은 별도로 확인하세요.</p>
      <input type="search" aria-label="발급번호 검색" placeholder="문서번호, 제목, 팀 검색" value={query} onChange={e=>setQuery(e.target.value)}/>
      {!matches?.length&&<p>일치하는 발급 문서가 없습니다.</p>}
      <div>{matches?.map(r=><button key={r.id} type="button" onClick={()=>{choose(r);setRows(undefined);}}>
        <strong>{r.number} · {r.title}</strong><small>{r.date} · {r.team} · {r.revision}판</small></button>)}</div></>}
  </div>;
}

type EditorProps=PickerProps&{
  kind:LedgerKind;api:LedgerApi;index:LedgerSnapshot;previous?:LedgerRecord;initial:LedgerValues;
  canDraft:boolean;canAssign:boolean;onClose:()=>void;saved:(r:LedgerRecord)=>void;denied:()=>void;
  guard:{dirty:boolean;busy:boolean};
};

export function LedgerEditor({kind,api,index,previous,initial,client,scope,active,canDraft,canAssign,onClose,saved,denied,guard}:EditorProps) {
  const [base,setBase]=useState(previous);
  const [id]=useState(()=>previous?.id??crypto.randomUUID());
  const [values,setValues]=useState<LedgerValues>(()=>base?.values??{...defaultValues(kind,seoulToday()),...initial});
  const [reason,setReason]=useState("");
  const [assignee,setAssignee]=useState(base?.assigneeId??"");
  const [busy,setBusy]=useState(false);
  const [retry,setRetry]=useState<LedgerSave>();
  const [stale,setStale]=useState(false);
  const [compare,setCompare]=useState<LedgerRecord>();
  const [errors,setErrors]=useState<Record<string,string>>({});
  const [error,setError]=useState("");
  const form=useRef<HTMLFormElement>(null);
  const fields=fieldsFor(kind,values);
  const inbound=kind==="official"&&values.direction==="수신";
  const [more,setMore]=useState(false);
  const audience=receivedScope(values,assignee);
  const individual=!inbound||audience==="individual";
  const invalidAssignee=canAssign&&individual&&(assignee?!index.assignees.some(a=>a.id===assignee):inbound);
  const extra=["number","agency","owner","note","date","receipt",...(!base?["status"]:[]),...(!["회신 완료","회신 불필요"].includes(values.status)?["evidence"]:[])];
  const mark=()=>{guard.dirty=true;setErrors({});setError("");};
  const busyState=(value:boolean)=>{guard.busy=value;setBusy(value);};
  function update(key:string,value:string) {
    mark();
    if(key==="visibility"&&value!=="individual")setAssignee("");
    setValues(old=>key==="direction"?{...old,direction:value,status:value==="수신"?"접수":"발신 준비"}:{...old,[key]:value});
  }
  const papers=useIncomingPapers({id,client,scope,active,denied,previous:base,title:values.title,
    changeTitle:t=>update("title",t),mark,locked:busy||!!retry||stale});
  function close() {
    if(!guard.busy && (!guard.dirty||window.confirm(retry?"결과를 확인하지 못한 요청이 있습니다. 닫고 목록을 다시 확인할까요?":"작성 중인 내용을 버리고 닫을까요?"))) {if(!retry)papers.reset();onClose();}
  }
  function showError(message:string) {
    setError(message);
    requestAnimationFrame(()=>form.current?.querySelector<HTMLElement>(".ol-problem")?.focus());
  }
  async function submit() {
    if(!active()||guard.busy||stale||papers.pending) return;
    const data:LedgerValues={};
    for(const f of fields) {
      const value=values[f.key]?.replace(/\r\n?/g,"\n").trim();
      if(value) data[f.key]=value;
    }
    if(inbound){
      data.visibility=audience;
      if(papers.ids)data.files=papers.ids;
    }
    if(!retry) {
      const now=new Date();
      const invalid=validateLedger(kind,data,seoulToday(now),index.records,base,seoulClock(now));
      if(base&&(!reason.trim()||reason.trim()==="최초 등록")) invalid.reason="변경 사항과 이유를 적어 주세요.";
      if(!base&&data.status==="취소")invalid.status="새 기록은 취소 상태로 등록할 수 없습니다.";
      if(invalidAssignee)invalid.assignee="열람 대상을 다시 지정하거나 연결을 해제해 주세요.";
      setErrors(invalid);
      if(Object.keys(invalid).length) {
        if(inbound&&extra.some(k=>invalid[k]))setMore(true);
        showError(invalid.files||"입력 항목을 확인해 주세요.");
        requestAnimationFrame(()=>form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
        return;
      }
    }
    const req:LedgerSave=retry??{id,requestId:crypto.randomUUID(),expectedRevision:base?.revision??0,
      values:data,reason:base?reason.trim():"최초 등록",assigneeId:individual&&assignee||null};
    busyState(true);setError("");
    try {
      if(inbound&&!retry)await papers.prepare();
      const latest=await api.save(req);
      if(active()) saved(latest);
    } catch(e) {
      if(!active()) return;
      if(e instanceof OfficialFileError){
        if(e.code==="denied")return denied();
        if(e.code==="stale")setStale(!!base);
        return showError(e.message);
      }
      const err=e instanceof LedgerError?e:new LedgerError("failed");
      if(err.code==="denied")return denied();
      setRetry(err.code==="failed"||err.code==="integrity"?req:undefined);
      setStale(err.code==="stale");
      showError(err.message);
    } finally {busyState(false);}
  }
  async function readLatest() {
    if(!active()||guard.busy) return;
    busyState(true);
    try {
      const fresh=await api.list();
      if(!active())return;
      const latest=fresh.records.find(r=>r.id===id);
      if(!latest||!fresh.canWrite) return denied();
      setCompare(latest);
      requestAnimationFrame(()=>form.current?.querySelector<HTMLElement>(".ol-compare")?.focus());
    } catch(e) {
      if(e instanceof LedgerError&&e.code==="denied")return denied();
      showError("최신 기록을 확인하지 못했습니다. 연결 후 다시 시도해 주세요.");
    } finally {busyState(false);}
  }
  function reconcile(replace:boolean) {
    if(!compare)return;
    if(replace&&!window.confirm("지금 입력한 내용을 버리고 최신 기록으로 전환할까요?"))return;
    const latest=compare;
    if(!replace&&papers.changed&&latest.values.files!==base?.values.files){
      showError("다른 관리자가 파일도 변경했습니다. 최신본으로 전환한 뒤 첨부 자료를 다시 선택해 주세요.");return;
    }
    if(replace){papers.reset();}
    if(replace) {setValues(latest.values);setReason("");setAssignee(latest.assigneeId??"");}
    else {
      const next={...latest.values};
      for(const key of Object.keys(values)) if(values[key]!==base?.values[key]) next[key]=values[key];
      setValues(next);
      if(inbound&&receivedScope(latest.values,latest.assigneeId)!==receivedScope(base?.values??{},base?.assigneeId)){
        next.visibility=receivedScope(latest.values,latest.assigneeId);setAssignee(latest.assigneeId??"");
      }else if((assignee||null)===(base?.assigneeId??null)) setAssignee(latest.assigneeId??"");
    }
    if(inbound)setMore(true);
    setBase(latest);setStale(false);setCompare(undefined);setError(replace?"":"최신 기록 위에 직접 바꾼 항목을 반영했습니다. 다시 검토한 뒤 저장하세요.");setErrors({});guard.dirty=!replace;
    form.current?.querySelector<HTMLElement>("input,select")?.focus();
  }
  const renderField=(field:typeof fields[number])=>{
            const name=field.key;
            const props={id:"ol-"+name,"aria-label":field.label,"data-first":(inbound?name==="title":fields[0]===field)?"":undefined,required:field.required,
              "aria-invalid":!!errors[name],"aria-describedby":field.hint||errors[name]?"ol-help-"+name:undefined,
              value:values[name]??"",onChange:(e:{target:{value:string}})=>update(name,e.target.value)};
            return <div key={name} className={field.type==="textarea"||name==="title"?"ol-full":""}>
              <label htmlFor={props.id}>{field.label}{field.required&&<em aria-hidden="true"> *</em>}</label>
              {field.type==="select"?<select {...props} disabled={name==="direction"&&(papers.has||papers.pending)}>{field.options?.map(o=><option key={o}>{o}</option>)}</select>:
                (field.type==="textarea"||inbound&&name==="title")?<textarea {...props} rows={2} maxLength={field.maxLength} placeholder={inbound&&name==="title"?"직접 입력하거나 위에 PDF를 놓으세요.":field.placeholder}/>:
                <input {...props} type={field.type} maxLength={field.maxLength} placeholder={field.placeholder}
                  min={field.type==="number"?0:undefined} inputMode={field.type==="number"?"numeric":undefined}/>}
              {(errors[name]||field.hint)&&<small id={"ol-help-"+name} className={errors[name]?"ol-invalid":""}>{errors[name]||field.hint}</small>}
              {kind==="official"&&canDraft&&(name==="reply"||name==="number"&&values.direction==="발신")&&
                <IssuedNumbers client={client} scope={scope} active={active} choose={n=>update(name,n.number)}/>}
            </div>;
  };
  const render=(key:string)=>{const f=fields.find(f=>f.key===key);return f?renderField(f):null;};
  const total=kind==="volunteer"?volunteerMinutes(values):0;
  return <LedgerDialog title={base?books[kind].title+" 수정":books[kind].button} close={close} busy={busy}>
    <form ref={form} onSubmit={e=>{e.preventDefault();void submit();}} noValidate autoComplete="off">
      <div className="ol-body">
        {!inbound&&<p className="ol-soft">{books[kind].note} <span className="ol-required">* 필수</span></p>}
        <fieldset className={"ol-form"+(inbound?" ol-receive":"")} disabled={busy||!!retry}>
          {inbound?<><div className="ol-full ol-direction">
            <select aria-label="수발신 구분" value="수신" disabled={papers.has||papers.pending} onChange={e=>update("direction",e.currentTarget.value)}>
              <option value="수신">받은 공문</option><option value="발신">보낸 공문</option></select>
            <small>{values.date} · {values.status}</small>
          </div>
          {papers.panel}
          {render("title")}
          {render("due")}
          <div className={!fields.some(f=>f.key==="due")?"ol-full":""}>
            <label htmlFor="ol-visibility">공개 범위</label>
            <select id="ol-visibility" value={audience} onChange={e=>update("visibility",e.currentTarget.value)}>
              {Object.entries(officialAudiences).map(([value,text])=>
                <option key={value} value={value} disabled={value==="individual"&&!assignee&&(!canAssign||!index.assignees.length)}>{text}</option>)}
            </select>
          </div>
          {audience!=="private"&&<small className="ol-full ol-share-hint">문서와 공문수발 열람 권한이 있는 {audience==="staff"?"전체 직원":audience==="individual"?"지정 직원":"직원 중 메뉴 권한이 "+officialAudiences[audience]+(audience==="education"?" 또는 교육팀장":"")+"인 직원"}에게 본문과 붙임도 함께 공개됩니다. 업무 메모는 관리자만 봅니다.</small>}
          {base&&render("status")}
          {fields.filter(f=>!["direction","title","due","status",...extra].includes(f.key)).map(renderField)}
          <div className="ol-full ol-more">
            <button type="button" aria-expanded={more} onClick={()=>setMore(!more)}>추가 정보 <small>문서번호 · 기관 · 담당자 등</small><span aria-hidden="true">{more?"⌃":"⌄"}</span></button>
            {more&&<div className="ol-form">{fields.filter(f=>extra.includes(f.key)).map(renderField)}</div>}
          </div></>:fields.map(renderField)}
          {kind==="volunteer"&&<p className="ol-full ol-note" role="status">예상 확인 시간 · {total?duration(total)+" ("+total+"분)":"집계 전"}<br/>휴게와 미확인 시간은 실적에 더하지 않습니다.</p>}
          {canAssign&&individual&&(!!index.assignees.length||!!assignee)&&<div className="ol-full">
            <label htmlFor="ol-assignee">추가 열람 담당자</label>
            <select id="ol-assignee" aria-invalid={!!errors.assignee} value={assignee} onChange={e=>{mark();setAssignee(e.target.value);}}>
              <option value="">추가 지정 안 함</option>
              {invalidAssignee&&<option value={assignee} disabled>이전 담당자 · 열람 가능 여부 확인 필요</option>}
              {index.assignees.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            <small className={errors.assignee?"ol-invalid":""}>{errors.assignee||"지정한 직원은 대장과 문서 열람 권한이 있을 때 이 기록을 볼 수 있습니다. 담당자 이름만 입력하면 공유되지 않습니다."}</small>
          </div>}
          {base&&<div className="ol-full">
            <label htmlFor="ol-reason">변경 사유 <em aria-hidden="true">*</em></label>
            <input id="ol-reason" aria-label="변경 사유" required maxLength={120} value={reason} aria-invalid={!!errors.reason}
              onChange={e=>{mark();setReason(e.target.value);}} placeholder="처리 결과나 정정한 이유"/>
            {errors.reason&&<small className="ol-invalid">{errors.reason}</small>}
          </div>}
        </fieldset>
        {error&&<div className="ol-problem" role="alert" tabIndex={-1}>{error}</div>}
        {compare&&<section className="ol-compare" tabIndex={-1}><h3>최신 기록 · {compare.revision}판</h3>
          <p>{stamp(compare.updatedAt)} · {compare.reason}</p><Facts kind={kind} row={compare}/>
          <button type="button" onClick={()=>reconcile(true)}>최신본으로 전환</button>{" "}
          <button type="button" onClick={()=>reconcile(false)}>내 입력 검토</button></section>}
      </div>
      <footer><button type="button" disabled={busy} onClick={close}>취소</button>
        {stale?<button type="button" className="ol-primary" disabled={busy} onClick={()=>void readLatest()}>최신본 비교</button>:
          <button type="submit" className="ol-primary" disabled={busy||papers.pending||papers.reading&&!values.title?.trim()}>{busy?"저장 중…":retry?"다시 시도":"저장"}</button>}
      </footer>
    </form>
  </LedgerDialog>;
}
