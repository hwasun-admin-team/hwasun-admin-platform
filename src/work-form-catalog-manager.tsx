import {useRef,useState} from "react";
import {workTemplates,type WorkTemplate} from "./work-forms-catalog";
import {FormsModal} from "./work-forms-modal";
import {FilePreview,SelectedFilePreview,type PreviewSource} from "./work-form-preview";
import {WorkFormsError,type FormEntry,type WorkFile,type WorkFormsApi,type FormUpdate} from "./work-forms-api";
import {foundationFileAccept,foundationFileLimit} from "./foundation-file-import";
import {seoulToday} from "./directory-presentation";

export type CatalogForm=FormEntry&{base?:WorkTemplate};
const normalized=(s:string)=>s.normalize("NFC").toLowerCase().replace(/\s/g,"");
export function combineForms(changes:FormEntry[]):CatalogForm[] {
  const forms=new Map<string,CatalogForm>(workTemplates.map((base,i)=>[base.id,{
    id:base.id,group:base.group,title:base.title,description:base.description,rank:(i+1)*16000,revision:0,versions:[],base,
  }]));
  for(const item of changes)forms.set(item.id,{...item,base:forms.get(item.id)?.base});
  const groups=Array.from(new Set(workTemplates.map(t=>t.group)));
  const order=(g:string)=>groups.includes(g)?groups.indexOf(g):groups.length;
  return [...forms.values()].sort((a,b)=>order(a.group)-order(b.group)||a.group.localeCompare(b.group,"ko")||
    a.rank-b.rank||a.title.localeCompare(b.title,"ko")||a.id.localeCompare(b.id));
}

