import { workflowIdLabel } from "./workflow-id-label";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CalendarDrawerShell, type DrawerNavigation } from "./shared-duty-calendar-drawer-shell";
import { useCopyMaterials, type CopyOutline, type useCopyOutline } from "./calendar-copy-outline";
import { copyDateError, dotSlot, favoriteDots, projectFavorite, type FavoriteDraft, type FavoriteEdit } from "./calendar-favorite-plan";
import { materialByOwner, materialHint, materialPerDay, needsNewMaterial } from "./duty-material-reminder";
import { DutyMaterialOptions } from "./duty-material-options";
import { dutyBandPalette } from "./shared-duty-calendar-colors";
import { stageExpenseTotals, dotExpenseText } from "./staff-workflow-dot-expense";
import { expenseDraftFor, expenseFromDraft, WorkflowDotExpenseChoice } from "./workflow-dot-expense-fields";
import type { CopyPlacement } from "./calendar-copy-outline";
import { personalCopy, favoriteChecklist, type copyOwner } from "./calendar-personal-copy";
import type { CalendarQuickTask } from "./shared-duty-calendar-suggestions";
import { structureLimits, type DutyBandScope, type SharedDuty } from "./shared-staff-duty-api";
import { newFavoritePlan, protectedStep, type FavoriteOptions } from "./calendar-favorite-options";
import { opsDate } from "./operations-model";
import { workflowStepLimit, workflowStageSubtaskLimit, workflowStepTitleLimit, type WorkflowStepDefinition, type WorkflowStageSubtask } from "./staff-workflow-model";
import type { FavoriteUpload } from "./staff-workflow-received-plan";
import { DutyDotUpload } from "./duty-dot-upload";
import { WorkflowActionIcon as Icon } from "./workflow-action-button";
import "./calendar-favorite-review.css";

type ReviewProps = {
  task: CalendarQuickTask; source?: SharedDuty; day:string; holiday:string;
  time?:string; owner:string; ownership:ReturnType<typeof copyOwner>; outline: ReturnType<typeof useCopyOutline>;
  status:ReactNode; choices: (navigate:DrawerNavigation)=>ReactNode;
  pending:boolean; busy:boolean; canCopy:boolean; canEdit:boolean;
  resolveTitle?:(original:string,input?:string)=>string;
  close:()=>void;
  choose:(action:"copy"|"edit", plan?:CopyOutline, input?:string, uploads?:FavoriteUpload[], options?:FavoriteOptions)=>void;
};

const won = (amount?:number | bigint | null)=>amount == null ? "미입력" : amount.toLocaleString("ko-KR")+"원";
function References({names,files,edit,change,locked}:Pick<RowProps,"names"|"files"|"edit"|"change"|"locked">) {
  return names?.length ? <details className="fr-references">
    <summary><Icon icon="link"/>원본 자료 {names.length}건</summary>
    <ul>{names.map((name,i)=>{
      const key = files?.[i] && JSON.stringify(files[i]);
      const omitted=edit.omitFiles ?? [];
      return <li key={key ?? i}>{key ? <label className="fr-mark"><input type="checkbox" checked={!omitted.includes(key)}
        disabled={locked} onChange={e=>change({omitFiles:e.currentTarget.checked ? omitted.filter(id=>id!==key) : [...omitted,key]})}/>
        원본 참조 · {name}</label> : name}</li>;
    })}</ul>
  </details> : null;
}

