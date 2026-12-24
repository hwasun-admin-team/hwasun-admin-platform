import {useEffect,useMemo,useRef,useState} from "react";
import { useResultNotice } from "./status-toast-view";
import type {SupabaseClient} from "@supabase/supabase-js";
import {seoulToday} from "./directory-presentation";
import {ledgerApi,LedgerError} from "./office-ledger-api";
import {dueDate,ledgerReference,statuses,volunteerMinutes,type LedgerKind,type LedgerRecord,type LedgerSnapshot,type LedgerValues} from "./office-ledger-model";
import {books,duration,matchesMetric,matchesTab,minutesOf,newStatus,norm,sortRows,stamp,subline,timing,tone} from "./office-ledger-view";
import {Facts,LedgerDialog,LedgerEditor} from "./office-ledger-editor";
import {OfficialDocuments,publicLabel} from "./incoming-official";
import {ledgerFile} from "./office-ledger-export";
import {screenGuide} from "./work-forms-guides";
import {workFormsHref,formRoutes} from "./work-forms-links";
import "./office-ledger.css";

type Props={
  client:SupabaseClient;scope:{userId:string;projectId:string};kind:LedgerKind;active:()=>boolean;
  write:boolean;forms:boolean;screenId:string;canDraft:boolean;canAssign:boolean;related?:{title:string;href:string};
  prepareSafety?:()=>Promise<void>;
  register:(refresh:()=>void,pending:()=>boolean,leave:()=>boolean)=>void;
};
const emptyFilters={query:"",status:"",start:"",end:"",metric:0,tab:0,sort:"updated",person:""};
const pageSize=20;
type Selection={mode:"view";row:LedgerRecord}|{mode:"edit";row?:LedgerRecord;initial:LedgerValues};

function Assist({screenId,forms,related,prepareSafety}:Pick<Props,"screenId"|"forms"|"related"|"prepareSafety">) {
  const guide=screenGuide(screenId)!;
  return <div className="wf-context ol-help">
    {forms&&<a className="ol-button ol-sub" target="_blank" rel="noopener" href={workFormsHref(screenId)}
      aria-label={guide.title+" 관련 서식 새 창에서 열기"}>📂 관련 서식 {formRoutes[screenId].length} ↗</a>}
    <details><summary>처리 안내</summary>
      <div><strong>{guide.title}</strong><div>먼저 확인할 자료 · {guide.source}</div>
        <ol>{guide.checks.map(s=><li key={s}>{s}</li>)}</ol><p>{guide.next}</p>
        {prepareSafety&&<button type="button" onClick={()=>void prepareSafety()}>운영 지원 자료 준비</button>}
        {related&&<a href={related.href} target="_blank" rel="noopener">{related.title} ↗</a>}</div></details>
  </div>;
}

function People({rows,choose}:{rows:LedgerRecord[];choose:(code:string)=>void}) {
  const people=new Map<string,LedgerRecord[]>();
  for(const row of rows) {
    const code=norm(row.values.code);
    const group=people.get(code)??[];
    group.push(row);people.set(code,group);
  }
  return <div className="ol-people">
    {[...people.entries()].map(([key,list])=><button key={key} type="button" onClick={()=>choose(key)}>
      <strong>{list[0].values.code}</strong>
      <span>{list.length}건 중 확인 {list.filter(r=>volunteerMinutes(r.values)>0).length}건</span>
      <b>{duration(minutesOf(list))} ›</b></button>)}
  </div>;
}

