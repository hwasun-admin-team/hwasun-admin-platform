import { useRef, useState } from "react";
import { foundationFileAccept, foundationFileLimit, inspectFoundationFile } from "./foundation-file-import";
import { WorkFormsError, type WorkFile, type WorkFolder, type WorkFormsApi } from "./work-forms-api";
import { FormsModal } from "./work-forms-modal";
import { SelectedFilePreview } from "./work-form-preview";
import type { WorkTemplate } from "./work-forms-catalog";
import { workGuides } from "./work-forms-guides";
import { formRoutes, type FormDestination } from "./work-forms-links";

export type FormAction =
  | { op:"create"; scope:WorkFolder["scope"] }
  | { op:"copy"; template:{title:string;filename?:string};original:()=>Promise<File>;stored?:boolean }
  | { op:"upload"; candidate?:File } & ({folder:WorkFolder}|{scope:WorkFolder["scope"]})
  | { op:"rename" | "remove"; folder:WorkFolder }
  | { op:"retitle" | "archive"; folder:WorkFolder; file:WorkFile };

export function Preview({item,links,close,download,copy,excel,error,busy}:{item:WorkTemplate;links:FormDestination[];close:()=>void;download:()=>void;copy?:()=>void;excel:()=>void;error:string;busy:boolean}) {
  const guide=workGuides.find(g=>g.id===item.id);
  const routes=links.filter(link=>formRoutes[link.id].includes(item.id));
  return <FormsModal title={item.title} close={close} wide>
    <div className="wf-body">
      <p>{item.description}</p>
      <div className="wf-blank">
        <h3>{item.title}</h3>
        <div className="wf-fields">{item.fields.map(label=><div key={label}><b>{label}</b><span/></div>)}</div>
        <div className="wf-sheet-scroll" tabIndex={0} role="region" aria-label="서식 표 가로 보기">
          <table><thead><tr>{item.columns.map(c=><th scope="col" key={c}>{c}</th>)}</tr></thead>
          <tbody>{Array.from({length:item.rows},(_,i)=><tr key={i} className={i>=3?"wf-print-row":""}>{item.columns.map(c=><td key={c}/>)}</tr>)}</tbody></table>
        </div>
        {item.notes.map(n=><div className="wf-note" key={n}>{n}</div>)}
        <div className="wf-sign">{item.sign.map(s=><span key={s}>{s}</span>)}</div>
      </div>
      <p className="wf-hint">미리보기는 전체 {item.rows}행 중 3행을 표시합니다. 기본 다운로드는 편집 가능한 한글 파일입니다.</p>
      {error&&<p role="alert">{error}</p>}
      {guide && <div className="wf-guide"><strong>먼저 확인할 자료</strong><p>{guide.source}</p>
        <ul>{guide.checks.map(c=><li key={c}>{c}</li>)}</ul><p>{guide.next}</p></div>}
      {!!routes.length && <div className="wf-related"><strong>관련 업무</strong>
        {routes.map(link=><a href={link.href} key={link.id} target="_blank" rel="noopener">{link.title} ↗</a>)}</div>}
    </div>
    <footer><button type="button" onClick={()=>window.print()}>인쇄</button>
      {copy && <button type="button" onClick={copy}>내 폴더에 복사</button>}
      <button type="button" disabled={busy} onClick={excel}>엑셀 형식으로 저장</button>
      <button type="button" className="wf-primary" disabled={busy} onClick={download}>{busy?"준비 중…":"다운로드 받기"}</button>
    </footer>
  </FormsModal>;
}

const actionLabels = {create:"새 폴더",copy:"내 폴더에 복사",rename:"폴더 이름 변경",remove:"빈 폴더 삭제",
  upload:"파일 올리기",retitle:"파일 제목 변경",archive:"목록에서 제외"};
const actionVerbs = {create:"만들기",copy:"복사",rename:"변경",remove:"삭제",upload:"올리기",retitle:"변경",archive:"목록에서 제외"};

