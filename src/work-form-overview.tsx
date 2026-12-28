import { Fragment, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { CatalogForm } from "./work-form-catalog-manager";
import { seoulToday } from "./directory-presentation";

type CatalogPageProps = {
  rows: CatalogForm[];
  title: string;
  render: (row:CatalogForm)=>ReactNode;
};

// The width of the grid depends on the app sidebar as well as the viewport.
// Count the actual CSS tracks (auto-fill also retains unused tracks).
export function CardPages({rows,title,render}:CatalogPageProps) {
  const grid=useRef<HTMLDivElement>(null);
  const id=useId();
  const [columns,setColumns]=useState(1);
  const [anchor,setAnchor]=useState(0);
  useLayoutEffect(()=>{
    const el=grid.current!;
    function measure(){
      const tracks=getComputedStyle(el).gridTemplateColumns;
      setColumns(tracks.split(" ").filter(Boolean).length || 1);
    }
    measure();
    const observer=new ResizeObserver(measure);
    observer.observe(el);
    return ()=>observer.disconnect();
  },[]);
  const size=columns*4;
  const pageCount=Math.ceil(rows.length/size);
  const page=Math.min(Math.floor(anchor/size),pageCount-1);
  const start=page*size;
  function go(next:number){
    setAnchor(next*size);
    grid.current?.focus({preventScroll:true});
    if((grid.current?.getBoundingClientRect().top??0)<105)
      grid.current?.scrollIntoView({block:"start"});
  }
  const pager=(bottom:boolean)=>pageCount>1&&<nav className="wf-pager" aria-label={"서식 페이지 "+(bottom?"하단":"상단")}>
    <span>{start+1}–{Math.min(start+size,rows.length)} / {rows.length}건</span>
    <button type="button" aria-controls={id} disabled={!page} onClick={()=>go(page-1)}>‹ 이전</button>
    <b aria-live={bottom?"off":"polite"} aria-atomic="true">{page+1} / {pageCount}</b>
    <button type="button" aria-controls={id} disabled={page===pageCount-1} onClick={()=>go(page+1)}>다음 ›</button>
  </nav>;
  return <div className="wf-pages">
    {pager(false)}
    <div className="wf-grid" id={id} ref={grid} tabIndex={-1} role="group" aria-label={title+" "+rows.length+"건"}>
      {rows.slice(start,start+size).map(render)}
    </div>
    {pager(true)}
  </div>;
}

type OverviewProps = {
  rows: CatalogForm[];
  disabled: boolean;
  canManage: boolean;
  stars: string[];
  matchLabel: (item:CatalogForm)=>string;
  preview: (item:CatalogForm)=>void;
  history: (id:string)=>void;
  edit: (item:CatalogForm)=>void;
  receive: (item:CatalogForm, pdf?:boolean)=>void;
  copy: (item:CatalogForm)=>void;
  favorite: (item:CatalogForm)=>void;
  links: (item:CatalogForm)=>ReactNode;
};
const timeFormat=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
export function registrationDate(row:CatalogForm){
  const latest=row.versions[0];
  return latest ? Date.parse(latest.file.uploadedAt) : -Infinity;
}
export function uploadStamp(at:string){
  const instant=new Date(at);
  return seoulToday(instant)+" "+timeFormat.format(instant);
}
export function FormsOverview({rows,disabled,canManage,stars,matchLabel,preview,history,edit,receive,copy,favorite,links}:OverviewProps) {
  const id=useId();
  const [expanded,setExpanded]=useState("");
  const trigger=useRef<HTMLButtonElement>(null);
  function collapse(){
    trigger.current?.focus();
    setExpanded("");
  }
  return <div className="wf-overview">
    <table aria-label="기본 서식 등록 요약">
      <thead><tr>
        <th scope="col">서식명</th><th scope="col">분류</th><th scope="col">등록 상태</th>
        <th scope="col">최신 등록일</th><th scope="col">작업</th>
      </tr></thead>
      <tbody>{rows.map((row,i)=>{
        const latest=row.versions[0];
        const file=latest?.file;
        const open=expanded===row.id;
        const key=id+"-"+i;
        const starred=stars.includes(row.id);
        const match=matchLabel(row);
        return <Fragment key={row.id}>
          <tr className="wf-overview-line" data-open={open||undefined}>
            <th scope="row"><div title={row.title}>{starred&&<span aria-label="즐겨찾기">★ </span>}{row.title}</div>
              {match&&<small className="wf-relation">{match}</small>}
            </th>
            <td className="wf-summary-group"><div title={row.group}>{row.group}</div></td>
            <td><span className={file?"wf-has-file":"wf-no-file"}>{file?"등록됨":"미등록"}</span></td>
            <td>{file?<time dateTime={file.uploadedAt}>{uploadStamp(file.uploadedAt)}</time>:<span aria-label="등록일 없음">—</span>}</td>
            <td><div className="wf-inline-tools">
              <button type="button" onClick={()=>preview(row)} disabled={disabled}
                aria-label={row.title+" 미리보기"} title={file?"최신 파일 미리보기":"기본 한글 양식 미리보기"}>
                <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M2 12q10-16 20 0-10 16-20 0Z"/><circle cx="12" cy="12" r="3.1"/></svg>
                <span>미리보기</span></button>
              <button type="button" aria-expanded={open} aria-controls={open?key:undefined} aria-label={row.title+(open?" 접기":" 더보기")}
                ref={open?trigger:undefined} onClick={()=>setExpanded(open?"":row.id)}>{open?"접기":"더보기"}
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d={open?"M3 10l5-5 5 5":"M3 6l5 5 5-5"}/></svg>
              </button>
            </div></td>
          </tr>
          {open&&<tr className="wf-overview-detail"><td colSpan={5}>
            <div id={key} role="region" aria-label={row.title+" 상세"} onKeyDown={event=>{
              if(event.key==="Escape"&&!event.nativeEvent.isComposing){event.stopPropagation();collapse();}
            }}>
              <strong>{row.title}</strong>
              {row.description&&<p>{row.description}</p>}
              <div className="wf-summary-file">{file?file.name+" · "+latest.version+"판":"등록 파일 없음 · 기본 HWPX 제공"}</div>
              <div className="wf-actions">
                <button type="button" className="wf-soft" disabled={disabled} onClick={()=>receive(row)}>다운로드 받기</button>
                <button type="button" disabled={disabled} onClick={()=>copy(row)}>내 폴더에 복사</button>
                {file?.mime==="application/pdf"&&<button type="button" disabled={disabled} onClick={()=>receive(row,true)}>PDF 작성</button>}
                {file&&<button type="button" disabled={disabled} onClick={()=>history(row.id)}>버전 기록</button>}
                <button type="button" aria-pressed={starred} onClick={()=>favorite(row)}>{starred?"★ 즐겨찾기 해제":"☆ 즐겨찾기"}</button>
                {canManage&&<button className="wf-primary" type="button" disabled={disabled} onClick={()=>edit(row)}>{file?"수정":"파일 등록"}</button>}
                {links(row)}
              </div>
            </div>
          </td></tr>}
        </Fragment>;
      })}</tbody>
    </table>
  </div>;
}
