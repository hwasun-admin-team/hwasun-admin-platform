import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useResultNotice } from "./status-toast-view";
import type { SupabaseClient } from "@supabase/supabase-js";
import { accessUUID } from "./account-access-model";
import {CatalogEditor,FormVersions,combineForms,type CatalogForm} from "./work-form-catalog-manager";
import { SupabaseFoundationRepository, type FoundationScope } from "./foundation-cloud-repository";
import { approvedTemplates, copyName, matchesApprovedTemplate, templatePeriod, type ApprovedTemplate } from "./approved-templates";
import { seoulToday } from "./directory-presentation";
import { workFormsApi, WorkFormsError, type WorkFolder, type WorkIndex, type WorkFile, type FormEntry } from "./work-forms-api";
import { formRoutes, type FormDestination } from "./work-forms-links";
import { type WorkTemplate } from "./work-forms-catalog";
import { templateFile } from "./work-forms-export";
import { FileActionDialog, Preview, type FormAction } from "./work-forms-dialog";
import {FilePreview,type PreviewSource} from "./work-form-preview";
import "./work-forms.css";
import { WorkFormStorage, copySharedForm } from "./work-form-storage";
import { searchCatalog, searchFiles, searchApproved } from "./work-forms-search";
import { CardPages, FormsOverview, registrationDate, uploadStamp } from "./work-form-overview";
import "./work-form-overview.css";