type Props={
  api:WorkFormsApi;active:()=>boolean;denied:()=>void;close:()=>void;saved:(entry:FormEntry,message:string)=>void;
};
export function CatalogEditor({api,active,denied,close,saved,entry,all,selected}:Props&{
  entry?:CatalogForm;all:CatalogForm[];selected:string;
}){
  const [id]=useState(()=>entry?.id??crypto.randomUUID());
  const [group,setGroup]=useState(entry?.group??selected);
  const [title,setTitle]=useState(entry?.title??"");
  const [description,setDescription]=useState(entry?.description??"");
  const [file,setFile]=useState<File>();
  const [review,setReview]=useState<PreviewSource>();
  const autoTitle=useRef("");
  function selectFile(next?:File){
    if(!title.trim()||title===autoTitle.current){
      autoTitle.current=Array.from(next?.name.replace(/\.[^.]+$/,"").trim()??"").slice(0,120).join("");
      setTitle(autoTitle.current);
    }
    setFile(next);setConfirmed(false);setIssue("");
  }
  const [confirmed,setConfirmed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [dirty,setDirty]=useState(false);
  const [issue,setIssue]=useState("");
  const [pending,setPending]=useState(false);
  const [requestId,setRequestId]=useState(()=>crypto.randomUUID());
  const staged=useRef<WorkFile|undefined>(undefined);
  const groups=Array.from(new Set(all.map(t=>t.group)));
  const resolved=groups.find(g=>normalized(g)===normalized(group))??group.trim();
  const siblings=all.filter(t=>t.group===resolved&&t.id!==id);
  const [position,setPosition]=useState<number>();
  const initialIndex=entry&&resolved===entry.group?all.filter(t=>t.group===resolved).findIndex(t=>t.id===id):siblings.length;
  const index=Math.min(siblings.length,Math.max(0,position??initialIndex));
  const latest=entry?.versions[0];
  const newFile=!entry||!!file;
  const disabled=busy||pending;
  async function cancel(){
    if(busy||dirty&&!window.confirm("입력한 서식 정보를 닫을까요?"))return;
    if(pending){
      setBusy(true);
      try {
        if(staged.current)await api.archiveFile(staged.current);
        else await api.cancel(requestId);
      } catch { /* The server protects a version linked before the response was lost. */ }
    }
    close();
  }
  async function submit(){
    if(busy||!active())return;
    const text=title.trim();
    if(!resolved||!text)return setIssue("카테고리와 제목을 입력해 주세요.");
    if(newFile&&(!file||!file.size||file.size>foundationFileLimit||!confirmed))return setIssue("20MB 이하의 빈 서식을 선택하고 확인해 주세요.");
    if(siblings.some(t=>normalized(t.title)===normalized(text)))return setIssue("이 폴더에 같은 제목이 있습니다. 기존 서식의 수정에서 파일을 갱신해 주세요.");
    const prev=siblings[index-1]?.rank??0,next=siblings[index]?.rank??1000000;
    const rank=entry&&resolved===entry.group&&index===initialIndex?entry.rank:
      index===siblings.length&&next-prev>2000?prev+1000:index===0&&next>2000?next-1000:Math.floor((prev+next)/2);
    if(!(entry&&resolved===entry.group&&index===initialIndex)&&next-prev<2)return setIssue("선택한 두 서식 사이의 순서가 꽉 찼습니다. 다른 위치를 선택해 주세요.");
    setBusy(true);setIssue("");
    try {
      if(file&&!staged.current){
        const folder=await api.catalogFolder();
        setPending(true);
        staged.current=await api.upload(folder,file,text,requestId);
      }
      const cmd:FormUpdate={id,group:resolved,title:text,description:description.trim(),rank,expectedRevision:entry?.revision??0,fileId:staged.current?.id??null};
      let result:FormEntry;
      try {result=await api.saveTemplate(cmd);}
      catch(e){
        // Check whether the first attempt committed before retrying a lost reply.
        const found=(await api.catalog()).find(t=>t.id===id&&t.revision===cmd.expectedRevision+1&&t.group===cmd.group&&
          t.title===cmd.title&&t.description===cmd.description&&t.rank===cmd.rank&&(!cmd.fileId||t.versions[0]?.file.id===cmd.fileId));
        if(!found)throw e;
        result=found;
      }
      if(active())saved(result,file&&entry?"새 버전을 올렸습니다. 이전 파일은 버전 기록에서 확인하세요.":entry?"서식 정보를 저장했습니다.":"서식을 추가했습니다.");
    }catch(e){
      if(!active())return;
      if(e instanceof WorkFormsError&&e.code==="denied")return denied();
      if(e instanceof WorkFormsError&&e.code==="invalid"&&!staged.current){setPending(false);setRequestId(crypto.randomUUID());}
      setIssue(e instanceof WorkFormsError?e.message:"저장 결과를 확인하지 못했습니다. 다시 시도해 주세요.");
    }finally{setBusy(false);}
  }
  return <FormsModal title={entry?"서식 수정":"서식 추가"} close={()=>void cancel()} locked={busy}>
    <form onSubmit={e=>{e.preventDefault();void submit();}} data-wf-edit="" data-dirty={dirty} data-busy={busy} onChange={()=>setDirty(true)}>
    <div className="wf-body"><fieldset className="wf-template-editor" disabled={disabled}>
      <label>카테고리<input list="wf-categories" required data-wf-focus maxLength={60} value={group} placeholder="폴더 선택 또는 새 이름 입력"
        onChange={e=>{setGroup(e.target.value);setPosition(undefined);}}/></label>
      <datalist id="wf-categories">{groups.map(g=><option key={g} value={g}/>)}</datalist>
      <label>위치<select aria-label="위치" value={index} onChange={e=>setPosition(Number(e.target.value))}>
        <option value={0}>맨 앞</option>{siblings.map((item,i)=><option key={item.id} value={i+1}>{i+2}번째 · {item.title} 다음</option>)}</select></label>
      <label className="wf-across">제목<input required maxLength={120} value={title} placeholder="서식 제목" onChange={e=>{autoTitle.current="";setTitle(e.target.value);}}/></label>
      <label className="wf-across">설명<input maxLength={300} value={description} placeholder="언제 쓰는 서식인지 입력하세요." onChange={e=>setDescription(e.target.value)}/></label>
      <label className="wf-across">서식 파일<input type="file" aria-label="서식 파일" required={!entry} accept={foundationFileAccept}
        onChange={e=>selectFile(e.target.files?.[0])}/></label>
      {file?<SelectedFilePreview file={file} title={title} denied={denied}/>:entry&&latest&&
        <div className="wf-across wf-picked">
          <div><strong>{entry.title}</strong><p>{latest.file.name} · {latest.version}판</p></div>
          <button type="button" className="wf-soft" onClick={()=>setReview({title:entry.title,name:latest.file.name,
            version:latest.version,load:()=>api.downloadVersion(entry,latest.version)})}>미리보기</button>
        </div>}
      <small className="wf-across">{entry?"새 파일을 선택할 때만 버전이 추가됩니다.":"새 카테고리를 입력하면 폴더도 함께 만들어집니다."} HWP · HWPX · PDF · 엑셀 등, 최대 20MB</small>
      {newFile&&<label className="wf-across"><input type="checkbox" required checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> 개인정보가 없는 빈 서식입니다.</label>}
    </fieldset>
    {issue&&<p role="alert">{issue}</p>}</div>
    <footer><button type="button" disabled={busy} onClick={()=>void cancel()}>취소</button>
      <button type="submit" className="wf-primary" disabled={busy}>{busy?"저장 중…":pending?"다시 시도":"저장"}</button></footer>
    </form>
    {review&&<FilePreview source={review} close={()=>setReview(undefined)} denied={denied}/>}
  </FormsModal>;
}

export function FormVersions({entry,api,close,denied,saved,canManage,getFile,active}:Props&{
  entry:CatalogForm;canManage:boolean;getFile:(v:number)=>Promise<void>;
}){
  const [issue,setIssue]=useState("");
  const [busy,setBusy]=useState(false);
  async function choose(version:number,remove=false){
    if(busy||!active())return;
    if(remove&&!window.confirm(entry.title+" "+version+"판을 삭제할까요? 삭제하면 이 파일을 더 이상 내려받을 수 없습니다. 최신본은 유지됩니다."))return;
    setBusy(true);setIssue("");
    try{
      if(remove){const item=await api.removeVersion(entry,version);if(active())saved(item,"선택한 이전 버전을 삭제했습니다.");}
      else await getFile(version);
    }catch(e){
      if(e instanceof WorkFormsError&&e.code==="denied")return denied();
      setIssue(e instanceof WorkFormsError?e.message:"요청을 마치지 못했습니다. 연결을 확인해 주세요.");
    }finally{setBusy(false);}
  }
  return <FormsModal title="버전 기록" close={close} locked={busy}>
    <div className="wf-body"><h3>{entry.title}</h3>
    {entry.versions.map(({file,version},i)=><div key={version} className="wf-list-file">
      <div><b>{i===0?"최신 · ":""}{version}판</b> · {seoulToday(new Date(file.uploadedAt))}<p>{file.name}</p></div>
      <div className="wf-actions"><button type="button" aria-label={version+"판 다운로드"} disabled={busy} onClick={()=>void choose(version)}>다운로드 받기</button>
        {canManage&&i>0&&<button type="button" className="wf-danger" aria-label={version+"판 삭제"} disabled={busy} onClick={()=>void choose(version,true)}>삭제</button>}</div>
    </div>)}
    {entry.base&&<div className="wf-list-file"><span>기본 한글 서식</span><button type="button" disabled={busy} onClick={()=>void choose(0)}>기본 서식 다운로드</button></div>}
    {issue&&<p role="alert">{issue}</p>}
    </div>
    <footer><button type="button" disabled={busy} onClick={close}>닫기</button></footer>
  </FormsModal>;
}
