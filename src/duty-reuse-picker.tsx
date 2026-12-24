import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { copyOutline, type CopyOutline } from "./calendar-copy-outline";
import { chooseDot, chooseStage, reuseStages, selectedReuse, type DraftStage, type SelectedOutline } from "./calendar-reuse-plan";
import { ReuseDocumentButton } from "./duty-reuse-document";
import type { DrawerNavigation } from "./shared-duty-calendar-drawer-shell";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import type { createStaffWorkflowFilesApi } from "./staff-workflow-files-api";
import { workflowStepTitleLimit, type WorkflowCaseSummary } from "./staff-workflow-model";
import type { StageAction } from "./staff-workflow-received-plan";
import { WorkflowActionIcon } from "./workflow-action-button";
import "./duty-reuse-picker.css";

type Reader = Pick<ReturnType<typeof createStaffWorkflowApi>,"get"|"flow"> & {
  materials: Pick<ReturnType<typeof createStaffWorkflowFilesApi>,"list"|"stageReferences"|"download">;
};
export type CalendarReuseOptions = {
  api: Reader;
  date: string;
  sources: readonly WorkflowCaseSummary[];
  apply: (outline: SelectedOutline, revisions: StageAction[])=>Promise<boolean>;
};
type PickerProps = {
  reuse: CalendarReuseOptions; matching: WorkflowCaseSummary[];
  navigation: RefObject<DrawerNavigation | null>; locked: boolean; close: ()=>void;
};

const sourceDate = (source: WorkflowCaseSummary)=>source.dueOn ?? source.year+"년 · 마감 미정";
const normalize = (value: string)=>value.normalize("NFC").replace(/\s+/g,"").toLocaleLowerCase("ko");
export function DutyReusePicker({reuse, matching, navigation, locked, close}: PickerProps) {
  const [picked,pick] = useState(matching[0]?.id);
  const [search,setSearch] = useState("");
  const [showChoices,show] = useState(!picked);
  const [attempt,retry] = useState(0);
  const source = reuse.sources.find(row=>row.id===picked);
  const choices = matching.length ? matching : reuse.sources.filter(row=>normalize(row.title).includes(normalize(search)));
  const heading = useRef<HTMLHeadingElement>(null);
  const returnToChoices = matching.length>1 || !matching.length;
  useLayoutEffect(()=>{heading.current?.focus();},[picked]);
  return <section className="duty-reuse-picker" aria-label="이전 업무 불러오기">
    <div className="reuse-top">
      <h3 tabIndex={-1} ref={heading}>이전 업무 불러오기</h3>
      <button type="button" disabled={locked} onClick={()=>navigation.current?.(close)}>
        <WorkflowActionIcon icon="back"/> 돌아가기
      </button>
    </div>
    {source && <div className="reuse-origin">
      <span>{matching.length ? "이전 회차" : source.title} · {sourceDate(source)}</span>
      {returnToChoices && <button type="button" disabled={locked} aria-expanded={showChoices}
        onClick={()=>show(value=>!value)}>{matching.length ? "이전 회차 선택" : "원본 선택"}</button>}
    </div>}
    {picked && !source && <p role="alert">이전 업무를 더 이상 열 수 없습니다. 돌아가서 다시 선택해 주세요.</p>}
    {showChoices && <div className="reuse-choices">
      {!matching.length && <input type="search" value={search} onChange={e=>setSearch(e.target.value)}
        placeholder="이전 업무명 검색" aria-label="이전 업무명 검색" disabled={locked}/>}
      {choices.map((row,i)=><button type="button" key={row.id} disabled={locked} aria-pressed={row.id===picked}
        onClick={()=>{
          if(row.id===picked) return show(false);
          navigation.current?.(()=>{pick(row.id);show(false);});
        }}>
        {!matching.length && <strong>{row.title}</strong>}
        <span>{matching.length ? (i+1)+". " : ""}{sourceDate(row)} · {row.completedAt?"완료":row.status==="closed"?"마감":"진행 중"}</span>
      </button>)}
      {!choices.length && <p>일치하는 업무가 없습니다.</p>}
    </div>}
    {source && <ReadReuse key={JSON.stringify([source.id,attempt,reuse.date])}
      source={source} reuse={reuse} locked={locked} retry={()=>navigation.current?.(()=>retry(n=>n+1))}/>}
  </section>;
}