export function FileActionDialog({action,api,folders,onClose,saved,denied}:{
  action:FormAction;api:WorkFormsApi;folders:WorkFolder[];onClose:()=>void;denied:()=>void;
  saved:(message:string,folder?:WorkFolder)=>void;
}) {
  const folder="folder" in action?action.folder:undefined;
  const scope="scope" in action?action.scope:folder?.scope??"private";
  const shared=scope==="shared";
  const choices=folders.filter(f=>f.scope===scope);
  const pickTarget=action.op==="copy"||action.op==="upload"&&!folder;
  const dropped=action.op==="upload"?action.candidate:undefined;
  const [target,setTarget]=useState(choices[0]?.id??"");
  const [name,setName]=useState(action.op==="rename"?action.folder.name:action.op==="retitle"?action.file.title:
    action.op==="copy"?action.template.title:dropped?.name.replace(/\.[^.]+$/,"").slice(0,120)??"");
  const [newFolder,setNewFolder]=useState(shared?"기관 공용 서식":"내 업무 서식");
  const [candidate,setCandidate]=useState<File|undefined>(dropped);
  const [ok,setOk]=useState(false);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [pending,setPending]=useState(false);
  const [id]=useState(()=>crypto.randomUUID());
  const [folderId]=useState(()=>crypto.randomUUID());
  const created=useRef<WorkFolder|null>(null);
  const running=useRef(false);
  const destructive=action.op==="remove"||action.op==="archive";
  const folderName=action.op==="create"||action.op==="rename";
  const fileOp=action.op==="copy"||action.op==="upload";
  function report(e:unknown) {
    if(e instanceof WorkFormsError && e.code==="denied"){denied();return;}
    setError(e instanceof WorkFormsError?e.message:"작업을 마치지 못했습니다. 입력 내용을 확인한 뒤 다시 시도해 주세요.");
  }
  async function cancel() {
    if(running.current) return;
    if(!pending){onClose();return;}
    running.current=true; setBusy(true);
    try {await api.cancel(id);onClose();}
    catch(e) {report(e);}
    finally {running.current=false;setBusy(false);}
  }
  async function submit() {
    if(running.current) return;
    if(!destructive&&!name.trim()) {setError("이름을 입력해 주세요.");return;}
    running.current=true; setBusy(true);setError("");
    let attempted=false;
    try {
      switch(action.op){
        case "create": return saved("폴더를 만들었습니다.",await api.createFolder(name.trim(),scope,folderId));
        case "rename": return saved("폴더 이름을 변경했습니다.",await api.renameFolder(action.folder,name.trim()));
        case "remove": await api.deleteFolder(action.folder); return saved("빈 폴더를 삭제했습니다.");
        case "archive": await api.archiveFile(action.file); return saved("파일을 목록에서 제외했습니다.",action.folder);
        case "retitle": await api.renameFile(action.file,name.trim());return saved("제목을 변경했습니다.",action.folder);
        case "copy":
        case "upload": {
          if(shared&&!ok) return;
          const file=action.op==="copy"?await action.original():candidate;
          if(!file||!file.size||file.size>foundationFileLimit) {setError("내용이 있는 20 MB 이하 파일을 선택해 주세요.");return;}
          let dest=folder??choices.find(f=>f.id===target);
          if(!dest&&pickTarget&&!target){
            if(!newFolder.trim()){setError("새 폴더 이름을 입력해 주세요.");return;}
            // A bad drop must not create an empty folder. The API revalidates
            // the final file again under the current account before uploading.
            if(action.op==="upload"&&!created.current){
              try{inspectFoundationFile(file.name,new Uint8Array(await file.arrayBuffer()));}
              catch{setError("파일 형식과 내용을 확인한 뒤 다시 선택해 주세요.");return;}
            }
            dest=created.current??=await api.createFolder(newFolder.trim(),scope,folderId);
          }
          if(!dest) throw new WorkFormsError("stale");
          attempted=true;
          await api.upload(dest,file,name.trim(),id);
          saved(action.op==="copy"?(action.template.filename?"내 폴더에 서식을 복사했습니다.":"내 폴더에 빈 서식을 복사했습니다."):"파일을 올렸습니다.",dest); return;
        }
      }
    } catch(e) {
      if(attempted && e instanceof WorkFormsError && ["pending","failed","integrity"].includes(e.code)) setPending(true);
      report(e);
    } finally {running.current=false;setBusy(false);}
  }
  const destination=shared?"기관 공유":"내 폴더";
  return <FormsModal title={actionLabels[action.op]} locked={busy} close={()=>void cancel()}>
    <form onSubmit={e=>{e.preventDefault();void submit()}}>
      <div className="wf-body">
        <p className={"wf-scope"+(shared?" is-shared":"")}>{shared?"👥":"🔒"} {destination}{folder?" / "+folder.name:""} · {shared?"권한이 있는 내부 직원이 볼 수 있습니다.":"나만 볼 수 있습니다."}</p>
        <fieldset disabled={busy||pending}>
          {action.op==="copy"&&action.template.filename&&<p className="wf-hint">{action.template.filename}</p>}
          {pickTarget&&<>
            <label>저장할 폴더<select data-wf-focus value={target} disabled={!!created.current}
              onChange={e=>{setTarget(e.target.value);setOk(false);setError("");}}>
              {choices.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
              <option value="">{shared?"새 공유 폴더 만들기":"새 개인 폴더 만들기"}</option>
            </select></label>
            {!target&&<label>새 폴더 이름<input required maxLength={60} value={newFolder} disabled={!!created.current}
              onChange={e=>{setNewFolder(e.target.value);setOk(false);}}/></label>}
          </>}
          {action.op==="upload"&&<>
            <label className={candidate?"wf-change-file":undefined}>{candidate?"다른 파일 선택":"파일 선택"}<input data-wf-focus={candidate?undefined:""} type="file"
              required={!candidate} accept={foundationFileAccept} onChange={e=>{
                const file=e.currentTarget.files?.[0];
                if(!file)return;
                setCandidate(file);setName(file.name.replace(/\.[^.]+$/,"").slice(0,120));setError("");setOk(false);
              }}/></label>
            <small>한글, PDF, 엑셀, CSV, 사진 · 파일당 20 MB 이하</small>
          </>}
          {action.op==="upload" && candidate && <SelectedFilePreview file={candidate} title={name} denied={denied}/>}
          {!destructive && <label>{folderName?"폴더 이름":"파일 제목 (간단한 설명)"}<input type="text" required autoComplete="off"
            data-wf-focus={!fileOp||dropped?"":undefined} value={name} maxLength={folderName?60:120}
            onChange={e=>{setName(e.target.value);setError("");setOk(false);}}/></label>}
          {action.op==="upload"&&shared&&<label className="wf-check"><input required type="checkbox" checked={ok} onChange={e=>setOk(e.target.checked)}/>
            파일명과 모든 시트·쪽을 확인했습니다. 작성값, 개인정보, 서명, 증빙 사진이 없는 빈 서식만 기관에 공유합니다.</label>}
        </fieldset>
        {action.op==="archive"&&<p>‘{action.file.title}’ 파일을 {shared?"직원 전체의 공유":"개인"} 목록에서 제외할까요? 이후 이 화면에서 다운로드하거나 되돌릴 수 없습니다. 원본은 서버에 보존됩니다.</p>}
        {action.op==="remove"&&<p>이 빈 폴더를 삭제할까요?</p>}
        {error&&<p role="alert">{error}</p>}
      </div>
      <footer>
        <button type="button" onClick={()=>void cancel()} disabled={busy}>{pending?"업로드 취소":"취소"}</button>
        {pending&&<button type="button" onClick={onClose} disabled={busy}>목록으로</button>}
        <button className={destructive?"wf-danger":"wf-primary"} type="submit"
          disabled={busy||action.op==="upload"&&(!candidate||shared&&!ok)}>
          {busy?"처리 중…":pending?"다시 시도":actionVerbs[action.op]}</button>
      </footer>
    </form>
  </FormsModal>;
}