function DotPlan({label,edit,change,dot,locked,first,day}:RowProps) {
  if (!dot || edit.excluded) return null;
  const draft = edit.expense ?? expenseDraftFor(dot.expense);
  const previous = dot.expense?.amount;
  const value = expenseFromDraft(draft);
  const amount = value?.amount;
  const difference=amount != null && previous != null ? amount-previous : null;
  const [summary,detail] = draft.mode === "expense"
    ? ["이번 예정액 "+(value ? won(amount) : "확인 필요"),value && dotExpenseText(value)]
    : [draft.mode === "none" ? "지출 없음" : "상위 예산 따름",null];
  if (locked && !dot.expense && !edit.expense && !edit.date) return null;
  return <div className="fr-plan">
    <div>{previous != null && <>이전 {won(previous)} · </>}<b>{summary}</b>
      {difference !== null && <> · 차액 {difference>0?"+":""}{won(difference)}</>}
      {locked && detail && <small> · {detail}</small>}</div>
    {!locked && <>
      <label>이번 날짜<input type="date" aria-label={label+" 이번 날짜"} min={first} max={day} value={edit.date ?? ""}
        onChange={e=>change({date:e.currentTarget.value})}/></label>
      <details open={!!dot.expense || !!edit.expense}>
        <summary>예정액 설정</summary>
        <fieldset aria-label={label+" 예정액"}>
          <WorkflowDotExpenseChoice value={draft} onChange={expense=>change({expense})}/>
        </fieldset>
      </details>
    </>}
  </div>;
}

type RowProps = {
  label:string; original:string; edit:FavoriteEdit; change:(patch:FavoriteEdit)=>void;
  reset:()=>void; changed:boolean; result:string; badge:ReactNode; names?:string[];
  files?:CopyPlacement[]; first:string; day:string; added?:boolean;
  dot?:WorkflowStageSubtask; main?:boolean; removable?:boolean; locked:boolean; onReading:(busy:boolean)=>void;
};

