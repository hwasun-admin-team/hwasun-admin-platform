import { useId, useRef, useState, type DragEvent } from "react";
import { seoulToday } from "./directory-presentation";
import { foundationFileAccept, foundationFileLimit } from "./foundation-file-import";
import type { WorkFile, WorkFolder, WorkFormsApi, WorkIndex } from "./work-forms-api";
import type { FormAction } from "./work-forms-dialog";
import "./work-form-storage.css";

type Props = {
  scope:WorkFolder["scope"];
  index:WorkIndex;
  folder?:WorkFolder;
  visibleFiles:WorkFile[];
  search:boolean;
  reset:()=>void;
  disabled:boolean;
  selectFolder:(id:string)=>void;
  onAction:(action:FormAction)=>void;
  showStored:(file:WorkFile)=>void;
  getStored:(file:WorkFile,edit?:boolean)=>void;
  api:WorkFormsApi;
};

export function copySharedForm(api:WorkFormsApi,file:WorkFile):FormAction {
  return {
    op:"copy", stored:true, template:{title:file.title,filename:file.name},
    original:async()=>new File([await api.download(file)],file.name,{type:file.mime}),
  };
}

const glyphs={
  upload:"M12 16V3m-5 5 5-5 5 5M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5",
  download:"M12 3v13m-5-5 5 5 5-5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3",
  view:"M2 12q10-16 20 0-10 16-20 0Zm7 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0Z",
  copy:"M3 7h18v12H3zm0 0V4h6l3 3m0 3v6m-3-3h6",
  edit:"M14 5l5 5m-15 10 1-5L17 3a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L9 19Z",
  more:"M5 12h.1m6.9 0h.1m6.9 0h.1",
};
function Glyph({name}:{name:keyof typeof glyphs}) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name==="more"?3.4:1.8} strokeLinecap="round" strokeLinejoin="round">
    <path d={glyphs[name]}/>
  </svg>;
}

function FileGlyph({file}:{file:WorkFile}) {
  const ext=file.name.split(".").pop()?.toLowerCase();
  const [letter,tone]=ext==="pdf"?["P","red"]:ext==="hwp"||ext==="hwpx"?["한","blue"]
    :file.mime.startsWith("image/")?["▧","purple"]:[ext==="csv"?"C":"X","green"];
  return <span aria-hidden="true" className="wf-doc-glyph" data-tone={tone}>{letter}</span>;
}

const uploadStamp=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",dateStyle:"long",timeStyle:"short"});
function FileRow({file,dest,folder,disabled,api,showStored,getStored,onAction,selectFolder,write}:Pick<Props,
  "folder"|"disabled"|"api"|"showStored"|"getStored"|"onAction"|"selectFolder"> & {
  file:WorkFile;dest:WorkFolder;write:boolean;
}) {
  const [expanded,expand]=useState(false);
  const id=useId();
  const date=new Date(file.uploadedAt);
  const shared=dest.scope==="shared";
  const size=file.size<1048576?Math.ceil(file.size/1024)+" KB":(file.size/1048576).toFixed(1)+" MB";
  const toggle=useRef<HTMLButtonElement>(null);
  function manage(op:"retitle"|"archive") {
    toggle.current?.focus({preventScroll:true});
    expand(false);
    onAction({op,folder:dest,file});
  }
  return <article className="wf-list-file wf-doc-line" aria-label={file.name}>
    <div className="wf-doc-name">
      <FileGlyph file={file}/>
      <h3 title={file.name}>{file.name}</h3>
    </div>
    <span className="wf-doc-note" title={file.title}>{file.title}</span>
    {!folder&&<button type="button" className="wf-doc-folder" title={dest.name} onClick={()=>selectFolder(dest.id)}><span aria-hidden="true">📁 </span>{dest.name}</button>}
    <time dateTime={file.uploadedAt} title={uploadStamp.format(date)}>{seoulToday(date)}</time>
    <div className="wf-doc-actions">
      <button type="button" aria-label="미리보기" title="미리보기" disabled={disabled} onClick={()=>showStored(file)}><Glyph name="view"/></button>
      {file.mime==="application/pdf"&&<button type="button" aria-label="PDF 작성" title="PDF 작성" disabled={disabled} onClick={()=>getStored(file,true)}><Glyph name="edit"/></button>}
      <button type="button" aria-label="다운로드 받기" title="다운로드 받기" disabled={disabled} onClick={()=>getStored(file)}><Glyph name="download"/></button>
      {shared&&<button type="button" className="wf-stash" aria-label="내 폴더에 복사" title="내 폴더에 복사"
        disabled={disabled} onClick={()=>onAction(copySharedForm(api,file))}><Glyph name="copy"/><span><span className="wf-wide-copy">내 폴더에 </span>복사</span></button>}
      <button type="button" ref={toggle} aria-label="더보기" aria-controls={id} aria-expanded={expanded}
        title={expanded?"접기":"더보기"} onClick={()=>expand(!expanded)}><Glyph name="more"/></button>
    </div>
    <div className="wf-doc-extra" id={id} hidden={!expanded}>
      <strong>{file.name}</strong>
      <p>{file.title}</p>
      <small>{uploadStamp.format(date)} · {size}</small>
      <div className="wf-actions">
        {write&&<>
          <button type="button" disabled={disabled} onClick={()=>manage("retitle")}>파일 제목 변경</button>
          <button type="button" disabled={disabled} onClick={()=>manage("archive")}>목록에서 제외</button>
        </>}
      </div>
    </div>
  </article>;
}