type Loaded = {api:Reader; outline:CopyOutline; stages:DraftStage[]};
type ReadProps = {source:WorkflowCaseSummary; reuse:CalendarReuseOptions; locked:boolean; retry:()=>void};
function ReadReuse(props:ReadProps) {
  const {reuse:{api,date},source:{id}}=props;
  const [loaded,setLoaded] = useState<Loaded>();
  const [error,setError] = useState("");
  useEffect(()=>{
    let active=true;
    setError("");
    void Promise.all([api.get(id),api.flow(id),api.materials.list(id),api.materials.stageReferences(id)])
      .then(([details,flow,files,refs])=>{
        if (!active || details.case.id!==id) return;
        const outline=copyOutline(details.case,flow.links,date,true);
        if(!outline.plan.steps.length) throw new Error("불러올 진행 단계가 없습니다.");
        setLoaded({api,outline,stages:reuseStages(outline,files,refs.items,flow.links)});
      }).catch(reason=>{
        if(active) setError(reason instanceof Error ? reason.message : "단계와 자료를 확인하지 못했습니다.");
      });
    return ()=>{active=false;};
  },[api,date,id]);
  if (loaded?.api===api) return <SelectReuse {...props} loaded={loaded}/>;
  return <>
    {error ? <div role="alert">{error} <button type="button" disabled={props.locked} onClick={props.retry}>다시 확인</button></div>
      : <p role="status">단계와 자료 확인 중…</p>}
    <button className="duty-next-primary" type="button" disabled>이 업무에 적용</button>
  </>;
}

function Check({name, checked, mixed=false, disabled, toggle}:{
  name:string; checked:boolean; mixed?:boolean; disabled:boolean; toggle:(value:boolean)=>void;
}) {
  const ref=useRef<HTMLInputElement>(null);
  useLayoutEffect(()=>{if(ref.current) ref.current.indeterminate=mixed;},[mixed,checked]);
  return <input ref={ref} type="checkbox" aria-label={name} checked={checked}
    disabled={disabled} onChange={event=>toggle(event.currentTarget.checked)}/>;
}