function CompareRow(props:RowProps) {
  const {label,original,edit,change,reset,changed,result,badge,names,dot,main,removable,locked,onReading,added}=props;
  const [round,setRound] = useState(0);
  const [show,setShow] = useState(false);
  const panel = useId();
  const inputLabel = main ? "새 업무명" : label+" 이름";
  const excluded = !!removable && !!edit.excluded;
  const value = edit.title ?? original;
  const hint = materialHint(dot?.evidenceHint);
  const required = edit.required ?? needsNewMaterial(dot?.evidenceHint);
  const perDay = edit.perDay ?? materialPerDay(dot?.evidenceHint);
  const byOwner = edit.byOwner ?? materialByOwner(dot?.evidenceHint);
  const hintChanged = (edit.hint ?? hint).trim() !== hint;
  return <div className={"favorite-row "+(dot ? "fr-dot" : main ? "fr-main" : "fr-stage")}
    data-dot-key={dot?.key} data-added={added || undefined} data-changed={changed || undefined} data-excluded={excluded || undefined}>
    <div className="fr-original">
      <div className="fr-line">
        <span className="fr-node">{badge}</span>
        <textarea rows={1} aria-label={inputLabel} disabled={locked || excluded} required maxLength={main ? structureLimits.title : workflowStepTitleLimit}
          value={value} aria-invalid={!excluded&&!value.trim()} placeholder={dot?"점 업무명":main?"업무명":"단계명"} title={value}
          onChange={e=>change({title:e.currentTarget.value.replace(/\p{Cc}+/gu," ")})}/>
        {dot && !excluded && <button type="button" aria-expanded={show} aria-controls={panel} aria-label={label+" 자료"}
          className="fr-material-btn" onClick={()=>setShow(!show)}>
          <Icon icon="attach"/>자료{names?.length ? " "+names.length : ""}<Icon icon={show?"chevronUp":"chevronDown"}/>
        </button>}
        {!main && !dot && !removable && <small className="fr-fixed">필수</small>}
        {removable && <button type="button" className="fr-minus" aria-label={label+(excluded?" 다시 포함":" 제외")}
          disabled={locked} title={excluded?"다시 포함":"이번 회차에서 제외"} onClick={()=>change({excluded:!excluded})}>
          {excluded ? "＋ 복원" : "−"}
        </button>}
      </div>
      {!excluded && !dot && <References {...props}/>}
      {!excluded && dot && !show && hint && <small className="fr-before">자료 · {hint}</small>}
    </div>
    <div className="fr-out">
      {excluded ? <span className="fr-omit">이번 회차에서 제외</span> : <>
        {main && result && result !== value.trim() && <div className="fr-result" aria-live="polite">
          <small>등록 이름 · 자동 번호</small><h3>{result}</h3>
        </div>}
        {edit.file && <span className="fr-file"><Icon icon="attach"/>{edit.file.name}</span>}
        {required && (!edit.file || perDay) && <span className="fr-required"><Icon icon="bellOn"/>
          자료 등록 필요 · {perDay?"날짜별":"한 번"} · {byOwner?"업무 담당자":"협조 담당자"}</span>}
        {!required && needsNewMaterial(dot?.evidenceHint) && <small>등록 필요 해제</small>}
        {changed && !added && <button type="button" className="fr-undo" disabled={locked}
          aria-label={label+" 되돌리기"} onClick={()=>{reset();setRound(n=>n+1);}}><Icon icon="undo"/>되돌리기</button>}
      </>}
    </div>
    {dot && <DotPlan key={round} {...props}/>}
    {dot && <div className="fr-materials" id={panel} hidden={!show || excluded}>
      <div>
        <References {...props}/>
        <label>자료 안내
          <textarea rows={1} aria-label={label+" 자료 안내"} value={edit.hint ?? hint} disabled={locked} placeholder="예시 · 이번 달 지급 내역서"
            maxLength={workflowStepTitleLimit} onChange={e=>change({hint:e.currentTarget.value.replace(/\p{Cc}+/gu," ")})}/>
        </label>
        {hintChanged && <small>기존 안내 · {hint || "없음"}</small>}
      </div>
      <div>
        <div className="fr-file-tools">
          <DutyDotUpload label={label} file={edit.file} locked={locked} onReading={onReading} onChange={file=>change({file})}/>
          <label className="fr-mark"><input type="checkbox" disabled={locked} checked={required} aria-label={label+" 자료 등록 필요"}
            onChange={e=>change({required:e.currentTarget.checked})}/>새 자료 등록 필요</label>
        </div>
        <small>{required && perDay ? "여기서 고른 파일은 공통 자료예요. 날짜별 자료는 일정에서 따로 등록하세요."
          : required ? "새 파일을 등록할 때까지 알려드립니다." : "선택한 원본은 참조만 하고 새 파일은 이번 회차에만 등록합니다."}</small>

      </div>
      {required && <DutyMaterialOptions label={label} locked={locked} perDay={perDay} byOwner={byOwner} onChange={change}/>}
    </div>}
  </div>;
}