export function WorkFormStorage(props:Props) {
  const {scope,index,folder,visibleFiles,search,reset,disabled,selectFolder,onAction}=props;
  const shared=scope==="shared";
  const write=!shared||index.canManage;
  const [dropTarget,drag]=useState("");
  const dragging=dropTarget==="files";
  const [error,report]=useState("");
  const folders=index.folders.filter(f=>f.scope===scope);
  const byId=new Map(folders.map(f=>[f.id,f]));
  const counts=new Map<string,number>();
  let total=0;
  for(const file of index.files){
    if(!byId.has(file.folderId))continue;
    counts.set(file.folderId,(counts.get(file.folderId)??0)+1);
    total++;
  }
  // Keep the search ranking. The ordinary folder view shows the latest upload first.
  const rows=visibleFiles.filter(f=>byId.has(f.folderId)&&(!folder||f.folderId===folder.id));
  if(!search)rows.sort((a,b)=>Date.parse(b.uploadedAt)-Date.parse(a.uploadedAt));
  function select(id:string) {
    report("");
    selectFolder(id);
  }
  function add(file?:File,destination=folder) {
    if(!write||disabled)return;
    report("");
    onAction(destination?{op:"upload",folder:destination,candidate:file}:{op:"upload",scope,candidate:file});
  }
  function over(e:DragEvent<HTMLElement>,target:string) {
    if(!e.dataTransfer.types.includes("Files"))return;
    e.preventDefault();
    e.dataTransfer.dropEffect=write&&!disabled?"copy":"none";
    if(write&&!disabled)drag(target);
  }
  function leave(e:DragEvent<HTMLElement>) {
    if(!(e.relatedTarget instanceof Node&&e.currentTarget.contains(e.relatedTarget)))drag("");
  }
  function drop(e:DragEvent<HTMLElement>,destination?:WorkFolder) {
    e.preventDefault();
    e.stopPropagation();
    drag("");
    if(!write||disabled||!e.dataTransfer.types.includes("Files"))return;
    const files=e.dataTransfer.files;
    if(files.length!==1)return report("파일을 한 번에 하나씩 올려 주세요.");
    const file=files[0];
    if(!file.size||file.size>foundationFileLimit)return report("내용이 있는 20 MB 이하 파일을 선택해 주세요.");
    if(!foundationFileAccept.split(",").some(ext=>file.name.toLowerCase().endsWith(ext)))
      return report("한글, PDF, 엑셀, CSV 또는 사진 파일을 선택해 주세요.");
    add(file,destination);
  }
  const empty=!rows.length&&!search;
  return <div className="wf-storage wf-storage-details">
    <div className="wf-folders" role="group" aria-label="폴더 선택">
      <button type="button" aria-pressed={!folder} onClick={()=>select("")}>전체 파일 <b>{total}</b></button>
      {folders.map(f=><button type="button" aria-pressed={folder?.id===f.id} key={f.id} onClick={()=>select(f.id)}
        data-dragging={dropTarget===f.id||undefined} onDragOver={e=>over(e,f.id)} onDragLeave={leave} onDrop={e=>drop(e,f)}>
        <span><span aria-hidden="true">📁 </span>{f.name}</span><b>{counts.get(f.id)??0}</b></button>)}
    </div>
    <section className="wf-files" data-dragging={dragging||undefined} onDragOver={e=>over(e,"files")} onDragEnter={e=>over(e,"files")}
      onDragLeave={leave} onDrop={e=>drop(e,folder)}>
      <div className="wf-row">
        <h2>{folder?.name??(shared?"기관 공유 파일":"내 파일")}</h2>
        {folder&&write&&<div className="wf-actions">
          <button type="button" disabled={disabled} onClick={()=>onAction({op:"rename",folder})}>폴더 이름 변경</button>
          {!counts.has(folder.id)&&<button type="button" disabled={disabled} onClick={()=>onAction({op:"remove",folder})}>빈 폴더 삭제</button>}
        </div>}
      </div>
      {write&&<button className="wf-dropzone" type="button" aria-label="파일 올리기" disabled={disabled}
        data-empty={empty||undefined} onClick={()=>add()}>
        <span><Glyph name="upload"/>파일 올리기</span>
        <small>{dragging?"여기에 놓으세요":folder?"파일을 끌어 놓거나 눌러서 선택하세요":"파일을 끌어 놓은 뒤 저장할 폴더를 선택하세요"}</small>
      </button>}
      {error&&<p role="alert">{error}</p>}
      {empty&&!write&&<div className="wf-empty"><span aria-hidden="true">📂</span><strong>등록된 공유 파일이 없습니다.</strong></div>}
      {!rows.length&&search&&<div className="wf-empty"><strong>조건에 맞는 파일이 없습니다.</strong>
        <button type="button" onClick={reset}>전체 보기</button></div>}
      {!!rows.length&&<div className="wf-docs" data-all={!folder||undefined} data-shared={shared||undefined}>
        <div className="wf-doc-header" aria-hidden="true">
          <span>파일 이름</span><span>간단한 설명</span>{!folder&&<span>폴더</span>}<span>업로드 일자</span><span>작업</span>
        </div>
        {rows.map(file=><FileRow key={file.id} file={file} dest={byId.get(file.folderId)!} write={write}
          folder={folder} disabled={disabled} api={props.api} showStored={props.showStored} getStored={props.getStored}
          onAction={onAction} selectFolder={select}/>)}
      </div>}
    </section>
  </div>;
}