type Props = {
  client: SupabaseClient; scope: FoundationScope; active: ()=>boolean; destinations: FormDestination[];
  foundationAllowed: boolean; onRefresh: (refresh:()=>void)=>void;
};
type View = "basic" | "summary" | WorkFolder["scope"];
type FileView=PreviewSource&({entry:CatalogForm}|{stored:WorkFile});
type Registration="all"|"uploaded"|"missing";
type FolderSelection={view:View;group:string;folderId:string;registration:Registration;onlyStars:boolean};
function initialSelection(key:string):Partial<FolderSelection> {
  // A link from another workspace always opens its own related forms.
  if(new URLSearchParams(location.search).has("formSource"))return {};
  try {
    const saved=JSON.parse(sessionStorage.getItem(key)??"null");
    if(saved?.view==="private"||saved?.view==="shared")
      return {view:saved.view,folderId:accessUUID(saved.folderId)?saved.folderId:""};
    if(saved?.view==="basic"||saved?.view==="summary")return {
      view:saved.view,
      group:typeof saved.group==="string"&&saved.group.length<=60?saved.group:"",
      registration:saved.registration==="uploaded"||saved.registration==="missing"?saved.registration:"all",
      onlyStars:saved.onlyStars===true,
    };
  } catch { /* Storage is optional. */ }
  return {};
}
const PdfEditor=lazy(()=>import("./work-form-pdf").then(m=>({default:m.WorkFormPdf})));
const icons = ["🗓️","📚","🧮","📦","📑","🗂️"];
const today = () => seoulToday(new Date());
function save(blob:Blob,name:string) {
  const url=URL.createObjectURL(blob);
  const link=document.createElement("a");
  link.href=url; link.download=name;
  document.body.append(link); link.click(); link.remove();
  window.setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function favorites(key:string):string[] {
  try {
    const raw=JSON.parse(localStorage.getItem(key)??"[]");
    return Array.isArray(raw)?raw.filter(id=>typeof id==="string"&&id.length<=100):[];
  } catch {return [];}
}
export function WorkForms({client,scope,active,destinations,foundationAllowed,onRefresh}:Props) {
  const api=useMemo(()=>workFormsApi(client,scope,active),[client,scope,active]);
  const [changes,setChanges]=useState<FormEntry[]>([]);
  const [catalogError,setCatalogError]=useState(false);
  const [editing,setEditing]=useState<CatalogForm|"new">();
  const [historyId,setHistoryId]=useState("");
  const [pdf,setPdf]=useState<File>();
  const all=useMemo(()=>combineForms(changes),[changes]);
  const groups=Array.from(new Set(all.map(t=>t.group)));
  const history=all.find(t=>t.id===historyId);
  const selectionKey="hwasun.blank-selection."+scope.projectId+"."+scope.userId;
  const [initial]=useState(()=>initialSelection(selectionKey));
  const [view,setView]=useState<View>(initial.view??"basic");
  const catalogView=view==="basic"||view==="summary";
  const [folderId,setFolderId]=useState(initial.folderId??"");
  const [index,setIndex]=useState<WorkIndex>();
  const [failure,setFailure]=useState<WorkFormsError>();
  const [loading,setLoading]=useState(true);
  const [message,setMessage, toastMode] = useResultNotice();
  const [error,setError]=useState("");
  const searchBox=useRef<HTMLInputElement>(null);
  const [query,setQuery]=useState("");
  const [source,setSource]=useState(()=>destinations.find(d=>d.id===new URLSearchParams(location.search).get("formSource")));
  const [group,setGroup]=useState(initial.group??"");
  const [registration,setRegistration]=useState<Registration>(initial.registration??"all");
  const [fileView,setFileView]=useState<FileView>();
  const favKey="hwasun.blank-favorites."+scope.projectId+"."+scope.userId;
  const [stars,setStars]=useState(()=>favorites(favKey));
  const [onlyStars,setOnlyStars]=useState(initial.onlyStars??false);
  const [preview,setPreview]=useState<WorkTemplate>();
  const [action,setAction]=useState<FormAction>();
  const [busy,setBusy]=useState(false);
  const epoch=useRef(0);
  const [approved,setApproved]=useState<ApprovedTemplate[]>();
  const [approvalError,setApprovalError]=useState(false);
  const [reading,setReading]=useState(false);
  const approvalEpoch=useRef(0);
  const previousFocus=useRef<HTMLElement|null>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  function clearApproved() {
    approvalEpoch.current++;
    setApproved(undefined);setApprovalError(false);setReading(false);
  }
  function denied() {
    setFileView(undefined);epoch.current++;setEditing(undefined);setHistoryId("");setPdf(undefined);setChanges([]);clearApproved(); setLoading(false);setIndex(undefined);setAction(undefined);setPreview(undefined);
    setError("");setMessage("");setQuery("");setFailure(new WorkFormsError("denied"));
  }
  async function refresh() {
    if(!active()) return;
    const token=++epoch.current;
    setFileView(undefined);
    clearApproved();setLoading(true);setError("");
    try {
      const result=await api.list();
      if(!active()||epoch.current!==token)return;
      setIndex(result);setFailure(undefined);
      if(!result.canManage)setEditing(undefined);
      let fresh:FormEntry[];
      try {fresh=await api.catalog();}
      catch(e) {
        if(!active()||epoch.current!==token)return;
        if(e instanceof WorkFormsError&&e.code==="denied")return denied();
        setCatalogError(true);setChanges([]);setHistoryId("");setPdf(undefined);return;
      }
      if(active()&&epoch.current===token){setChanges(fresh);setCatalogError(false);}
    } catch(e) {
      if(!active()||epoch.current!==token) return;
      if(e instanceof WorkFormsError&&e.code==="denied") return denied();
      setCatalogError(true);setChanges([]);setHistoryId("");setPdf(undefined);setIndex(undefined);setFailure(new WorkFormsError("failed"));
    } finally {if(active()&&epoch.current===token) setLoading(false);}
  }
  useEffect(()=>{
    onRefresh(()=>void refresh());void refresh();
    return ()=>{epoch.current++;approvalEpoch.current++;};
  },[api]);
  const validGroup=!group||groups.includes(group);
  useEffect(()=>{
    if(source||loading||!index||!active()||(catalogView&&catalogError))return;
    // Wait for both the account's folder list and the edited catalog before
    // invalidating a saved selection. Never store queries or document data.
    if(!validGroup){setGroup("");return;}
    if(folderId&&!index.folders.some(f=>f.scope===view&&f.id===folderId)){setFolderId("");return;}
    const selection:FolderSelection={view,group,folderId,registration,onlyStars};
    try {sessionStorage.setItem(selectionKey,JSON.stringify(selection));}
    catch { /* Keep the current selection in memory if storage is disabled. */ }
  },[selectionKey,source,loading,index,active,view,catalogError,validGroup,group,folderId,registration,onlyStars]);
  function selectGroup(value:string) {
    setGroup(value);setSource(undefined);
    const url=new URL(location.href);
    if(url.searchParams.has("formSource")){
      url.searchParams.delete("formSource");
      window.history.replaceState(window.history.state,"",url);
    }
  }
  function reset() {setRegistration("all");setQuery("");setOnlyStars(false);selectGroup("");setFolderId("");}
  function switchView(v:View) {
    if(v===view) return;
    clearApproved();
    if(!catalogView||(v!=="basic"&&v!=="summary")) reset();
    setError("");setMessage("");setView(v);
  }
  function saved(result:string,folder?:WorkFolder) {
    if(!active()) return;
    setAction(undefined);reset();
    if(folder) {setView(folder.scope);setFolderId(folder.id);}
    setMessage(result, true);void refresh();
    requestAnimationFrame(()=>heading.current?.focus());
  }
  function copyToPrivate(t:CatalogForm) {
    if(!index||busy||loading||!active())return;
    if(!preview&&!fileView)previousFocus.current=document.activeElement as HTMLElement;
    setAction({op:"copy",template:{title:t.title,filename:t.versions[0]?.file.name},original:()=>getTemplate(t)});
    setPreview(undefined);setFileView(undefined);
  }
  function closeCopy() {
    setAction(undefined);
    if(action?.op==="copy") requestAnimationFrame(()=>previousFocus.current?.focus());
  }
  function favorite(t:CatalogForm) {
    const next=stars.includes(t.id)?stars.filter(id=>id!==t.id):[...stars,t.id];
    setStars(next);
    try {localStorage.setItem(favKey,JSON.stringify(next));}
    catch {setMessage("즐겨찾기는 이 화면을 닫기 전까지만 유지됩니다.");}
  }
  async function readApproved(form?:ApprovedTemplate,editPdf=false) {
    if(!active()||!foundationAllowed||reading||!index||view!=="shared") return;
    const token=++approvalEpoch.current;
    setReading(true);setApprovalError(false);
    const repo=new SupabaseFoundationRepository(client);
    try {
      if(form) {
        const data=await repo.download(scope,form.id,form.versionId,
          (item,version,role)=>matchesApprovedTemplate(form,item,version,role,scope.projectId,today()));
        if(active()&&token===approvalEpoch.current){
          const file=new File([new Uint8Array(data.bytes)],copyName(form),{type:data.item.mime});
          if(editPdf)setPdf(file);else save(file,file.name);
        }
      } else {
        const list=approvedTemplates(await repo.list(scope),scope.projectId,today());
        if(active()&&token===approvalEpoch.current) setApproved(list);
      }
    } catch {
      if(active()&&token===approvalEpoch.current) {setApproved(undefined);setApprovalError(true);}
    } finally {repo.dispose();if(active()&&token===approvalEpoch.current) setReading(false);}
  }
  function catalogSaved(item:FormEntry,info:string){
    if(!active())return;
    setEditing(undefined);setHistoryId("");setError("");setMessage(info, true);
    setChanges(prev=>[...prev.filter(p=>p.id!==item.id),item]);
    if(view!=="summary"){reset();setGroup(item.group);}
    else if((group&&item.group!==group)||registration==="missing"&&item.versions.length||onlyStars&&!stars.includes(item.id)||query.trim()&&!searchCatalog([item],query).results.length||source&&!formRoutes[source.id].includes(item.id))reset();
    void refresh();
    requestAnimationFrame(()=>heading.current?.focus());
  }
  async function runFile(task:()=>Promise<File>,edit=false) {
    if(!active()||busy)return;
    const ticket=epoch.current;
    setError("");setMessage("");setBusy(true);
    try{
      const file=await task();
      if(active()&&ticket===epoch.current){
        if(edit){setFileView(undefined);setPdf(file);}else save(file,file.name);
      }
    }catch(e){
      if(!active()||ticket!==epoch.current)return;
      if(e instanceof WorkFormsError&&e.code==="denied")return denied();
      setError(e instanceof WorkFormsError?e.message:"파일을 준비하지 못했습니다. 다시 시도해 주세요.");
      if(e instanceof WorkFormsError&&e.code==="stale"){setPreview(undefined);setMessage("서식이 변경되었습니다. 최신본을 확인한 뒤 다시 내려받으세요.");void refresh();}
    }finally{if(active())setBusy(false);}
  }
  function getStored(f:WorkFile,edit=false){
    return runFile(async()=>new File([await api.download(f)],f.name,{type:f.mime}),edit);
  }
  async function getTemplate(t:CatalogForm,version?:number,xlsx=false):Promise<File>{
    // Published files are rechecked before and after reading in downloadVersion.
    if(version===undefined&&!t.versions.length){
      const recent=(await api.catalog()).find(r=>r.id===t.id);
      if((recent?.revision??0)!==t.revision)throw new WorkFormsError("stale");
    }
    const n=version??t.versions[0]?.version??0;
    if(n)return api.downloadVersion(t,n);
    if(!t.base)throw new WorkFormsError("stale");
    const base={...t.base,title:version===0?t.base.title:t.title};
    const file=xlsx?templateFile(base):await (await import("./work-form-hangul")).hangulTemplateFile(base);
    if(version===undefined&&((await api.catalog()).find(r=>r.id===t.id)?.revision??0)!==t.revision)throw new WorkFormsError("stale");
    return file;
  }
  function receive(t:CatalogForm,edit=false){return runFile(()=>getTemplate(t),edit);}
  function showItem(t:CatalogForm){
    previousFocus.current=document.activeElement as HTMLElement;
    setError("");
    const latest=t.versions[0];
    if(latest){
      setFileView({entry:t,title:t.title,name:latest.file.name,version:latest.version,load:()=>getTemplate(t)});
    }else if(t.base){
      setPreview({...t.base,title:t.title,group:t.group,description:t.description});
    }
  }
  function showStored(f:WorkFile){
    previousFocus.current=document.activeElement as HTMLElement;
    setError("");
    setFileView({stored:f,title:f.title,name:f.name,load:async()=>new File([await api.download(f)],f.name,{type:f.mime})});
  }
  function receiveView(v:FileView,edit=false){
    return "entry" in v?receive(v.entry,edit):getStored(v.stored,edit);
  }
  const previewItem=preview&&all.find(t=>t.id===preview.id&&!t.versions.length);
  const folders=(index?.folders??[]).filter(f=>f.scope===view);
  const folder=folders.find(f=>f.id===folderId);
  const byScope=(v:View)=>index?.files.filter(file=>index.folders.some(f=>f.id===file.folderId&&f.scope===v))??[];
  const scopeRows=all.filter(t=>(!source||formRoutes[source.id].includes(t.id))&&(!onlyStars||stars.includes(t.id)));
  if(view==="summary"&&!query.trim())scopeRows.sort((a,b)=>registrationDate(b)-registrationDate(a));
  const {results,relatedIds,categoryIds}=searchCatalog(scopeRows,query);
  const matchLabel=(item:CatalogForm)=>categoryIds.has(item.id)?"분류 일치":relatedIds.has(item.id)?"관련 항목":"";
  const inFolder=results.filter(t=>!group||t.group===group);
  const added=inFolder.filter(t=>t.versions.length).length;
  const fitsRegistration=(t:CatalogForm)=>registration==="all"||!!t.versions.length===(registration==="uploaded");
  const visible=inFolder.filter(fitsRegistration);
  const counted=results.filter(fitsRegistration);
  const options=[["all","전체",inFolder.length],["uploaded","등록됨",added],["missing","미등록",inFolder.length-added]] as const;
  const visibleFiles=searchFiles(byScope(view).filter(f=>!folder||f.folderId===folder.id),folders,query);
  const approvedResults=searchApproved(approved??[],query);
  const latestUpload=inFolder.reduce<string|undefined>((at,item)=>{
    const file=item.versions[0]?.file;
    return file&&(!at||registrationDate(item)>Date.parse(at))?file.uploadedAt:at;
  },undefined);
  const resultKey=JSON.stringify([query,registration,onlyStars,group,source?.id]);
  const suggestions=query.trim()&&!visible.length?scopeRows.filter(t=>(!group||t.group===group)&&fitsRegistration(t)).slice(0,3):[];
  const shared=view==="shared";
  const write=!!index&&(!shared||index.canManage);
  const controlsDisabled=loading||busy;
  const ledgerLinks=(t:CatalogForm)=>destinations.filter(link=>["DOC-02","OPS-04","OPS-05"].includes(link.id)&&formRoutes[link.id].includes(t.id)).map(link=>
            <a className="wf-ledger-link" key={link.id} href={link.href} target="_blank" rel="noopener">{link.title} 대장 열기 ↗</a>);
  const retry=<button type="button" disabled={loading} onClick={()=>void refresh()}>다시 시도</button>;
  const noResults=<div className="wf-empty">
    <strong>{catalogView?"조건에 맞는 서식이 없습니다.":"조건에 맞는 파일이 없습니다."}</strong>
    <button type="button" onClick={reset}>전체 보기</button>
    {catalogView&&!!suggestions.length&&<div className="wf-suggestions">이 범위의 서식
      {suggestions.map(t=><button key={t.id} type="button" onClick={()=>{setQuery(t.title);searchBox.current?.focus();}}>{t.title}</button>)}
    </div>}
  </div>;
  if(failure?.code==="denied") return <div className="wf-app"><p role="alert">{failure.message}</p>{retry}</div>;
  if(!index&&!failure) return <div className="wf-app"><p role="status">접근 권한과 서식함을 확인하고 있습니다.</p></div>;
  return <div className="wf-app">
    <section className="wf-head">
      <div className="wf-heading"><span aria-hidden="true">🗂️</span>
        <div><h1 tabIndex={-1} ref={heading}>공유 업무 서식 보관함</h1>
          {view==="private"&&<p>내 계정에서만 열 수 있습니다.</p>}</div>
      </div>
      <div className="wf-tabs" role="group" aria-label="서식함 선택">
        {([["basic","기본 서식"],["summary","요약"],["shared","기관 공유"],["private","내 폴더"]] as const).map(([v,title])=>
          <button type="button" key={v} aria-pressed={v===view} onClick={()=>switchView(v)}>{v==="summary"&&<svg width="17" height="17" viewBox="0 0 20 20" stroke="currentColor" fill="none" strokeWidth="1.6" aria-hidden="true"><rect x="2" y="3" width="16" height="14" rx="2"/><path d="M2 8h16M2 12.5h16M8 8v9"/></svg>}{title} {v!=="summary"&&<b>{v==="basic"?catalogError||failure||loading?"–":all.length:index?byScope(v).length:"–"}</b>}</button>)}
      </div>
    </section>
    {failure&&<div className="wf-row" role="alert">보관함을 확인하지 못했습니다. {retry}</div>}
    {message&&<div role="status" data-status-toast={toastMode} className="wf-message">{message}</div>}
    {error&&<div role="alert">{error}</div>}
    {(index||catalogView)&&<div className="wf-toolbar">
      <input ref={searchBox} type="search" aria-label="서식 검색" maxLength={120} placeholder={catalogView?"서식명, 업무 또는 항목 검색":"파일 이름, 설명 또는 폴더 검색"} value={query} onChange={e=>setQuery(e.target.value)}/>
      {catalogView?<>
        <select className={view==="summary"?"wf-summary-filter":"wf-mobile-folder"} aria-label="업무 분류" value={group} onChange={e=>selectGroup(e.target.value)}>
          <option value="">📁 전체 폴더 ({counted.length})</option>{groups.map(g=><option key={g} value={g}>{g} ({counted.filter(t=>t.group===g).length})</option>)}
        </select>
        <button type="button" aria-pressed={onlyStars} onClick={()=>setOnlyStars(!onlyStars)}><span aria-hidden="true">★ </span>즐겨찾기 {all.filter(t=>stars.includes(t.id)).length}</button>
        {index?.canManage&&<button type="button" className="wf-primary" disabled={controlsDisabled||catalogError} onClick={()=>setEditing("new")}><span aria-hidden="true">＋</span> 서식 추가</button>}
      </>:<>
        <button type="button" disabled={loading} onClick={()=>void refresh()}>새로고침</button>
        {write&&<button type="button" className="wf-primary" disabled={controlsDisabled} onClick={()=>setAction({op:"create",scope:view})}>새 폴더</button>}
      </>}
    </div>}
    {query.trim()&&<div className="wf-hits" role="status">
      {catalogView?"서식 "+visible.length+"건":"파일 "+visibleFiles.length+"건"+(shared&&approved?" · 승인본 "+approvedResults.length+"건":"")}
      <button type="button" className="wf-tiny" onClick={()=>{setQuery("");searchBox.current?.focus();}}>검색어 지우기</button>
    </div>}
    {catalogView?<>
      {source&&<div className="wf-source"><a href={source.href} target="_blank" rel="noopener">{source.title} ↗</a> 관련 서식 <button type="button" onClick={reset}>전체 보기</button></div>}
      {loading&&!changes.length?<p role="status">서식을 확인하고 있습니다.</p>:catalogError||failure?(!failure&&<p role="alert">최신 서식을 확인하지 못했습니다. {retry}</p>):<>
      <div className="wf-registration">
        <div role="group" aria-label="파일 등록 여부">
          {options.map(([id,label,n])=><button key={id} type="button" aria-pressed={registration===id}
            onClick={()=>setRegistration(id)}>{label} <b>{n}</b></button>)}
        </div>
        {view==="summary"?<small className="wf-latest">{latestUpload?
          <>최근 등록 <time dateTime={latestUpload}>{uploadStamp(latestUpload)}</time></>:"등록된 파일 없음"}</small>
          :<small>미등록 서식은 기본 한글 파일로 받을 수 있습니다.</small>}
      </div>
      {view==="summary"?(visible.length?<FormsOverview key={resultKey} rows={visible} disabled={controlsDisabled}
        canManage={!!index?.canManage} stars={stars} matchLabel={matchLabel} preview={showItem} history={setHistoryId}
        edit={setEditing} receive={receive} copy={copyToPrivate} favorite={favorite} links={ledgerLinks}/>:noResults):
      <div className="wf-catalog">
        <nav className="wf-category" aria-label="서식 폴더">
          <button type="button" aria-pressed={!group} onClick={()=>selectGroup("")}><span>🗂️ 전체 서식</span><b>{counted.length}</b></button>
          {groups.map(g=><button key={g} type="button" aria-pressed={group===g} onClick={()=>selectGroup(g)}>
            <span>📁 {g}</span><b>{counted.filter(t=>t.group===g).length}</b></button>)}
        </nav>
        {visible.length===0?noResults:<CardPages key={resultKey} rows={visible} title={group||"전체 서식"} render={t=>{
          const latest=t.versions[0], isPdf=latest?.file.mime==="application/pdf";
          const format=latest?latest.file.name.split(".").pop()?.toUpperCase():"HWPX";
          return <article key={t.id} className="wf-card">
          <div className="wf-row wf-card-top"><span className="wf-label"><span aria-hidden="true">{icons[groups.indexOf(t.group)]??"📄"}</span> {t.group}</span>
            <button type="button" className="wf-collect" disabled={controlsDisabled} title="내 폴더에 복사"
              aria-label={t.title+" 내 폴더에 복사"} onClick={()=>copyToPrivate(t)}>
              <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 7V5a1.5 1.5 0 0 1 1.5-1.5H10l2.5 3h7A1.5 1.5 0 0 1 21 8v10.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>
                <path d="M12 10v7m-3.5-3.5h7"/>
              </svg>
            </button>
            <button type="button" className="wf-star" aria-label={t.title+" 즐겨찾기 "+(stars.includes(t.id)?"해제":"추가")}
              aria-pressed={stars.includes(t.id)} onClick={()=>favorite(t)}>{stars.includes(t.id)?"★":"☆"}</button>
          </div>
          <h3><button type="button" onClick={()=>showItem(t)}>{t.title}</button></h3>
          {matchLabel(t)&&<small className="wf-relation">{matchLabel(t)}</small>}
          {latest&&<p className="wf-filename">{latest.file.name}</p>}
          {t.description&&<p>{t.description}</p>}
          {ledgerLinks(t)}
          <div className="wf-card-info">
            <small className={latest?"is-uploaded":""}>{latest?"등록됨 · "+format+" "+latest.version+"판":"미등록 · HWPX"}</small>
            {latest&&<button type="button" onClick={()=>setHistoryId(t.id)}>버전 기록</button>}
            {index?.canManage&&<button type="button" disabled={controlsDisabled} onClick={()=>setEditing(t)}>수정</button>}
          </div>
          <div className="wf-actions">
            <button type="button" disabled={controlsDisabled} onClick={()=>showItem(t)}>미리보기</button>
            {isPdf&&<button type="button" disabled={controlsDisabled} onClick={()=>void receive(t,true)}>PDF 작성</button>}
            <button type="button" className="wf-soft" disabled={controlsDisabled} onClick={()=>void receive(t)}>다운로드 받기</button>
          </div>
        </article>}}/>}
      </div>}</>}
    </>:index&&<>
      {shared&&foundationAllowed&&<div className="wf-approved">
        <div className="wf-row"><h2>보호자료실 승인본</h2>
          <button type="button" disabled={reading} onClick={()=>approved?clearApproved():void readApproved()}>{reading?"확인 중…":approved?"접기":approvalError?"다시 확인":"승인본 확인"}</button>
        </div>
        {approvalError&&<p role="alert">원본의 권한이나 승인 상태를 확인하지 못했습니다. 보호자료실 접근 권한을 확인하고 다시 시도해 주세요.</p>}
        {approved&&<><p>현재 적용할 수 있는 승인된 빈 양식만 표시합니다.</p>
          {!approved.length&&<p>열람할 수 있는 승인본이 없습니다.</p>}
          {!!approved.length&&!approvedResults.length&&<p>검색어와 일치하는 승인본이 없습니다.</p>}
          {approvedResults.map(f=><div key={f.id} className="wf-list-file"><div><strong>{f.title}</strong><p>{f.revision}판 · {templatePeriod(f)}</p></div>
            {f.extension==="pdf"&&<button type="button" disabled={reading} onClick={()=>void readApproved(f,true)}>PDF 작성</button>}
            <button type="button" disabled={reading} onClick={()=>void readApproved(f)}>작성용 사본 받기</button></div>)}</>}
      </div>}
      <WorkFormStorage key={view} scope={view} index={index} folder={folder} visibleFiles={visibleFiles}
        search={!!query.trim()} reset={reset} disabled={controlsDisabled} selectFolder={setFolderId} onAction={next=>{
          if(next.op==="copy")previousFocus.current=document.activeElement as HTMLElement;
          setAction(next);
        }}
        showStored={showStored} getStored={getStored} api={api}/>
    </>}
    {fileView&&<FilePreview source={fileView} close={()=>setFileView(undefined)} denied={denied}
      busy={busy} error={error} download={()=>void receiveView(fileView)}
      edit={/\.pdf$/i.test(fileView.name)?()=>void receiveView(fileView,true):undefined}
      copy={"entry" in fileView?()=>copyToPrivate(fileView.entry):
        shared&&index&&byScope("shared").some(f=>f.id===fileView.stored.id)?()=>{
          if(controlsDisabled||!active())return;
          setAction(copySharedForm(api,fileView.stored));setFileView(undefined);
        }:undefined}
      stale={()=>{setMessage("원본이 변경되어 목록을 갱신했습니다. 최신 서식을 다시 선택하세요.");void refresh();}}/>}
    {pdf&&<Suspense fallback={<p role="status">PDF 편집기를 불러오고 있습니다.</p>}><PdfEditor key={pdf.name} file={pdf} active={active} onClose={()=>setPdf(undefined)}/></Suspense>}
    {editing&&index?.canManage&&<CatalogEditor entry={editing==="new"?undefined:editing} selected={group} all={all} api={api} active={active} denied={denied}
      close={()=>setEditing(undefined)} saved={catalogSaved}/>}
    {history&&<FormVersions entry={history} api={api} active={active} denied={denied} canManage={!!index?.canManage}
      saved={catalogSaved} close={()=>setHistoryId("")} getFile={async version=>{
        const file=await getTemplate(history,version);if(active())save(file,file.name);
      }}/>}
    {preview&&previewItem&&<Preview item={preview} links={destinations} close={()=>setPreview(undefined)} download={()=>void receive(previewItem)}
      excel={()=>void runFile(()=>getTemplate(previewItem,undefined,true))} error={error} busy={busy}
      copy={index&&!loading?()=>copyToPrivate(previewItem):undefined}/>}
    {action&&<FileActionDialog action={action} folders={index?.folders??[]} api={api} saved={saved} denied={denied} onClose={closeCopy}/>}
  </div>;
}