function Rows({kind,rows,today,open}:{kind:LedgerKind;rows:LedgerRecord[];today:string;open:(r:LedgerRecord)=>void}) {
  return <table className="ol-table">
    <thead><tr><th>{books[kind].date}</th><th>{kind==="official"?"제목 · 문서번호":kind==="safety"?"점검 항목 · 시설":"활동 · 관리번호"}</th>
      <th>담당자</th><th>{kind==="official"?"회신·전달":kind==="safety"?"조치·점검":"활동 시간"}</th><th>처리 상태</th></tr></thead>
    <tbody>{rows.map(row=>{
      const v=row.values;
      const [when,tag]=timing(kind,v,today);
      const due=dueDate(kind,v);
      return <tr key={row.id}>
        <td className="ol-date">{v.date}</td>
        <td className="ol-subject"><button type="button" onClick={()=>open(row)}>{v.title}</button>
          <small>{subline(kind,v)}{v.direction==="수신"&&" · "+publicLabel(row)}{v.files&&" · 첨부 "+v.files.split(",").length}</small></td>
        <td className="ol-owner"><span>담당 </span>{v.owner||"—"}</td>
        <td className="ol-timing">{when}{tag&&<small className={due&&due<today?"ol-invalid":""}>{tag}</small>}</td>
        <td className="ol-state"><b className={"ol-tag "+tone(kind,v,today)}>{v.status}</b></td>
      </tr>;
    })}</tbody></table>;
}