export function FavoriteReview({task,source,day,holiday,time,owner,ownership,outline,status,choices,
  pending,busy,canCopy,canEdit,resolveTitle,close,choose}:ReviewProps) {
  const navigation = useRef<DrawerNavigation|null>(null);
  const container=useRef<HTMLElement>(null);
  const [savedDraft,setDraft]=useState<FavoriteDraft>({});
  const [originalMode,setOriginalMode]=useState(false);
  const [scope,setScope]=useState<DutyBandScope>();
  const chosen=!originalMode && scope && ownership.allowed.includes(scope) ? scope : ownership.scope;
  const draft:FavoriteDraft=originalMode ? {} : savedDraft;
  const [date,setDate]=useState(day);
  const [fresh,setFresh]=useState<boolean>();
  const [extra,setExtra]=useState<WorkflowStepDefinition[]>([]);
  const [checks,setChecks]=useState<string[]>([]);
  const [reading,setReading]=useState(false);
  const [filter,setFilter]=useState(false);
  const materials=useCopyMaterials(outline.materials);
  // Do not reapply unsaved edits to another revision with the same step keys.
  const loadedRevision=JSON.stringify([source?.revision,outline.data?.revision]);
  const reviewed=useRef<string | undefined>(undefined);
  useLayoutEffect(()=>{
    if (!pending && reviewed.current===undefined) reviewed.current=loadedRevision;
  },[pending,loadedRevision]);
  const stale=!pending && reviewed.current!==undefined && reviewed.current!==loadedRevision;
  const data = stale ? undefined : outline.data;
  const validDate=opsDate(date);
  const target=validDate ? date : day;
  const startOn=personalCopy(task,source,"",target).calendar.startOn;
  const originalChecks=favoriteChecklist(source,target);
  const items=[...originalChecks.map(item=>item.title),...(originalMode?[]:checks)];
  const selectedChecks=items.flatMap((name,index)=>{
    const edit=draft["check:"+index];
    if(edit?.excluded)return [];
    return [{index,title:(edit?.title??name).trim()}];
  });
  const checkEdits=!originalMode && checks.length>0 || originalChecks.some((row,i)=>{
    const value=draft["check:"+i];
    return value?.excluded || (value?.title??row.title)!==row.title;
  });
  const base=data?.plan ?? (!originalMode && fresh ? newFavoritePlan(target) : undefined);
  const steps=base ? [...base.steps,...(originalMode?[]:extra)] : [];
  const kept=steps.filter(step=>!draft[dotSlot(step.key)]?.excluded);
  const plan=base && {...base,year:Number(target.slice(0,4)),steps:kept};
  const preview=projectFavorite(plan && {plan},draft,materials.placements);
  const before=stageExpenseTotals(data?.plan.steps.flatMap(step=>step.subtasks ?? []) ?? []);
  const after=stageExpenseTotals(preview.outline?.plan.steps.flatMap(step=>step.subtasks ?? []) ?? []);
  const hasExpense=!!(before.entered || before.missing || after.entered || after.missing || source?.metadata?.expenditure);
  const input=draft.main?.title ?? task.title;
  const title=resolveTitle?.(task.title,input) ?? input.trim();
  const dirty=!!(date!==day || input!==task.title || checkEdits || fresh || extra.length ||
    (scope && scope!==ownership.scope) || kept.length!==steps.length || preview.changed.size ||
    (originalMode || !data) && (Object.keys(savedDraft).length || checks.length));
  const error=stale?"원본 회차가 변경되었습니다. 닫은 뒤 최신 업무를 선택하세요.":
    materials.failed?"원본 자료를 다시 확인해 주세요.":!validDate?"마감일을 확인해 주세요.":!input.trim() || !title?"새 업무명을 입력해 주세요.":
    selectedChecks.some(c=>!c.title)?"빈 체크 항목을 입력하거나 제외해 주세요.":
    selectedChecks.length>structureLimits.checklist?"체크 항목 수를 줄여 주세요.":
    kept.length>workflowStepLimit?"단계를 "+workflowStepLimit+"개 이하로 줄여 주세요.":
    kept.some(s=>favoriteDots(s,draft).filter(d=>!draft[dotSlot(s.key,d.key)]?.excluded).length>workflowStageSubtaskLimit)
      ?"한 단계에 점 업무는 "+workflowStageSubtaskLimit+"개까지 등록할 수 있습니다.":preview.error || copyDateError(preview.outline?.plan.dotPlans,startOn,target);
  const frozen=busy || reading || pending || stale || (!canCopy&&!canEdit);
  const readOnly=frozen || originalMode;
  const blocked=frozen || !!error || materials.pending;
  const changedSlot=(step:WorkflowStepDefinition)=>preview.changed.has(dotSlot(step.key)) ||
    !!draft[dotSlot(step.key)]?.excluded || extra.includes(step) || !base?.steps.some(s=>s.key===step.key);
  const showFilter=!!(!originalMode && base && (preview.changed.size || kept.length!==steps.length || extra.length));
  const onlyChanges=showFilter && filter;
  const navigate:DrawerNavigation=next=>navigation.current?.(next);
  const omitted=preview.excluded.size;
  const pointCount="점 업무 "+preview.included+(omitted?"/"+preview.total:"")+"개";
  // Placement counts include the original task's files. After deselecting a
  // dot, count only the surviving destinations, including common stage files.
  let summary = materials.summary;
  if (preview.outline?.selectedMaterials && (omitted || preview.changed.size || kept.length!==steps.length)) {
    let common = 0, point = 0;
    for (const file of preview.outline.selectedMaterials) if (file.dotKey) point++; else common++;
    summary = <div className="copy-material-summary" role="status">
      {[common && "단계 자료 "+common+"건",point && "점 업무 자료 "+point+"건"].filter(Boolean).join(" · ") || "연결할 자료 없음"}
    </div>;
  }

  function selectAll(include:boolean) {
    setFilter(false);
    setDraft(current=>{
      const next={...current};
      for(const step of kept)for(const dot of favoriteDots(step,current)){
        const key=dotSlot(step.key,dot.key);
        next[key]={...current[key],excluded:!include};
      }
      return next;
    });
  }
  function bind(key:string) {
    return {
      edit:draft[key]??{}, changed:key==="main"?input!==task.title:preview.changed.has(key),
      change:(patch:FavoriteEdit)=>setDraft(current=>({...current,[key]:{...current[key],...patch}})),
      reset:()=>setDraft(current=>{
        const copy={...current};
        if(current[key]?.additions)copy[key]={additions:current[key].additions};
        else delete copy[key];
        return copy;
      }),
      locked:readOnly,onReading:setReading,names:materials.names?.get(key),files:materials.placements?.get(key),first:startOn??target,day:target,
    };
  }
  function focus(label:string){
    setFilter(false);
    requestAnimationFrame(()=>container.current?.querySelector<HTMLTextAreaElement>('textarea[aria-label="'+label+'"]')?.focus());
  }
  function addStep(){
    if (!base) {
      setFresh(true);
      focus("1단계 이름");
      return;
    }
    setExtra([...extra,{key:crypto.randomUUID(),title:"",requirement:"optional"}]);
    focus((steps.length+1)+"단계 이름");
  }
  function addDot(step:WorkflowStepDefinition,index:number){
    const next={key:crypto.randomUUID(),title:"",done:false,important:false};
    const key=dotSlot(step.key);
    setDraft(current=>({...current,[key]:{...current[key],additions:[...current[key]?.additions??[],next]}}));
    focus((index+1)+"단계 점 업무 "+(favoriteDots(step,draft).length+1)+" 이름");
  }
  function proceed(action:"copy"|"edit"){
    if(blocked || (action==="copy"?!canCopy:!canEdit))return;
    const projected=preview.outline?.plan;
    choose(action, data && projected ? {...data,plan:projected,selectedMaterials:preview.outline?.selectedMaterials}:undefined,input,preview.uploads,{
      day:date, scope:chosen, fresh:!data ? projected : undefined, checks:checkEdits?selectedChecks:undefined,
    });
  }
  const addCheck=<button type="button" className="fr-add-dot" disabled={readOnly||selectedChecks.length>=structureLimits.checklist}
          onClick={()=>{setChecks([...checks,""]);focus("체크 항목 "+(items.length+1)+" 이름");}}>＋ 체크 항목</button>;
  return <CalendarDrawerShell title="업무 등록 확인" dialogClass="favorite-review" centered
    navigation={navigation} draft={{dirty,label:"업무 복사 변경 사항",busy:reading}} onClose={close} blocked={busy}>
    <section className="fr-scroll" ref={container}>
      <div className="fr-intro">
        <div className="fr-date">
          <span className="fr-type">{task.shape==="bar"?"띠 업무":"점 업무"}</span>
          <label>마감일 <input type="date" aria-label="마감일" value={date} disabled={frozen} onChange={e=>setDate(e.target.value)}/></label>
          {startOn && <span>시작 {startOn}</span>}{time && <span>{time}</span>}
          {date===day && holiday && <span className="fr-holiday">{holiday}</span>}
        </div>
        {canEdit && canCopy && <button type="button" className="fr-more" disabled={blocked} onClick={()=>proceed("edit")}><Icon icon="settings"/>상세 설정</button>}
      </div>
      {choices(navigate)}
      <div className="fr-box">
        <CompareRow label="업무명" main original={task.title} result={title} badge="업무명" {...bind("main")}/>
      </div>
      <div className="fr-note">
        <label><input type="checkbox" disabled={frozen} checked={originalMode} onChange={e=>setOriginalMode(e.target.checked)}/> 원본 구성 그대로 복사</label>
        <div role="status">{originalMode ? "구성은 읽기 전용입니다. 선택을 해제하면 작성하던 초안이 복원됩니다." :
          "이번 회차에서만 추가·제외할 수 있습니다."}</div>
      </div>
      <div className="fr-owner">
        <span className="fr-swatch" style={{backgroundColor:dutyBandPalette[chosen].color}}/>
        <label>주관<select value={chosen} disabled={readOnly} onChange={e=>setScope(e.target.value as DutyBandScope)}>
          {ownership.allowed.map(k=><option key={k} value={k}>{dutyBandPalette[k].label}</option>)}
        </select></label>
        <span>{task.category} · 담당 {owner} · 본인 비공개 · 미완료</span>
        {source?.dueOn && <span>원본 마감 {source.dueOn}</span>}
        {ownership.fallback && chosen==="personal" && <small>원본 주관 팀을 사용할 권한이 확인되지 않아 내 업무로 시작합니다.</small>}
        <small>주관은 달력 표시용입니다. 공유·승인·집행 이력은 복사하지 않습니다.</small>
      </div>
      {base && hasExpense && <div className="fr-budget">
        <strong>점 업무 예정액 합계 · 이전 {won(before.entered ? before.total : null)} → 이번 {won(after.entered ? after.total : null)}</strong>
        {!!after.missing && <span> · 미입력 {after.missing}건 제외</span>}
        <small>업무 전체 예정액 {won(source?.metadata?.amount)}은 따로 집계합니다. 날짜별 예외 금액과 실제 지출은 가져오지 않습니다.</small>
      </div>}
      {!pending && !stale && !base && source?.metadata?.expenditure && <div className="fr-budget">업무 예정액 {won(source.metadata.amount)} · 상세 설정에서 수정 가능</div>}
      {status}
      {!pending && (base || task.shape==="bar") && <div className="fr-title">
        <h4>진행 단계</h4>
        {base && <span>단계 {kept.length}개 · {pointCount}</span>}
        <div className="fr-tools">
          {preview.total>1 && <button type="button" disabled={readOnly} onClick={()=>selectAll(!!omitted)}>
            {omitted?"모두 선택":"모두 해제"}</button>}
          {showFilter && <button type="button" aria-pressed={onlyChanges} onClick={()=>setFilter(!filter)}>
            {onlyChanges?"전체 보기":"변경만 보기"}</button>}
          {!data && !originalMode && fresh && <button type="button" disabled={readOnly} onClick={()=>setFresh(false)}>− 단계 빼기</button>}
          <button type="button" disabled={readOnly || kept.length>=workflowStepLimit} onClick={addStep}>
             {base?"＋ 단계 추가":fresh===false?"＋ 단계 복원":"＋ 진행 단계"}</button>
        </div>
      </div>}
      {steps.map((step,i)=>{
        const key=dotSlot(step.key), label=(i+1)+"단계";
        const removed=!!draft[key]?.excluded;
        const all=favoriteDots(step,draft);
        const changedDot=(d:WorkflowStageSubtask)=>preview.changed.has(dotSlot(step.key,d.key));
        if(onlyChanges && !changedSlot(step) && !all.some(changedDot))return null;
        return <section className="fr-box" key={key} aria-label={label}>
          <CompareRow label={label} original={step.title} result={step.title} badge={<b>{i+1}</b>}
            removable={!protectedStep(base!,step)} added={!step.title} {...bind(key)}/>
          {!removed && <>
            {all.map((dot,j)=>{
              if(onlyChanges && !changedDot(dot))return null;
              const slot=dotSlot(step.key,dot.key);
              return <CompareRow key={slot} label={label+" 점 업무 "+(j+1)} original={dot.title}
                dot={dot} result={dot.title} badge={j+1} removable added={!dot.title} {...bind(slot)}/>;
            })}
            <button type="button" className="fr-add-dot" aria-label={label+" 점 업무 추가"}
              disabled={readOnly || all.filter(d=>!draft[dotSlot(step.key,d.key)]?.excluded).length>=workflowStageSubtaskLimit}
              onClick={()=>addDot(step,i)}>＋ 점 업무</button>
          </>}
        </section>;
      })}
      {data && summary}
      {!pending && !items.length && <div className="fr-list fr-empty">{addCheck}</div>}
      {!pending && !!items.length && <details className="fr-list" open>
        <summary>체크 항목 {selectedChecks.length}개</summary>
        {items.map((name,index)=>{
          const key="check:"+index;
          const edit=draft[key]??{};
          const label="체크 항목 "+(index+1);
          return <div className="fr-line" key={key} data-excluded={edit.excluded||undefined}>
            <textarea aria-label={label+" 이름"} rows={1} maxLength={structureLimits.title} value={edit.title??name}
              placeholder="체크 항목 이름" disabled={readOnly||edit.excluded}
              onChange={e=>bind(key).change({title:e.target.value.replace(/\p{Cc}+/gu," ")})}/>
            <button type="button" disabled={readOnly} className="fr-minus" aria-label={label+(edit.excluded?" 다시 포함":" 제외")}
              onClick={()=>bind(key).change({excluded:!edit.excluded})}>{edit.excluded?"＋ 복원":"−"}</button>
          </div>;
        })}
        {addCheck}
      </details>}
      <details className="fr-policy">
        <summary>복사 범위 · 내 업무</summary>
        <div>{task.category} · 담당 {owner} · 미완료</div>
        {data && <div>남긴 단계와 점 업무의 자료만 참고용으로 연결합니다.</div>}
        {data && <small>원본 회차 {workflowIdLabel(data.sourceId)} · {data.revision}판 · 적용 절차 {data.plan.basisVersion}
          {!!data.linked && " · 연결 업무 "+data.linked+"건은 새 점으로 만듭니다."}</small>}
        <div>원본과 이전 배정, 대화는 그대로 남습니다.</div>
      </details>
    </section>
    <footer className="fr-footer">
      <div className="fr-feedback" aria-live="polite">
        {error || !canCopy && !canEdit ? <span role="alert">{error || "이 업무를 등록할 권한이 없습니다."}</span> :
          reading?"새 파일 확인 중…":materials.pending?"원본 자료 확인 중…":pending?"원본 확인 중…":
          <>{!omitted&&!preview.outstanding&&!preview.uploads.length && <span>원본은 유지됩니다.</span>}
            {!!omitted && <span className="fr-omit">점 업무 {omitted}개 제외</span>}
            {!!preview.uploads.length && <span>새 파일 {preview.uploads.length}건</span>}
            {!!preview.outstanding && <span className="fr-required">자료 등록 필요 {preview.outstanding}건</span>}</>}
      </div>
      <div className="fr-buttons">
        <button type="button" disabled={reading} onClick={()=>navigate(close)}>취소</button>
        <button type="button" disabled={blocked} className="shared-duty-primary"
          onClick={()=>proceed(canCopy?"copy":"edit")}>{canCopy?"등록":"상세 설정"}</button>
      </div>
    </footer>
  </CalendarDrawerShell>;
}
