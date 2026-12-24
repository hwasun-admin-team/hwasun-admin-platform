import {useEffect, useMemo, useRef, useState, type ReactNode} from "react";
import type {SupabaseClient} from "@supabase/supabase-js";
import {inspectOfficialFile,officialFileAccept,officialFileCount,OfficialFileError,officialFiles,officialTotalLimit,
  type OfficialFile, type OfficialFileKind} from "./official-files";
import {officialAudiences,receivedScope,type LedgerRecord} from "./office-ledger-model";
import "./incoming-official.css";

type Session={client:SupabaseClient; scope:{userId:string;projectId:string}; active:()=>boolean; denied:()=>void};
type Selected={id:string;name:string;size:number;kind:OfficialFileKind;file?:File};
const idsOf=(files:Selected[])=>files.map(f=>f.id).join(",");
const message=(e:unknown)=>e instanceof OfficialFileError?e.message:"파일을 확인하지 못했습니다. 다시 시도해 주세요.";

function useOriginals({client,scope,active,denied}:Session,id:string,expected="") {
  const api=useMemo(()=>officialFiles(client,scope,active),[client,scope,active]);
  const [loaded,setLoaded]=useState<OfficialFile[]>([]);
  const [issue,setIssue]=useState("");
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let live=true;
    setIssue("");setLoaded([]);
    if(expected) void api.list(id).then(files=>{
      if(!live||!active())return;
      if(idsOf(files)!==expected)throw new OfficialFileError("stale");
      setLoaded(files);
    }).catch(e=>{
      if(!live||!active())return;
      if(e instanceof OfficialFileError&&e.code==="denied")return denied();
      setIssue(message(e));
    });
    return ()=>{live=false;};
  },[api,id,expected,attempt]);
  const waiting=!!expected&&idsOf(loaded)!==expected;
  const status=issue?<div className="ol-problem" role="alert">{issue} <button type="button" onClick={()=>setAttempt(n=>n+1)}>다시 시도</button></div>:
    waiting?<p role="status">첨부 자료 확인 중…</p>:null;
  return {api,status,loaded:expected?loaded:[]};
}

function FileList({files,action}:{files:Selected[];action:(file:Selected,i:number)=>ReactNode}) {
  return <ul className="ol-doc-list">{files.map((f,i)=><li key={f.id}>
    <b>{i?"붙임 "+i:"본문"}</b><span>{f.name}<small>{f.size<1048576?Math.ceil(f.size/1024)+" KB":(f.size/1048576).toFixed(1)+" MB"}</small></span>
    {action(f,i)}
  </li>)}</ul>;
}

export function OfficialDocuments(props:Session&{row:LedgerRecord}) {
  const {row,active,denied}=props;
  const {api,status,loaded}=useOriginals(props,row.id,row.values.files);
  const [busy,setBusy]=useState("");
  const [failure,setFailure]=useState("");
  const open=useRef(true);
  useEffect(()=>{open.current=true;return ()=>{open.current=false;};},[]);
  async function download(item:OfficialFile) {
    if(busy||!active())return;
    setBusy(item.id);setFailure("");
    try {
      const file=await api.download(row.id,item);
      if(!active()||!open.current)return;
      const link=document.createElement("a"),url=URL.createObjectURL(file);
      link.href=url;link.download=file.name;document.body.append(link);link.click();link.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),30000);
    } catch(e) {
      if(!active()||!open.current)return;
      if(e instanceof OfficialFileError&&e.code==="denied")return denied();
      setFailure(message(e));
    } finally {if(open.current)setBusy("");}
  }
  return <div className="ol-doc-view">
    {status||<FileList files={loaded} action={(file,i)=><button type="button" disabled={!!busy}
      aria-label={file.name+" 내려받기"} onClick={()=>void download(loaded[i])}>{file.id===busy?"확인 중…":"내려받기"}</button>}/>}
    {failure&&<p className="ol-problem" role="alert">{failure}</p>}
  </div>;
}