function SelectReuse({loaded,source,reuse,locked,retry}: ReadProps & {loaded:Loaded}) {
  const [stages,setStages]=useState(loaded.stages);
  const [excluded,exclude]=useState(new Set<string>());
  const [revisions,setRevisions]=useState(new Map<string,File>());
  const [sending,send]=useState(false);
  const submitting=useRef(false);
  const {valid,result,dots}=useMemo(()=>selectedReuse(loaded.outline,stages,excluded),[loaded,stages,excluded]);
  const {steps,selection}=result.plan;
  const stale=source.revision>result.revision;
  const disabled=locked || sending || stale;
  const all=stages.every(row=>row.selected && row.omitted.size===0);
  const canSave=valid && !disabled;
  const save=async()=>{
    if(!canSave || submitting.current) return false;
    submitting.current=true;
    send(true);
    try {
      if (!revisions.size) return await reuse.apply(result,[]);
      const queue: StageAction[] = [];
      const byPlacement=new Map(stages.flatMap(row=>row.files.map(item=>[item.placement,item] as const)));
      const materials=selection.materials.filter(placement=>{
        const item=byPlacement.get(placement);
        const revision=item && revisions.get(item.id);
        if(!item || !revision) return true;
        queue.push({kind:"revision",revision,requestId:crypto.randomUUID(),stepKey:placement.stepKey,
          dotKey:placement.dotKey,sourceTitle:source.title,provider:item.file.uploaderName,
          file:{...item.file,id:placement.fileId,caseId:placement.sourceCaseId}});
        return false;
      });
      // Upload revisions to the new stage without also linking the original.
      return await reuse.apply({...result,plan:{...result.plan,selection:{...selection,materials}}},queue);
    }
    finally {submitting.current=false;send(false);}
  };
  useCalendarDrawerDraft({dirty:stages!==loaded.stages || !!excluded.size || !!revisions.size,busy:sending,
    label:"이 업무에 적용",canSave,save,discard:()=>{setStages(loaded.stages);exclude(new Set());setRevisions(new Map());}});
  return <>
    {stale && <div role="alert">원본이 변경됐습니다. <button type="button" disabled={locked} onClick={retry}>다시 확인</button></div>}
    <div className="reuse-select">
      <label><Check name="전체 선택" checked={all} mixed={!all && !!steps.length} disabled={disabled}
        toggle={on=>setStages(rows=>rows.map(row=>chooseStage(row,on)))}/>전체 선택</label>
      <span>단계를 펼쳐 일부만 선택하세요.</span>
    </div>
    <div className="reuse-stages">
      {stages.map((row,index)=><Stage key={row.step.key} row={row} disabled={disabled}
        download={reuse.api.materials.download} excluded={excluded} revisions={revisions}
        revise={(id,copy)=>{
          setRevisions(old=>{const next=new Map(old);if(copy)next.set(id,copy);else next.delete(id);return next;});
          if(copy) exclude(old=>{const next=new Set(old);next.delete(id);return next;});
        }}
        toggleFile={id=>exclude(prev=>{const next=new Set(prev);if(!next.delete(id)) next.add(id);return next;})}
        update={next=>setStages(prev=>prev.map((item,i)=>index===i ? next : item))}/>)}
    </div>
    <div className="reuse-footer">
      <p aria-live="polite">{!steps.length ? "가져올 단계나 점 업무를 선택하세요." : !valid ?
        "선택한 단계명과 점 업무명을 확인하세요." :
        "선택한 단계 "+steps.length+"개 · 점 업무 "+dots+"개 · 자료 "+selection.materials.length+"건"}</p>
      <button type="button" className="duty-next-primary" disabled={!canSave} onClick={()=>void save()}>
        <WorkflowActionIcon icon="check"/>{sending ? "적용 중…" : "이 업무에 적용"}
      </button>
    </div>
    <small>현재 일정은 유지하고 선택한 업무는 미완료로 가져옵니다.</small>
  </>;
}

