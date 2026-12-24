import {useEffect,useLayoutEffect,useRef,useState,type KeyboardEvent,type PointerEvent} from "react";
import {usePdfPages} from "./work-form-pdf-pages";
import {entryBaseline,entryLines,filledFormPdf,PdfEntryIssue,type PdfEntry} from "./work-form-pdf-file";
import "./work-form-pdf.css";

type Props={file:File; onClose:()=>void; active:()=>boolean};
type Snapshot={items:PdfEntry[]; selected:string};
type Drag={id:string; pointer:number; x:number; y:number; startX:number; startY:number; moved:boolean};
const zoomLevels=[1,1.25,1.5,2,2.5,3];
const sizes=[6,7,8,9,10,11,12,13,14,16,18,20,22,24,28,32,36,40,48];
const moves=[["왼쪽","←",-1,0],["위","↑",0,-1],["아래","↓",0,1],["오른쪽","→",1,0]] as const;
const clamp=(n:number,low:number,high:number)=>Math.min(high,Math.max(low,n));
const snapshot=(entries:PdfEntry[])=>JSON.stringify(entries.filter(e=>e.text.trim()));
const editingLimit=250;

export function WorkFormPdf({file,onClose,active}:Props) {
  const dialog=useRef<HTMLDialogElement>(null);
  const board=useRef<HTMLDivElement>(null);
  const canvas=useRef<HTMLCanvasElement>(null);
  const input=useRef<HTMLTextAreaElement>(null);
  const {source,retry,setRetry,page,setPage,view,loadError}=usePdfPages(file,active,board,canvas);
  const [zoom,setZoom]=useState(0);
  const center=useRef<{x:number;y:number}|null>(null);
  const [items,setItems]=useState<PdfEntry[]>([]);
  const [selected,setSelected]=useState("");
  const [size,setSize]=useState(12);
  const [history,setHistory]=useState<Snapshot[]>([]);
  const [saved,setSaved]=useState("[]");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const drag=useRef<Drag|null>(null);
  const saveJob=useRef<AbortController|null>(null);
  const lastAction=useRef("");
  const current=items.find(item=>item.id===selected && item.page===page);
  const dirty=snapshot(items)!==saved;
  const ready=!!view && view.page===page && !loadError;
  const count=items.filter(item=>item.text.trim()).length;

  useLayoutEffect(()=>{
    if(!ready || !board.current || !canvas.current) return;
    const host=board.current;
    if(center.current){
      const {x,y}=center.current;
      center.current=null;
      host.scrollTo(x*canvas.current.clientWidth-host.clientWidth/2,y*canvas.current.clientHeight-host.clientHeight/2);
    } else if(selected && !drag.current) {
      host.querySelector("g[aria-pressed=true]")?.scrollIntoView({block:"nearest",inline:"nearest"});
    }
  },[selected,ready,zoom]);
  function magnify(level:number){
    if(!ready || !view || !board.current || !canvas.current || level===zoom) return;
    const rect=canvas.current.getBoundingClientRect(),box=board.current.getBoundingClientRect();
    center.current=current ? {x:current.x/view.width,y:current.y/view.height} :
      {x:(box.left+box.width/2-rect.left)/rect.width,y:(box.top+box.height/2-rect.top)/rect.height};
    setZoom(level);
  }
  function close() {
    if (!busy && (!dirty || window.confirm("작성본을 받지 않은 내용이 있습니다. 작성 창을 닫을까요?"))) onClose();
  }
  useLayoutEffect(()=>{
    const opener=document.activeElement;
    const modal=dialog.current!;
    modal.showModal();
    return ()=>{
      saveJob.current?.abort();
      modal.close();
      if(opener instanceof HTMLElement && opener.isConnected) opener.focus({preventScroll:true});
    };
  },[]);
  useEffect(()=>{
    if (!dirty) return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[dirty]);
  function change(next:PdfEntry[],id:string,key=""){
    if (busy || !active()) return;
    if (!key || key!==lastAction.current) setHistory(h=>[...h.slice(-39),{items,selected}]);
    lastAction.current=key;
    setError("");setNotice("");setItems(next);setSelected(id);
  }
  function patch(item:PdfEntry,props:Partial<PdfEntry>,key=""){
    change(items.map(e=>e.id===item.id?{...e,...props}:e),item.id,key);
  }
  function focusText(){
    requestAnimationFrame(()=>{if (active()) input.current?.focus({preventScroll:true});});
  }
  function add(x?:number,y?:number){
    if(!view || !ready || !active() || busy) return;
    if(count>=editingLimit){setError("작성 칸이 250개입니다. 기존 칸에 이어서 입력해 주세요.");return;}
    const r=canvas.current!.getBoundingClientRect(), box=board.current!.getBoundingClientRect();
    const center=(left:number,top:number,end:number,limit:number)=>(Math.max(left,top)+Math.min(end,limit))/2;
    const px=x??center(r.left,box.left,r.right,box.right);
    const py=y??center(r.top,box.top,r.bottom,box.bottom);
    const id=crypto.randomUUID();
    const entry={id,text:"",page,size,x:clamp((px-r.left)*view.width/r.width,0,view.width-size),
      y:clamp((py-r.top)*view.height/r.height,size*.6,view.height-size*.6)};
    change([...items.filter(e=>e.text.trim()),entry],id,"type"+id);
    focusText();
  }
  function move(item:PdfEntry,x:number,y:number,key=""){
    if(!view || !ready) return;
    patch(item,{x:clamp(x,0,view.width-item.size),y:clamp(y,item.size*.6,view.height-item.size*.6)},key);
  }
  function select(item:PdfEntry){
    setSelected(item.id);setSize(item.size);lastAction.current="";
  }
  function undo(){
    const earlier=history.at(-1);
    if(!earlier || busy) return;
    const old=earlier.items.find(item=>item.id===earlier.selected);
    setItems(earlier.items);setSelected(earlier.selected);
    if(old){setPage(old.page);setSize(old.size);}
    setHistory(h=>h.slice(0,-1));lastAction.current="";setError("");setNotice("");
  }
  function keyMove(e:KeyboardEvent<SVGGElement>,item:PdfEntry){
    if(e.nativeEvent.isComposing || busy) return;
    const step=e.shiftKey?5:1;
    const index=["ArrowLeft","ArrowUp","ArrowDown","ArrowRight"].indexOf(e.key);
    if(index>=0) move(item,item.x+step*moves[index][2],item.y+step*moves[index][3]);
    else if(e.key==="Enter" || e.key===" "){select(item);focusText();}
    else if(e.key==="Delete") change(items.filter(entry=>entry.id!==item.id),"");
    else return;
    e.preventDefault();
  }
  function startDrag(e:PointerEvent<SVGGElement>,item:PdfEntry){
    if(!e.isPrimary || e.button!==0 || busy) return;
    select(item);
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current={id:item.id,pointer:e.pointerId,x:item.x,y:item.y,startX:e.clientX,startY:e.clientY,moved:false};
  }
  function dragTo(e:PointerEvent<SVGGElement>,item:PdfEntry){
    const d=drag.current;
    if (!d || d.pointer!==e.pointerId || d.id!==item.id || !view) return;
    const dx=e.clientX-d.startX,dy=e.clientY-d.startY;
    if(!d.moved && Math.hypot(dx,dy)<3) return;
    d.moved=true;
    const rect=canvas.current!.getBoundingClientRect();
    move(item,d.x+dx*view.width/rect.width,d.y+dy*view.height/rect.height,"drag"+item.id);
  }
  function turn(to:number){
    drag.current=null;lastAction.current="";
    setPage(to);setSelected("");setError("");
  }
  async function download(){
    if(!source || !active() || saveJob.current || !count) return;
    const session=new AbortController();
    saveJob.current=session;setBusy(true);setError("");setNotice("");
    try {
      const copy=await filledFormPdf(file,source,items,{active,signal:session.signal});
      if(!active() || session.signal.aborted) return;
      const url=URL.createObjectURL(copy), link=document.createElement("a");
      try{
        link.href=url;link.download=copy.name;document.body.append(link);link.click();
      }finally{link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30000);}
      setSaved(snapshot(items));setNotice("작성본 다운로드를 시작했습니다. 원본은 그대로 유지됩니다.");
    }catch(e){
      if(!active() || session.signal.aborted) return;
      if(e instanceof PdfEntryIssue){setPage(e.entry.page);select(e.entry);setError(e.message);focusText();}
      else setError("작성본을 만들지 못했습니다. 입력은 유지됩니다. 연결을 확인한 뒤 다시 시도하세요.");
    }finally{saveJob.current=null;if(!session.signal.aborted)setBusy(false);}
  }
  return <dialog ref={dialog} aria-labelledby="wf-pdf-heading" className="wf-pdf-modal" data-dirty={dirty} data-busy={busy}
    onCancel={e=>{e.preventDefault();close();}} onKeyDown={e=>{
      if(!(e.ctrlKey || e.metaKey) || e.nativeEvent.isComposing || e.shiftKey || e.altKey) return;
      if(e.key.toLowerCase()==="s"){e.preventDefault();if(ready)void download();}
      if(e.key.toLowerCase()==="z" && e.target!==input.current){e.preventDefault();undo();}
    }}>
    <header className="wf-pdf-top">
      <div><h2 id="wf-pdf-heading">PDF 작성</h2><p title={file.name}>{file.name}</p></div>
      <button type="button" className="wf-primary" disabled={!count || !source || busy || !ready} onClick={()=>void download()}>
        {busy?"만드는 중…":"작성본 받기"}</button>
      <button type="button" className="wf-pdf-icon" aria-label="닫기" disabled={busy} onClick={close}>×</button>
    </header>
    <div className="wf-pdf-tools">
      <button type="button" aria-label="이전 쪽" disabled={busy || page<=1 || !source} onClick={()=>turn(page-1)}>‹</button>
      <span aria-live="polite">{page} / {source?.numPages??"–"}</span>
      <button type="button" aria-label="다음 쪽" disabled={busy || !source || page>=source.numPages} onClick={()=>turn(page+1)}>›</button>
      <button type="button" aria-label="축소" disabled={!ready || !zoom} onClick={()=>magnify(zoom-1)}>−</button>
      <button type="button" aria-label="폭에 맞추기" title="폭에 맞추기" disabled={!ready} onClick={()=>magnify(0)}>{zoom?zoomLevels[zoom]*100+"%":"맞춤"}</button>
      <button type="button" aria-label="확대" disabled={!ready || zoom===zoomLevels.length-1} onClick={()=>magnify(zoom+1)}>＋</button>
      <button type="button" aria-label="실행 취소" title="실행 취소" disabled={busy || !history.length} onClick={undo}>↶<span> 실행 취소</span></button>
    </div>
    {(notice || error) && <p className="wf-pdf-notice" role={error?"alert":"status"}>{error || notice}</p>}
    <section className="wf-pdf-main">
      <div ref={board} role="region" aria-label="서식 원본과 입력 내용" className="wf-pdf-board" tabIndex={0}>
        {!ready && (loadError?<div role="alert">{loadError} <button type="button" onClick={()=>setRetry(retry+1)}>다시 열기</button></div>:
          <p role="status">PDF를 여는 중입니다.</p>)}
        <div className="wf-pdf-sheet" hidden={!ready} style={{width:zoomLevels[zoom]*100+"%",aspectRatio:view?view.width+"/"+view.height:undefined}}>
          <canvas ref={canvas} aria-hidden="true"/>
          <button type="button" className="wf-pdf-paper" aria-label="PDF에 글자 놓기" disabled={busy}
            onClick={e=>e.detail?add(e.clientX,e.clientY):add()}/>
          {view && <svg viewBox={"0 0 "+view.width+" "+view.height} aria-label="입력한 글자">
            {items.filter(i=>i.page===page && (i.id===selected || i.text.trim())).map(item=>{
              const lines=entryLines(item);
              const isCurrent=item.id===selected;
              return <g key={item.id} role="button" aria-label={item.text.trim() || "새 글자"} aria-pressed={isCurrent} tabIndex={busy?-1:0}
                onPointerDown={e=>startDrag(e,item)} onPointerMove={e=>dragTo(e,item)} onPointerUp={()=>{
                  if(drag.current && !drag.current.moved) focusText();
                  drag.current=null;
                }} onPointerCancel={()=>{drag.current=null;}} onKeyDown={e=>keyMove(e,item)}>
                {lines.map((line,index)=><text key={index} x={item.x} y={entryBaseline(item,index)} fontSize={item.size}
                  xmlSpace="preserve">{line || (!index && !item.text?"입력":" ")}</text>)}
              </g>;
            })}
          </svg>}
        </div>
      </div>
      <aside className="wf-pdf-panel" aria-label="글자 도구">
        <div className="wf-pdf-add">
          {!count?<strong>입력 0개</strong>:
            <select aria-label="입력한 칸 찾기" value="" disabled={busy || !source} onChange={e=>{
              const chosen=items.find(item=>item.id===e.target.value);
              if(chosen){if(chosen.page!==page)turn(chosen.page);select(chosen);focusText();}
            }}>
              <option value="">입력 {count}개 · 찾기</option>
              {items.filter(item=>item.text.trim()).map((item,i)=><option key={item.id} value={item.id}>
                {item.page}쪽 · {i+1}. {item.text.trim().slice(0,28)}
              </option>)}
            </select>}
          <button type="button" disabled={!ready || busy} className="wf-soft" onClick={()=>add()}>＋ 글자 추가</button>
        </div>
        {!current && <p>서식의 빈칸을 눌러 입력하세요. 작성본은 이 기기에만 내려받습니다.</p>}
        {current && <>
          <div className="wf-pdf-edit">
            <label>입력 내용<textarea ref={input} aria-label="입력 내용" disabled={busy} maxLength={1000} rows={3}
              placeholder="서식에 넣을 글자" value={current.text}
              onChange={e=>patch(current,{text:e.target.value},"type"+current.id)}/></label>
            <label>글자 크기<select aria-label="글자 크기" disabled={busy} value={size} onChange={e=>{
              const value=Number(e.target.value);setSize(value);patch(current,{size:value});
            }}>{sizes.map(n=><option key={n} value={n}>{n}pt</option>)}</select></label>
          </div>
          <div className="wf-pdf-move" role="group" aria-label="선택한 글자 이동">
            {moves.map(([name,icon,dx,dy])=><button type="button" key={name} disabled={busy} aria-label={name+" 이동"}
              onClick={()=>move(current,current.x+dx,current.y+dy)}>{icon}</button>)}
            <button type="button" disabled={busy} aria-label="글자 삭제" onClick={()=>change(items.filter(i=>i.id!==selected),"")}>삭제</button>
            <button type="button" disabled={busy} onClick={()=>setSelected("")}>완료</button>
          </div>
          <p className="wf-pdf-tip">글자를 끌거나 화살표로 위치를 맞추세요. 여러 줄은 줄바꿈으로 나눕니다.</p>
        </>}
      </aside>
    </section>
  </dialog>;
}
