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
import { workflowStageSubtaskLimit, workflowStepTitleLimit, type WorkflowStageSubtask } from "./staff-workflow-model";
import type { FavoriteUpload } from "./staff-workflow-received-plan";
import { DutyDotUpload } from "./duty-dot-upload";
import { WorkflowActionIcon as Icon } from "./workflow-action-button";
import "./calendar-favorite-review.css";

type ReviewProps = {
  task: CalendarQuickTask; source?: SharedDuty; day:string; dayLabel:string; holiday:string;
  time?:string; owner:string; ownership:ReturnType<typeof copyOwner>; outline: ReturnType<typeof useCopyOutline>;
  status:ReactNode; choices: (navigate:DrawerNavigation)=>ReactNode;
  pending:boolean; busy:boolean; canCopy:boolean; canEdit:boolean; startEditing:boolean;
  resolveTitle?:(original:string,input?:string)=>string;
  close:()=>void;
  choose:(action:"copy"|"edit", plan?:CopyOutline, input?:string, uploads?:FavoriteUpload[], scope?:DutyBandScope)=>void;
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
  dot?:WorkflowStageSubtask; main?:boolean; locked:boolean; onReading:(busy:boolean)=>void;
};

function CompareRow(props:RowProps) {
  const {label,original,edit,change,reset,changed,result,badge,names,dot,main,locked,onReading,added}=props;
  const [round,setRound] = useState(0);
  const [show,setShow] = useState(false);
  const panel = useId();
  const inputLabel = main ? "새 업무명" : label+" 이름";
  const excluded = !!dot && !!edit.excluded;
  const value = excluded ? original : edit.title ?? original;
  const hint = materialHint(dot?.evidenceHint);
  const required = edit.required ?? needsNewMaterial(dot?.evidenceHint);
  const perDay = edit.perDay ?? materialPerDay(dot?.evidenceHint);
  const byOwner = edit.byOwner ?? materialByOwner(dot?.evidenceHint);
  const hintChanged = (edit.hint ?? hint).trim() !== hint;
  return <div className={"favorite-row "+(dot ? "fr-dot" : main ? "fr-main" : "fr-stage")}
    data-dot-key={dot?.key} data-added={added || undefined} data-changed={changed || undefined} data-excluded={excluded || undefined}>
    <div className="fr-original">
      <div className="fr-line">
        {dot ? <label className="fr-pick" title={(excluded ? "가져오기 · " : "제외 · ")+original}>
          <input type="checkbox" aria-label={label+" 가져오기"} checked={!excluded} disabled={locked}
            onChange={e=>change({excluded:!e.currentTarget.checked})}/>
          <span aria-hidden="true">{badge}</span>
        </label> : <span className="fr-node">{badge}</span>}
        <textarea rows={1} aria-label={inputLabel} placeholder={added?"새 점 업무 이름":undefined} disabled={locked || excluded} required maxLength={main ? structureLimits.title : workflowStepTitleLimit}
          value={value} aria-invalid={!value.trim()} title={value}
          onChange={e=>change({title:e.currentTarget.value.replace(/[\r\n]+/g," ")})}/>
        {dot && !excluded && <button type="button" aria-expanded={show} aria-controls={panel} aria-label={label+" 자료"}
          className="fr-material-btn" onClick={()=>setShow(!show)}>
          <Icon icon="attach"/>자료{names?.length ? " "+names.length : ""}<Icon icon={show?"chevronUp":"chevronDown"}/>
        </button>}
      </div>
      {added && <small className="fr-before">이번 회차에 추가</small>}
      {!added && value !== original && <small className="fr-before">기존 · {original}</small>}
      {!dot && <References {...props}/>}
      {dot && !excluded && !show && hint && <small className="fr-before">자료 · {hint}</small>}
    </div>
    <span className="fr-arrow" aria-hidden="true">→</span>
    <div className="fr-out">
      {excluded ? <span className="fr-omit"><Icon icon="remove"/>이번엔 제외</span> : <div className="fr-out-body">
        {!result ? <b role="alert">이름을 입력해 주세요</b> :
          main ? <h3>{result}</h3> :
          result !== original.trim() ? <strong>{result}</strong> :
          <span className="fr-same"><Icon icon="check"/>{changed ? "이름은 기존과 동일" : "기존과 동일"}</span>}
        {main && result && result !== value.trim() && <small>중복 이름 · 자동 번호</small>}
        {hintChanged && <span className="fr-hint">자료 안내 · {edit.hint?.trim() || "삭제"}</span>}
        {edit.file && <span className="fr-file"><Icon icon="attach"/>새 자료 · {edit.file.name}</span>}
        {required && (!edit.file || perDay) && <span className="fr-required"><Icon icon="bellOn"/>
          자료 등록 필요 · {perDay?"날짜별":"한 번"} · {byOwner?"업무 담당자":"협조 담당자"}</span>}
        {!required && needsNewMaterial(dot?.evidenceHint) && <small>등록 필요 해제</small>}
      </div>}
      {dot && !locked && !excluded && <button type="button" className="fr-omit-button" aria-label={label+" 이번 회차에서 제외"}
        onClick={()=>change({excluded:true})}>− 이번 회차에서 제외</button>}
      {changed && <button type="button" className="fr-undo" disabled={locked}
        aria-label={label+(excluded ? " 다시 포함" : " 되돌리기")} title={excluded ? "다시 포함" : "이 항목만 되돌리기"}
        onClick={()=>{if (excluded) change({excluded:false}); else { reset(); setRound(n=>n+1); }}}><Icon icon="undo"/>{excluded ? "다시 포함" : added ? "추가 취소" : "되돌리기"}</button>}
    </div>
    {dot && <DotPlan key={round} {...props}/>}
    {dot && <div className="fr-materials" id={panel} hidden={!show || excluded}>
      <div>
        <References {...props}/>
        <label>준비할 자료
          <textarea rows={1} aria-label={label+" 자료 안내"} value={edit.hint ?? hint} disabled={locked} placeholder="예시 · 이번 달 지급 내역서"
            maxLength={workflowStepTitleLimit} onChange={e=>change({hint:e.currentTarget.value.replace(/[\r\n]+/g," ")})}/>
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

export function FavoriteReview({task,source,day,dayLabel,holiday,time,owner,ownership,outline,status,choices,
  pending,busy,canCopy,canEdit,startEditing,resolveTitle,close,choose}:ReviewProps) {
  const navigation = useRef<DrawerNavigation|null>(null);
  const [draft,setDraft] = useState<FavoriteDraft>({});
  const [editing,setEditing] = useState(startEditing);
  const [reading,setReading] = useState(false);
  const [filter,setFilter] = useState(false);
  const [scope,setScope] = useState<DutyBandScope>();
  const chosen = editing && scope && ownership.allowed.includes(scope) ? scope : ownership.scope;
  const materials = useCopyMaterials(outline.materials);
  // Do not reapply unsaved edits to another revision with the same step keys.
  const loadedRevision=JSON.stringify([source?.revision,outline.data?.revision]);
  const reviewed=useRef<string | undefined>(undefined);
  useLayoutEffect(()=>{
    if (!pending && reviewed.current===undefined) reviewed.current=loadedRevision;
  },[pending,loadedRevision]);
  const stale=!pending && reviewed.current!==undefined && reviewed.current!==loadedRevision;
  const data = stale ? undefined : outline.data;
  const startOn = personalCopy(task,source,"",day).calendar.startOn;
  const checklist = favoriteChecklist(source,day);
  const steps = data?.plan.steps ?? [];
  const saved = projectFavorite(data,draft,materials.placements);
  const count = saved.changed.size + Number((draft.main?.title ?? task.title).trim() !== task.title.trim());
  const dirty = count > 0 || (!data && !!Object.keys(draft).length) || !!scope && scope!==ownership.scope;
  const paused = !editing && dirty;
  const active:FavoriteDraft = editing ? draft : {};
  const preview = !editing ? projectFavorite(data,{},materials.placements) : saved;
  const before=stageExpenseTotals(steps.flatMap(step=>step.subtasks ?? []));
  const after=stageExpenseTotals(preview.outline?.plan.steps.flatMap(step=>step.subtasks ?? []) ?? []);
  const input = active.main?.title ?? task.title;
  const title = resolveTitle?.(task.title,input) ?? input.trim();
  const error = stale ? "원본 회차가 변경되었습니다. 닫은 뒤 최신 업무를 선택하세요." : !title ? "새 업무명을 입력해 주세요." : preview.error || copyDateError(preview.outline?.plan.dotPlans,startOn,day)
    || (materials.failed ? "원본 자료를 다시 확인해 주세요." : "");
  const readOnly = busy || reading || !editing || pending || stale;
  const blocked = busy || pending || reading || !!error || materials.pending;
  const showFilter = editing && preview.changed.size > 0;
  const onlyChanges = showFilter && filter;
  const navigate:DrawerNavigation = next=>navigation.current?.(next);
  const omitted = preview.excluded.size;
  const pointCount = "점 업무 "+preview.included+(omitted ? "/"+preview.total : "")+"개";
  const edits = editing ? count-omitted : 0;
  // Placement counts include the original task's files. After deselecting a
  // dot, count only the surviving destinations, including common stage files.
  let summary = materials.summary;
  if (preview.outline?.selectedMaterials && (omitted || preview.changed.size)) {
    let common = 0, point = 0;
    for (const file of preview.outline.selectedMaterials) if (file.dotKey) point++; else common++;
    summary = <div className="copy-material-summary" role="status">
      {[common && "단계 자료 "+common+"건",point && "점 업무 자료 "+point+"건"].filter(Boolean).join(" · ") || "연결할 자료 없음"}
    </div>;
  }

  function addDot(step:string) {
    const key=dotSlot(step);
    const dot={key:"copy-"+crypto.randomUUID(),title:"",done:false,important:false};
    setDraft(current=>({...current,[key]:{...current[key],additions:[...current[key]?.additions ?? [],dot]}}));
    setFilter(false);
    requestAnimationFrame(()=>document.querySelector<HTMLTextAreaElement>('.favorite-review [data-dot-key="'+dot.key+'"] textarea')?.focus());
  }
  function selectAll(include:boolean) {
    setFilter(false);
    setDraft(current=>{
      const next = {...current};
      for (const step of steps) for (const dot of favoriteDots(step,current)) {
        const key = dotSlot(step.key,dot.key);
        next[key] = {...current[key],excluded:!include};
      }
      return next;
    });
  }

  function bind(key:string) {
    return {
      edit: active[key] ?? {}, changed: key==="main" ? input.trim() !== task.title.trim() : preview.changed.has(key),
      change:(patch:FavoriteEdit)=>{
        setDraft(current=>({...current,[key]:{...current[key],...patch}}));
      },
      reset:()=>setDraft(current=>{
        const copy={...current};
        if (current[key]?.additions?.length) copy[key]={additions:current[key].additions};
        else delete copy[key];
        for (const step of steps) {
          const stage=dotSlot(step.key);
          const additions=copy[stage]?.additions;
          if (additions?.some(dot=>dotSlot(step.key,dot.key)===key)) {
            copy[stage]={...copy[stage],additions:additions.filter(dot=>dotSlot(step.key,dot.key)!==key)};
          }
        }
        return copy;
      }),
      locked:readOnly, onReading:setReading, names:materials.names?.get(key),files:materials.placements?.get(key),first:startOn ?? day,day,
    };
  }
  function proceed(action:"copy"|"edit") {
    if (!blocked) choose(action,preview.outline,input,preview.uploads,chosen);
  }
  return <CalendarDrawerShell title="업무 등록 확인" dialogClass="favorite-review" centered
    navigation={navigation} draft={{dirty,label:"업무 복사 변경 사항",busy:reading}} onClose={close} blocked={busy}>
    <section className="fr-scroll">
      <div className="fr-intro">
        <div className="fr-date">
            <span className="fr-type">{task.shape==="bar"?"띠 업무":"점 업무"}</span>
            <Icon icon="calendar"/>
            <time dateTime={day}>{startOn && startOn+" ~ "}{dayLabel}</time>{time && <span>{time}</span>}
            {holiday && <span className="fr-holiday">{holiday}</span>}
        </div>
        <div className="fr-switch" role="group" aria-label="복사 방식">
          <button type="button" disabled={reading} aria-pressed={!editing} onClick={()=>setEditing(false)}><Icon icon="check"/>원본 구성 그대로 복사</button>
          <button type="button" disabled={reading} aria-pressed={editing} onClick={()=>setEditing(true)}><Icon icon="edit"/>새 사본 구성 변경</button>
        </div>
      </div>
      {choices(navigate)}
      <div className="fr-note" role="status">{paused
        ? "원본 구성을 모두 포함합니다. 보류한 초안은 ‘새 사본 구성 변경’으로 돌아가면 복원됩니다."
        : editing ? "이번 회차에만 적용됩니다. 점 업무를 제외해도 원본은 남습니다."
        : "모두 포함 · 읽기 전용입니다. 점 업무와 금액은 ‘새 사본 구성 변경’에서 조정하세요."}</div>
      <div className="fr-owner">
        <span className="fr-swatch" style={{backgroundColor:dutyBandPalette[chosen].color}}/>
        <label>주관<select value={chosen} disabled={readOnly} onChange={e=>setScope(e.target.value as DutyBandScope)}>
          {ownership.allowed.map(k=><option key={k} value={k}>{dutyBandPalette[k].label}</option>)}
        </select></label>
        <span>{task.category} · 담당 {owner} · 본인 비공개 · 미완료</span>
        {ownership.fallback && chosen==="personal" && <small>원본 주관 팀을 사용할 권한이 확인되지 않아 내 업무로 시작합니다.</small>}
        <small>주관과 색상은 달력 표시입니다. 이전 공유·담당·승인·집행 기록은 복사하지 않습니다.</small>
      </div>
      {data && <div className="fr-budget">
        <strong>점 업무 예정액 합계 · 이전 {won(before.entered ? before.total : null)} → 이번 {won(after.entered ? after.total : null)}</strong>
        {!!after.missing && <span> · 미입력 {after.missing}건 제외</span>}
        <small>업무 전체 예정액 {won(source?.metadata?.amount)}은 따로 집계합니다. 날짜별 예외 금액과 실제 지출은 가져오지 않습니다.</small>
        <small>원본 회차 {workflowIdLabel(data.sourceId)} · {data.revision}판 · 적용 절차 {data.plan.basisVersion}
          {!!data.linked && " · 연결 업무 "+data.linked+"건은 새 점으로 만듭니다."}</small>
      </div>}
      {!pending && !stale && !data && source?.metadata?.expenditure && <div className="fr-budget">업무 예정액 {won(source.metadata.amount)} · 상세 설정에서 수정 가능</div>}
      <div className="fr-cols" aria-hidden="true">
        <span>기존 <small>{source?.dueOn && "· "+source.dueOn}</small></span><span>→</span><span>변경 미리보기</span>
      </div>
      <div className="fr-box">
        <CompareRow label="업무명" main original={task.title} result={title} badge="업무명" {...bind("main")}/>
      </div>
      {status}
      {data && <>
        <div className="fr-title">
          <h4><Icon icon="checklist"/>{preview.total ? "가져올 점 업무" : "진행 타임라인"}</h4>
          <span>단계 {steps.length}개 · <b>{pointCount}</b></span>
          {(preview.total > 1 || showFilter) && <div className="fr-tools">
            {preview.total>1 && <button type="button" disabled={readOnly} onClick={()=>selectAll(!!omitted)}>
              {omitted?"모두 선택":"모두 해제"}</button>}
            {showFilter && <button type="button" aria-pressed={onlyChanges} onClick={()=>setFilter(!filter)}>
              {onlyChanges?"전체 보기":"변경만 보기"}</button>}
          </div>}
        </div>
        {steps.map((step,i)=>{
          const next = preview.outline!.plan.steps[i];
          const key = dotSlot(step.key);
          const label = (i+1)+"단계";
          const dots = favoriteDots(step,active);
          const retained = new Map(next.subtasks?.map(dot=>[dot.key,dot]));
          if (onlyChanges && !preview.changed.has(key) && !dots.some(d=>preview.changed.has(dotSlot(step.key,d.key)))) return null;
          return <section className="fr-box" key={key} aria-label={label}>
            <CompareRow label={label} original={step.title} result={next.title} badge={<b>{i+1}</b>} {...bind(key)}/>
            {dots.map((dot,j)=>{
              const slot = dotSlot(step.key,dot.key);
              if (onlyChanges && !preview.changed.has(slot)) return null;
              return <CompareRow key={slot} label={label+" 점 업무 "+(j+1)} original={dot.title} dot={dot} added={j>=(step.subtasks?.length ?? 0)}
                result={retained.get(dot.key)?.title ?? ""} badge={j+1} {...bind(slot)}/>;
            })}
            {editing && <button type="button" className="fr-add" disabled={readOnly || (next.subtasks?.length ?? 0)>=workflowStageSubtaskLimit}
              aria-label={label+" 이번 회차에 추가"} onClick={()=>addDot(step.key)}>＋ 이번 회차에 추가</button>}
          </section>;
        })}
        {summary}
      </>}
      {!stale && !data && !pending && !checklist.length && <p className="fr-empty">이 원본에는 진행 단계와 점 업무가 없습니다.</p>}
      {!!checklist.length && <details className="fr-list" open={!data}>
        <summary>체크 항목 {checklist.length}개 포함 · 기존과 동일</summary>
        <ul>{checklist.map((item,i)=><li key={i}>{item.title}</li>)}</ul>
      </details>}
      <details className="fr-policy">
        <summary>복사 범위 · 원본 보존</summary>
        <div>{task.category} · 담당 {owner} · 미완료</div>
        {data && <div>단계와 선택한 점 업무의 자료는 참고용으로 연결합니다.</div>}
        <div>원본과 이전 배정, 대화는 그대로 남습니다.</div>
      </details>
    </section>
    <footer className="fr-footer">
      <div className="fr-feedback" aria-live="polite">
        {error || !canCopy && !canEdit ? <span role="alert">{error || "이 업무를 등록할 권한이 없습니다."}</span> :
          reading ? "새 파일 확인 중…" : materials.pending ? "원본 자료 확인 중…" : pending ? "원본을 확인해 주세요." :
          <><b>{preview.total ? pointCount : edits ? edits+"곳 변경" : "원본 구성 유지"}</b>
            {!!omitted && <span className="fr-omit">{omitted}개 제외</span>}
            {!!preview.total && !!edits && <span>{edits}곳 수정</span>}
            {!!preview.uploads.length && <span>새 파일 {preview.uploads.length}건</span>}
            {!!preview.outstanding && <span className="fr-required">자료 등록 필요 {preview.outstanding}건</span>}</>}
      </div>
      <div className="fr-buttons">
        <button type="button" disabled={reading} onClick={()=>navigate(close)}>취소</button>
        {canEdit && <button type="button" disabled={blocked} aria-label="상세 설정 후 새 업무 등록" title="날짜·예산·세부 설정을 확인한 뒤 등록"
          onClick={()=>proceed("edit")}>상세 설정 후 새 업무 등록</button>}
        {canCopy && <button type="button" disabled={blocked} className="shared-duty-primary" aria-label="새 업무 바로 등록"
          onClick={()=>proceed("copy")}>새 업무 바로 등록</button>}
      </div>
    </footer>
  </CalendarDrawerShell>;
}
