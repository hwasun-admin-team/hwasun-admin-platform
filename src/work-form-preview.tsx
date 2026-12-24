import {Component,lazy,Suspense,useEffect,useRef,useState,type ReactNode} from "react";
import {foundationFileLimit,inspectFoundationFile} from "./foundation-file-import";
import {WorkFormsError} from "./work-forms-api";
import {FormsModal} from "./work-forms-modal";
import {usePdfPages} from "./work-form-pdf-pages";
import "./work-form-preview.css";

const Hangul=lazy(()=>import("./work-form-preview-hangul").then(m=>({default:m.HangulPreview})));
const Sheet=lazy(()=>import("./work-form-preview-sheet").then(m=>({default:m.SheetPreview})));
const active=()=>true;
type PreviewSource={title:string;name:string;version?:number;load:()=>Promise<File>};

function PdfPreview({file}:{file:File}){
  const board=useRef<HTMLDivElement>(null);
  const canvas=useRef<HTMLCanvasElement>(null);
  const {source,retry,setRetry,page,setPage,view,loadError}=usePdfPages(file,active,board,canvas);
  const [zoom,setZoom]=useState(1);
  const ready=view?.page===page&&!loadError;
  return <>
    <div className="wf-read-controls" role="group" aria-label="PDF 보기">
      <button type="button" aria-label="이전 쪽" disabled={!source||page===1} onClick={()=>setPage(page-1)}>‹</button>
      <span aria-live="polite">{page} / {source?.numPages??"–"}</span>
      <button type="button" aria-label="다음 쪽" disabled={!source||page>=source.numPages} onClick={()=>setPage(page+1)}>›</button>
      <select aria-label="확대 비율" value={zoom} onChange={e=>setZoom(Number(e.target.value))}>
        <option value={1}>폭 맞춤</option>{[1.5,2,3].map(z=><option key={z} value={z}>{z*100}%</option>)}
      </select>
    </div>
    <div className="wf-read-page" ref={board} tabIndex={0} role="region" aria-label="PDF 미리보기">
      {loadError?<p role="alert">{loadError} <button type="button" onClick={()=>setRetry(retry+1)}>다시 열기</button></p>:
        !ready&&<p role="status">PDF를 읽고 있습니다.</p>}
      <canvas ref={canvas} role="img" aria-label={"PDF "+page+"쪽"} style={{display:ready?"block":"none",width:zoom*100+"%"}}/>
    </div>
  </>;
}

function ImagePreview({file}:{file:File}){
  const [url,setUrl]=useState("");
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    const handle=URL.createObjectURL(file);
    setUrl(handle);
    return ()=>URL.revokeObjectURL(handle);
  },[file]);
  if(failed)return <p role="alert">이 브라우저에서 이미지를 열 수 없습니다. 원본 파일을 확인해 주세요.</p>;
  return url?<img className="wf-read-image" src={url} alt={file.name} onError={()=>setFailed(true)}/>:null;
}

function Content({file}:{file:File}){
  const extension=file.name.split(".").pop()?.toLowerCase();
  switch(extension){
    case "hwp": case "hwpx":return <Hangul file={file}/>;
    case "xlsx": case "xls": case "csv":return <Sheet file={file}/>;
    case "pdf":return <PdfPreview file={file}/>;
    case "jpg": case "jpeg": case "png": case "webp": case "heic":return <ImagePreview file={file}/>;
    default:return <p role="alert">미리보기를 지원하지 않는 파일입니다.</p>;
  }
}

class PreviewBoundary extends Component<{children:ReactNode},{failed:boolean}>{
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed?<p role="alert">미리보기를 열 수 없습니다. 원본 파일을 확인해 주세요.</p>:this.props.children;}
}

type PreviewProps={
  source:PreviewSource;close:()=>void;denied:()=>void;
  busy?:boolean;error?:string;download?:()=>void;copy?:()=>void;edit?:()=>void;stale?:()=>void;
};
export function FilePreview({source,close,denied,busy,error,download,copy,edit,stale}:PreviewProps){
  const [attempt,retry]=useState(0);
  const [file,setFile]=useState<File>();
  const [issue,setIssue]=useState("");
  useEffect(()=>{
    let current=true;
    setIssue("");setFile(undefined);
    void source.load().then(value=>{if(current)setFile(value);}).catch(e=>{
      if(!current)return;
      if(e instanceof WorkFormsError){
        if(e.code==="denied")return denied();
        if(e.code==="stale"&&stale)return stale();
        setIssue(e.code==="failed"
          ? "미리보기에 필요한 원본을 불러오지 못했습니다. 다시 시도해 주세요."
          : e.message);
      }else setIssue("파일을 읽을 수 없습니다. 파일 형식과 내용을 확인해 주세요.");
    });
    return ()=>{current=false;};
  },[source,attempt]);
  return <FormsModal title={source.title+" 미리보기"} wide close={close} locked={busy}>
    <div className="wf-body wf-read">
      <p className="wf-read-name">{source.version&&<b>{source.version}판</b>}{source.name}</p>
      {issue?<p role="alert">{issue} <button type="button" onClick={()=>retry(attempt+1)}>다시 시도</button></p>:
        file?<PreviewBoundary><Suspense fallback={<p role="status">미리보기를 준비하고 있습니다.</p>}><Content file={file}/></Suspense></PreviewBoundary>:
        <p role="status">서식을 불러오고 있습니다.</p>}
      {error&&<p role="alert">{error}</p>}
    </div>
    <footer>
      {edit&&<button type="button" disabled={busy||!file} onClick={edit}>PDF 작성</button>}
      {copy&&<button type="button" disabled={busy||!file} onClick={copy}>내 폴더에 복사</button>}
      {download?<button type="button" disabled={busy} className="wf-primary" onClick={download}>{busy?"준비 중…":"다운로드 받기"}</button>:
        <button type="button" onClick={close}>돌아가기</button>}
    </footer>
  </FormsModal>;
}

// Files chosen in an editor stay on the device until the user saves the form.
export function SelectedFilePreview({file,title,denied}:{file:File;title:string;denied:()=>void}){
  const [source,show]=useState<PreviewSource>();
  function open(){
    show({title:title.trim()||file.name,name:file.name,load:async()=>{
      if(!file.size||file.size>foundationFileLimit)throw new WorkFormsError("invalid","내용이 있는 20MB 이하 파일을 선택해 주세요.");
      const buffer=await file.arrayBuffer();
      const {mime}=inspectFoundationFile(file.name,new Uint8Array(buffer));
      return new File([buffer],file.name,{type:mime});
    }});
  }
  return <div className="wf-across wf-picked">
    <div><strong>{title.trim()||file.name}</strong><p>{file.name}</p></div>
    <button type="button" className="wf-soft" onClick={open}>미리보기</button>
    {source&&<FilePreview source={source} close={()=>show(undefined)} denied={denied}/>}
  </div>;
}

export type {PreviewSource};