type Mode="initial"|"attachments"|"replace";
export function useIncomingPapers(props:Session&{id:string;previous?:LedgerRecord;title:string;changeTitle:(text:string)=>void;mark:()=>void;locked:boolean}) {
  const {id,previous,active,changeTitle,mark,locked}=props;
  const {api,status,loaded}=useOriginals(props,id,previous?.values.files);
  const [draft,setDraft]=useState<Selected[]>();
  const files:Selected[]=draft??loaded;
  const [feedback,setFeedback]=useState("");
  const [candidate,setCandidate]=useState("");
  const [problem,setProblem]=useState("");
  const [validating,setValidating]=useState(false);
  const [reading,setReading]=useState(false);
  const [drag,setDrag]=useState(false);
  const title=useRef(props.title);title.current=props.title;
  const automatic=useRef<string>("");
  const scan=useRef<AbortController|undefined>(undefined);
  const live=useRef(true);
  const staged=useRef(new Set<string>()),uploaded=useRef(new Set<string>());
  const picker=useRef<HTMLInputElement>(null),replacement=useRef<HTMLInputElement>(null);
  useEffect(()=>{live.current=true;return ()=>{live.current=false;scan.current?.abort();};},[]);
  function stop() {
    scan.current?.abort();setReading(false);setCandidate("");setFeedback("");
  }
  function acceptTitle(text:string) {
    changeTitle(text);automatic.current=text;setCandidate("");
    setFeedback("첫 페이지에서 읽은 제목입니다. 내용을 확인해 주세요.");
  }
  async function recognize(file:File) {
    stop();
    const job=new AbortController();scan.current=job;
    setReading(true);
    let result="";
    try {
      const {extractOfficialTitle}=await import("./official-title");
      if(!job.signal.aborted)result=await extractOfficialTitle(file,job.signal);
    } catch { /* Manual title entry remains available. */ }
    if(!active()||job.signal.aborted||!live.current)return;
    setReading(false);
    if(!result)setFeedback("제목을 찾지 못했습니다. 직접 입력해 주세요.");
    else if(!title.current.trim()||title.current===automatic.current)acceptTitle(result);
    else if(title.current!==result)setCandidate(result);
  }
  function discard(f:Selected) {
    if(!staged.current.delete(f.id))return;
    uploaded.current.delete(f.id);
    void api.cancel(id,f.id).catch(()=>{/* Never issue a direct delete on a failed cancellation. */});
  }
  async function choose(selected:File[],mode:Mode) {
    if(locked||validating||!selected.length||!active())return;
    setProblem("");
    if(mode==="initial"){
      const i=selected.findIndex(f=>/\.pdf$/i.test(f.name));
      if(i<0)return setProblem("본문 PDF를 먼저 선택하거나 붙임과 함께 넣어 주세요.");
      if(i>0)selected.unshift(...selected.splice(i,1));
    }
    const keep=mode==="replace"?files.slice(1):files;
    if(selected.length+keep.length>officialFileCount)return setProblem("본문 1개와 붙임 10개까지 선택할 수 있습니다.");
    if([...keep,...selected].reduce((n,f)=>n+f.size,0)>officialTotalLimit)return setProblem("전체 파일은 50MB까지 등록할 수 있습니다.");
    const additions:Selected[]=selected.map((file,i)=>({file,id:crypto.randomUUID(),size:file.size,name:file.name,
      kind:i===0&&mode!=="attachments"?"main":"attachment"}));
    const next=mode==="attachments"?[...keep,...additions]:[...additions,...keep];
    if(new Set(next.map(f=>f.name.normalize("NFC").toLowerCase())).size!==next.length)return setProblem("같은 이름의 파일이 있습니다. 이름을 구분해 주세요.");
    setValidating(true);
    try{
      for(const add of additions)await inspectOfficialFile(add.file!,add.kind);
      if(!active()||!live.current)return;
      if(mode==="replace")discard(files[0]);
      mark();setDraft(next);
      if(mode!=="attachments"){
        if(automatic.current&&title.current===automatic.current)changeTitle("");
        void recognize(selected[0]);
      }
    }catch(e){if(live.current)setProblem(message(e));}
    finally{if(live.current)setValidating(false);}
  }
  function remove(i:number) {
    if(locked||validating)return;
    if(!i&&files.length>1&&!window.confirm("본문을 제거하면 붙임도 함께 빠집니다. 계속할까요?"))return;
    if(!i){
      stop();
      if(automatic.current&&title.current===automatic.current)changeTitle("");
      automatic.current="";
    }
    mark();setProblem("");
    const removed=i?[files[i]]:files;
    removed.forEach(discard);setDraft(i?files.filter((_,j)=>i!==j):[]);
  }
  function reset() {
    stop();draft?.forEach(discard);setDraft(undefined);setProblem("");automatic.current="";
  }
  async function prepare(){
    stop();
    for(const f of files)if(f.file&&!uploaded.current.has(f.id)){
      staged.current.add(f.id);
      await api.prepare(id,f.file,f.kind,f.id);
      uploaded.current.add(f.id);
    }
  }
  const has=files.length>0;
  const mode=has?"attachments":"initial";
  const disabled=locked||validating;
  const input=(action:Mode)=><input type="file" hidden ref={action==="replace"?replacement:picker}
    data-incoming={action} aria-label={action==="replace"?"본문 PDF 교체":action==="initial"?"공문 PDF와 붙임 선택":"붙임 선택"}
    disabled={disabled} multiple={action!=="replace"} accept={action==="replace"?".pdf":officialFileAccept}
    onChange={e=>{const chosen=Array.from(e.target.files??[]);e.target.value="";void choose(chosen,action);}}/>;
  const panel=<div className="ol-full ol-papers">
    {status||<div className={"ol-drop"+(drag?" drag":"")}
      onDragOver={e=>{e.preventDefault();if(!disabled)setDrag(true);}}
      onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDrag(false);}}
      onDrop={e=>{e.preventDefault();setDrag(false);void choose(Array.from(e.dataTransfer.files),mode);}}>
      {input(mode)}
      {has?<>{input("replace")}
        <FileList files={files} action={(f,i)=><button type="button" disabled={disabled} aria-label={f.name+" 제거"} onClick={()=>remove(i)}>×</button>}/>
        <div className="ol-doc-actions"><button type="button" disabled={disabled} onClick={()=>replacement.current?.click()}>본문 교체</button>
          <button type="button" disabled={disabled} onClick={()=>picker.current?.click()}>＋ 붙임 추가</button></div></>:
        <button type="button" className="ol-pick" disabled={disabled} onClick={()=>picker.current?.click()}>
          <span aria-hidden="true">📥</span><span><strong>본문 PDF와 붙임을 끌어 놓거나 선택</strong>
          <small>첫 PDF에서 제목 자동 입력 · 파일당 20MB, 총 50MB</small></span></button>}
    </div>}
    <div role="status" className="ol-doc-scan">
      {validating?"파일을 확인하고 있습니다…":reading?<>첫 페이지에서 제목을 읽고 있습니다… <button type="button" onClick={stop}>인식 중지</button></>:feedback}
      {candidate&&<><span>인식한 제목 · {candidate}</span> <button type="button" onClick={()=>acceptTitle(candidate)}>이 제목 적용</button></>}
    </div>
    {problem&&<p role="alert" className="ol-problem">{problem}</p>}
  </div>;
  return {panel,prepare,reset,stop,ids:idsOf(files),has,changed:!!draft,pending:!!status||validating,reading};
}

export const publicLabel=(row:LedgerRecord)=>officialAudiences[receivedScope(row.values,row.assigneeId)];