export function OfficeLedger({scope,client,kind,active,write,register,canDraft,canAssign,...links}:Props) {
  const book=books[kind];
  const api=useMemo(()=>ledgerApi(client,scope,kind,active),[client,scope,kind,active]);
  const [index,setIndex]=useState<LedgerSnapshot>();
  const [issue,setIssue]=useState("");
  const [loading,setLoading]=useState(true);
  const [notice,setNotice, toastMode] = useResultNotice();
  const [selected,setSelected]=useState<Selection>();
  const [history,setHistory]=useState<LedgerRecord[]>();
  const [historyBusy,setHistoryBusy]=useState(false);
  const [extraError,setExtraError]=useState("");
  const [filters,setFilters]=useState(emptyFilters);
  const [page,setPage]=useState(0);
  const [more,setMore]=useState(false);
  const [today,setToday]=useState(()=>seoulToday());
  const [checked,setChecked]=useState(false);
  const [checking,setChecking]=useState(false);
  const guard=useRef({dirty:false,busy:false});
  const heading=useRef<HTMLHeadingElement>(null);
  const epoch=useRef(0),historyEpoch=useRef(0);
  const current=useRef<Selection|undefined>(undefined);
  const canWrite=write&&!!index?.canWrite;
  const rows=index?.records??[];
  const {tab,metric,query,status,start,end,sort,person}=filters;
  const queryKey=norm(query);
  const filtered=rows.filter(({values:v,id})=>
    matchesTab(kind,tab,v)&&matchesMetric(kind,metric,v,today)&&(!status||v.status===status)&&
    (!start||v.date>=start)&&(!end||v.date<=end)&&(!person||norm(v.code)===person)&&
    (!queryKey||norm(Object.entries(v).filter(([k])=>k!=="files"&&k!=="visibility").map(([,s])=>s).join(" ")).includes(queryKey)||norm(ledgerReference(kind,id)).includes(queryKey)));
  const ordered=sortRows(filtered,kind,sort);
  const pages=Math.ceil(ordered.length/pageSize);
  const position=Math.min(page,Math.max(0,pages-1));
  const visible=ordered.slice(position*pageSize,position*pageSize+pageSize);
  const grouped=kind==="volunteer"&&tab===1;
  const change=(v:Partial<typeof emptyFilters>)=>{
    setPage(0);setFilters(f=>({...f,...v}));setNotice("");setExtraError("");
  };
  function select(next?:Selection) {
    historyEpoch.current++;setHistoryBusy(false);setHistory(undefined);setExtraError("");
    setChecked(false);setChecking(false);
    guard.current={dirty:false,busy:false};
    current.current=next;setSelected(next);
  }
  function denied() {
    epoch.current++;select();setIndex(undefined);setNotice("");setLoading(false);
    setFilters(emptyFilters);setMore(false);setPage(0);setIssue(new LedgerError("denied").message);
  }
  async function refresh() {
    if(!active()||guard.current.busy) return;
    const ticket=++epoch.current;
    setLoading(true);setExtraError("");setToday(seoulToday());
    try {
      const result=await api.list();
      if(!active()||ticket!==epoch.current||guard.current.busy)return;
      const open=current.current;
      if(open?.mode==="edit"&&(!result.canWrite||!write))return denied();
      if(open?.row){
        const fresh=result.records.find(row=>row.id===open.row?.id);
        if(!fresh) return denied();
        if(open.mode==="view"&&(fresh.revision!==open.row.revision||!result.canWrite))select({mode:"view",row:fresh});
      }
      setIndex(result);setIssue("");
    } catch(e) {
      if(!active()||ticket!==epoch.current)return;
      if(e instanceof LedgerError&&e.code==="denied") return denied();
      if(current.current?.mode!=="edit"){select();setIndex(undefined);}
      setIssue("대장 목록을 확인하지 못했습니다. 연결을 확인하고 다시 시도해 주세요.");
    } finally {if(ticket===epoch.current)setLoading(false);}
  }
  useEffect(()=>{
    register(()=>void refresh(),()=>guard.current.dirty||guard.current.busy,()=>{
      if(guard.current.busy)return false;
      return !guard.current.dirty||window.confirm("작성 중인 내용을 버리고 다른 화면으로 이동할까요?");
    });
    void refresh();
    const tick=window.setInterval(()=>setToday(seoulToday()),60000);
    return ()=>{window.clearInterval(tick);epoch.current++;historyEpoch.current++;};
  },[api]);
  function saveDone(saved:LedgerRecord) {
    epoch.current++;setLoading(false);
    setIndex(old=>old?{...old,records:[saved,...old.records.filter(r=>r.id!==saved.id)]}:undefined);
    select();setFilters(emptyFilters);setPage(0);setMore(false);
    setNotice(saved.revision===1?"기록을 등록했습니다.":"변경 사항을 저장했습니다. "+saved.revision+"판", true);
    requestAnimationFrame(()=>heading.current?.focus());
    void refresh();
  }
  async function versions(row:LedgerRecord) {
    if(!active()||historyBusy||!canWrite)return;
    if(history){setHistory(undefined);return;}
    const token=++historyEpoch.current;
    setHistoryBusy(true);setExtraError("");
    try {
      const result=await api.history(row.id);
      if(!active()||token!==historyEpoch.current)return;
      setHistory(result);
      if(result[0].revision!==row.revision)setExtraError("더 최근에 저장된 기록이 있습니다. 목록에서 새로고침해 주세요.");
    } catch(e) {
      if(!active()||token!==historyEpoch.current)return;
      if(e instanceof LedgerError&&e.code==="denied")return denied();
      setExtraError("변경 이력을 조회하지 못했습니다. 다시 열어 주세요.");
    } finally {if(historyEpoch.current===token)setHistoryBusy(false);}
  }
  async function output(format:"excel"|"print",target?:LedgerRecord) {
    if(checking||!active()||!canWrite)return;
    const ticket=historyEpoch.current;
    setChecking(true);setExtraError("");
    try {
      const fresh=await api.list();
      if(!active()||ticket!==historyEpoch.current)return;
      if(!fresh.canWrite)return denied();
      const requested=target?[target]:ordered;
      const revisions=new Map(fresh.records.map(r=>[r.id,r.revision]));
      if(requested.some(r=>revisions.get(r.id)!==r.revision)||!target&&fresh.records.length!==rows.length) {
        select();setIndex(fresh);setNotice("대장이 변경되어 목록을 갱신했습니다. 내용을 확인한 후 다시 출력하세요.");return;
      }
      if(format==="excel"){
        const file=ledgerFile(kind,requested,seoulToday());
        const url=URL.createObjectURL(file),link=document.createElement("a");
        link.href=url;link.download=file.name;document.body.append(link);link.click();link.remove();
        window.setTimeout(()=>URL.revokeObjectURL(url),30000);
      }else{
        setChecked(true);
        requestAnimationFrame(()=>requestAnimationFrame(()=>{
          if(active()&&ticket===historyEpoch.current)window.print();
          setChecked(false);
        }));
      }
    }catch(e){
      if(!active()||ticket!==historyEpoch.current)return;
      if(e instanceof LedgerError&&e.code==="denied") return denied();
      setExtraError("출력 준비에 실패했습니다. 연결과 대장 권한을 확인한 뒤 다시 시도해 주세요.");
    }finally{setChecking(false);}
  }

  const detail=selected?.mode==="view"?selected.row:undefined;
  return <div className={"ol-app ol-"+kind+(checked?" ol-printing":"")}>
    <section className="ol-head">
      <div className="ol-heading">
        <div><span aria-hidden="true">{book.icon}</span><h1>{book.title}</h1>
          {index&&!canWrite&&<b className="ol-tag muted">열람 전용</b>}</div>
        {canWrite&&<button type="button" className="ol-primary" onClick={()=>select({mode:"edit",initial:newStatus(kind,tab)})}>
          <span aria-hidden="true">＋ </span>{book.button}</button>}
      </div>
      <Assist {...links}/>
      {index&&<div role="group" aria-label="대장 요약" className="ol-stats">
        {book.labels.map((label,i)=><button key={label} type="button" aria-pressed={i===metric}
          onClick={()=>change({...emptyFilters,metric:metric===i?0:i})} data-tone={i===2?"warning":"base"}>
          <span>{label}</span><strong>{kind==="volunteer"&&i===3?duration(minutesOf(rows)):rows.filter(r=>matchesMetric(kind,i,r.values,today)).length+"건"}</strong>
        </button>)}
      </div>}
    </section>
    {issue&&<div role="alert" className="ol-problem">{issue} <button type="button" disabled={loading} onClick={()=>void refresh()}>다시 시도</button></div>}
    {!index&&loading&&<p role="status">대장과 접근 권한을 확인하고 있습니다.</p>}
    {index&&<section className="ol-list">
      <div className="ol-tabs" role="group" aria-label={book.title+" 보기"}>{book.tabs.map((label,i)=>
        <button type="button" key={label} aria-pressed={i===tab} onClick={()=>change({...emptyFilters,tab:i})}>{label}</button>)}</div>
      <div className="ol-tools">
        <input type="search" aria-label="대장 검색" placeholder={book.search} value={query} maxLength={100} onChange={e=>change({query:e.target.value})}/>
        <select aria-label="상태 선택" value={status} onChange={e=>change({status:e.target.value})}>
          <option value="">모든 상태</option>{statuses(kind).map(s=><option key={s}>{s}</option>)}
        </select>
        <button type="button" aria-expanded={more} onClick={()=>setMore(!more)}>기간{start||end?" 적용":""} {more?"⌃":"⌄"}</button>
        <button type="button" aria-label="새로고침" title="새로고침" disabled={loading} onClick={()=>void refresh()}>↻</button>
      </div>
      {more&&<div className="ol-dates"><label>{book.date} 시작<input type="date" value={start} onChange={e=>change({start:e.target.value})}/></label>
        <label>{book.date} 종료<input type="date" value={end} onChange={e=>change({end:e.target.value})}/></label>
        {start&&end&&start>end&&<span className="ol-invalid" role="alert">종료일을 시작일 이후로 선택하세요.</span>}</div>}
      <div className="ol-bar">
        <h2 tabIndex={-1} ref={heading} aria-live="polite">{person?person.toUpperCase():metric?book.labels[metric]:book.tabs[tab]} · {ordered.length}건</h2>
        {kind==="volunteer"&&<span>확인 {minutesOf(ordered)}분</span>}
        <select aria-label="대장 정렬" value={sort} onChange={e=>change({sort:e.target.value})}>
          <option value="updated">최근 변경순</option><option value="recent">{book.date} 최신순</option><option value="due">{kind==="volunteer"?"미확인 활동일순":"기한순"}</option>
        </select>
        {(query||status||start||end||metric>0||person||tab!==0)&&<button type="button" onClick={()=>change(emptyFilters)}>초기화</button>}
        {canWrite&&!!ordered.length&&<div className="ol-out">
          <button type="button" disabled={checking||loading} onClick={()=>void output("print")}>인쇄</button>
          <button type="button" className="ol-sub" disabled={checking||loading} onClick={()=>void output("excel")}>엑셀 받기</button>
        </div>}
      </div>
      {notice&&<p className="ol-note" role="status" data-status-toast={toastMode}>{notice}</p>}
      {!selected&&extraError&&<p role="alert" className="ol-problem">{extraError}</p>}
      {!ordered.length?<div className="ol-empty">
        <strong>{rows.length?"조건에 맞는 기록이 없습니다.":canWrite?"등록된 기록이 없습니다.":"배정된 기록이 없습니다."}</strong>
        <p>{rows.length?"검색어나 기간을 바꾸거나 초기화해 주세요.":canWrite?book.note:"이 대장에서 내 계정에 배정된 기록만 볼 수 있습니다."}</p>
      </div>:grouped?<People rows={ordered} choose={code=>change({tab:0,person:code})}/>:
        <Rows kind={kind} today={today} rows={visible} open={row=>select({mode:"view",row})}/>}
      {!grouped&&pages>1&&<div className="ol-pages"><button type="button" disabled={!position} onClick={()=>{setPage(position-1);heading.current?.focus();}}>이전</button>
        <span>{position+1} / {pages}</span><button type="button" disabled={position+1>=pages} onClick={()=>{setPage(position+1);heading.current?.focus();}}>다음</button></div>}
    </section>}
    {index&&selected?.mode==="edit"&&canWrite&&<LedgerEditor kind={kind} client={client} scope={scope} active={active} canDraft={canDraft} guard={guard.current}
      canAssign={canAssign} index={index} previous={selected.row} initial={selected.initial} api={api} saved={saveDone} denied={denied} onClose={()=>{select();void refresh();}}/>}
    {index&&detail&&<LedgerDialog title={book.title+" 상세"} close={()=>select()}>
      <div className="ol-body">
        <div className="ol-detail-head"><h3>{detail.values.title}</h3><p>대장번호 <strong>{ledgerReference(kind,detail.id)}</strong> · {detail.revision}판 · {stamp(detail.updatedAt)} 변경</p></div>
        {detail.values.files&&<OfficialDocuments key={detail.revision} row={detail} client={client} scope={scope} active={active} denied={denied}/>}
        <Facts kind={kind} row={detail}/>
        {canWrite&&(detail.values.direction!=="수신"||detail.assigneeId)&&<p className="ol-access">추가 열람 담당자 · {detail.assigneeId?index.assignees.find(p=>p.id===detail.assigneeId)?.name??"이전 지정 계정":"지정 없음"}</p>}
        {extraError&&<p className="ol-problem" role="alert">{extraError}</p>}
        {history&&<section className="ol-history"><h3>변경 이력</h3>
          {history.map(record=><details key={record.revision}>
            <summary>{record.revision}판 · {stamp(record.updatedAt)} · {record.reason}</summary>
            <Facts kind={kind} row={record}/></details>)}</section>}
      </div>
      <footer>{canWrite&&<>
        <button type="button" disabled={historyBusy} onClick={()=>void versions(detail)}>{history?"이력 닫기":"변경 이력"}</button>
        <button type="button" disabled={checking} onClick={()=>void output("print",detail)}>인쇄</button>
        <button type="button" className="ol-primary" onClick={()=>select({mode:"edit",row:detail,initial:{}})}>수정</button></>}</footer>
    </LedgerDialog>}
    {checked&&!detail&&<div className="ol-paper"><h1>{book.title} 대장</h1><p>기준일 {today} · {ordered.length}건 {kind==="volunteer"?" · 확인 "+minutesOf(ordered)+"분":""}</p>
      <Rows kind={kind} rows={ordered} open={()=>{}} today={today}/></div>}
  </div>;
}