function Stage({row,disabled,download,excluded,toggleFile,update,revisions,revise}:{
  revisions:ReadonlyMap<string,File>; revise:(id:string,file?:File)=>void;
  row:DraftStage; disabled:boolean; download:Reader["materials"]["download"];
  excluded:ReadonlySet<string>; toggleFile:(id:string)=>void; update:(value:DraftStage)=>void;
}){
  const {step,selected,omitted,files}=row;
  const [expanded,expand]=useState(false);
  const [editing,edit]=useState<string>();
  const body=useId();
  const dots=step.subtasks ?? [];
  const checked=selected && omitted.size===0;
  const mixed=selected && !checked;
  const title=step.title || "단계명 입력";
  const byDot=useMemo(()=>{
    const groups=new Map<string|null,(typeof files)[number][]>();
    for(const item of files) {
      const key=item.placement.dotKey;
      const group=groups.get(key);
      if(group) group.push(item); else groups.set(key,[item]);
    }
    return groups;
  },[files]);
  const stageFiles=byDot.get(null) ?? [];
  const totalFiles=files.filter(item=>selected && !excluded.has(item.id) &&
    (!item.placement.dotKey || !omitted.has(item.placement.dotKey))).length;
  function changeDot(key:string,patch:{title?:string;evidenceHint?:string}){
    update({...row, step:{...step,subtasks:dots.map(dot=>dot.key===key ? {...dot,...patch} : dot)}});
  }
  function editor(key:string,name:string){
    const open=editing===key && expanded;
    return <button type="button" className="reuse-edit" disabled={disabled} title={open?"수정 접기":name}
      aria-label={name} aria-expanded={open} aria-controls={body}
      onClick={()=>{expand(true);edit(open ? undefined : key);}}>
      <WorkflowActionIcon icon={open?"check":"edit"}/>
    </button>;
  }
  function materials(items:typeof files,active:boolean) {
    if(!items.length) return null;
    return <ul className="reuse-files">{items.map(({file,id})=><li key={id}>
      <label><Check name={"자료 선택 · "+file.name} checked={active && !excluded.has(id)}
        disabled={disabled || !active} toggle={()=>toggleFile(id)}/>
        <span><WorkflowActionIcon icon="attach"/> {file.name}</span>
      </label>
      {file.originalFileId && !file.canShareOriginal ? <small>원본 연결만 가능</small> :
        <ReuseDocumentButton file={file} download={download} disabled={disabled || !active}
          revision={revisions.get(id)} onUse={copy=>revise(id,copy)}/>}
      {revisions.has(id) && <div className="reuse-revised">
        <span>수정본 · {revisions.get(id)?.name}</span>
        <button type="button" disabled={disabled} onClick={()=>revise(id)}>원본 사용</button>
      </div>}
    </li>)}</ul>;
  }
  return <div className="reuse-stage" data-included={selected}>
    <div className="reuse-line">
      <label><Check name={"단계 선택 · "+title} checked={checked} mixed={mixed} disabled={disabled}
        toggle={on=>update(chooseStage(row,on))}/></label>
      <button type="button" className="reuse-expand" onClick={()=>expand(value=>!value)}
        aria-expanded={expanded} aria-controls={body} aria-label={(expanded?"단계 접기 · ":"단계 펼치기 · ")+title}>
        <span className="reuse-stage-title">{title}</span>
        <span className="reuse-totals">
          <span>점 업무 {mixed ? (dots.length-omitted.size)+"/" : ""}{dots.length}개</span>
          {!!files.length && <span>자료 {selected && totalFiles!==files.length ? totalFiles+"/" : ""}{files.length}건</span>}
        </span>
        <WorkflowActionIcon icon={expanded?"chevronUp":"chevronDown"}/>
      </button>
      {editor("","단계 수정 · "+title)}
    </div>
    <div id={body} hidden={!expanded}>
      {expanded && <div className="reuse-content">
        {editing==="" && <label className="reuse-field">단계명
          <input autoFocus maxLength={workflowStepTitleLimit} value={step.title} disabled={disabled} required
            onChange={event=>update({...row,step:{...step,title:event.target.value}})}/>
        </label>}
        {materials(stageFiles,selected)}
        {!dots.length && !stageFiles.length && editing!=="" && <p>점 업무와 자료가 없는 단계입니다.</p>}
        {dots.map(dot=>{
          const included=selected && !omitted.has(dot.key);
          const name=dot.title || "점 업무명 입력";
          return <div key={dot.key} className="reuse-dot" data-included={included}>
            <div className="reuse-dot-line">
              <label><Check name={"점 업무 선택 · "+name} checked={included} disabled={disabled}
                toggle={on=>update(chooseDot(row,dot.key,on))}/><span>{name}</span></label>
              {editor(dot.key,"점 업무 수정 · "+name)}
            </div>
            {editing===dot.key ? <div className="reuse-inputs">
              <label className="reuse-field">점 업무명
                <input autoFocus value={dot.title} required maxLength={workflowStepTitleLimit} disabled={disabled}
                  onChange={event=>changeDot(dot.key,{title:event.target.value})}/>
              </label>
              <label className="reuse-field">자료 안내
                <input value={dot.evidenceHint??""} placeholder="필요한 자료 (선택)" maxLength={workflowStepTitleLimit} disabled={disabled}
                  onChange={event=>changeDot(dot.key,{evidenceHint:event.target.value || undefined})}/>
              </label>
            </div> : dot.evidenceHint && <p className="reuse-evidence"><b>[자료]</b> {dot.evidenceHint}</p>}
            {materials(byDot.get(dot.key) ?? [],included)}
          </div>;
        })}
      </div>}
    </div>
  </div>;
}
