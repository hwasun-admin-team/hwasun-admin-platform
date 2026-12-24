import { useId, useRef, useState, type ReactNode } from "react";
import { CalendarDrawerShell, type DrawerNavigation } from "./shared-duty-calendar-drawer-shell";
import { useCopyMaterials, type CopyOutline, type useCopyOutline } from "./calendar-copy-outline";
import { dotSlot, projectFavorite, type FavoriteDraft, type FavoriteEdit } from "./calendar-favorite-plan";
import { materialByOwner, materialHint, materialPerDay, needsNewMaterial } from "./duty-material-reminder";
import { DutyMaterialOptions } from "./duty-material-options";
import { personalCopy, favoriteChecklist } from "./calendar-personal-copy";
import type { CalendarQuickTask } from "./shared-duty-calendar-suggestions";
import { structureLimits, type SharedDuty } from "./shared-staff-duty-api";
import { workflowStepTitleLimit, type WorkflowStageSubtask } from "./staff-workflow-model";
import { verifyFavoriteFile, type FavoriteUpload } from "./staff-workflow-received-plan";
import { staffWorkflowFileAccept } from "./staff-workflow-files-api";
import { WorkflowActionIcon as Icon } from "./workflow-action-button";
import "./calendar-favorite-review.css";

type ReviewProps = {
  task: CalendarQuickTask; source?: SharedDuty; day:string; dayLabel:string; holiday:string;
  time?:string; owner:string; outline: ReturnType<typeof useCopyOutline>;
  status:ReactNode; choices: (navigate:DrawerNavigation)=>ReactNode;
  pending:boolean; busy:boolean; canCopy:boolean; canEdit:boolean; startEditing:boolean;
  resolveTitle?:(original:string,input?:string)=>string;
  close:()=>void;
  choose:(action:"copy"|"edit", plan?:CopyOutline, input?:string, uploads?:FavoriteUpload[])=>void;
};

function References({names}: {names?:string[]}) {
  return names?.length ? <details className="fr-references">
    <summary><Icon icon="link"/>원본 자료 {names.length}건</summary>
    <ul>{names.map((name,i)=><li key={i}>{name}</li>)}</ul>
  </details> : null;
}

type RowProps = {
  label:string; original:string; edit:FavoriteEdit; change:(patch:FavoriteEdit)=>void;
  reset:()=>void; changed:boolean; result:string; badge:ReactNode; names?:string[];
  dot?:WorkflowStageSubtask; main?:boolean; locked:boolean; onReading:(busy:boolean)=>void;
};

function CompareRow({label,original,edit,change,reset,changed,result,badge,names,dot,main,locked,onReading}:RowProps) {
  const [show,setShow] = useState(false);
  const [error,setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const panel = useId();
  const inputLabel = main ? "새 업무명" : label+" 이름";
  const excluded = !!dot && !!edit.excluded;
  const value = excluded ? original : edit.title ?? original;
  const hint = materialHint(dot?.evidenceHint);
  const required = edit.required ?? needsNewMaterial(dot?.evidenceHint);
  const perDay = edit.perDay ?? materialPerDay(dot?.evidenceHint);
  const byOwner = edit.byOwner ?? materialByOwner(dot?.evidenceHint);
  const hintChanged = (edit.hint ?? hint).trim() !== hint;
  async function pick(file?:File) {
    if (!file) return;
    setError("");
    onReading(true);
    try {
      await verifyFavoriteFile(file);
      change({file});
    } catch (e) {
      setShow(true);
      setError(e instanceof Error ? e.message : "파일을 확인하지 못했습니다. 다시 선택해 주세요.");
    } finally { onReading(false); }
  }
  return <div className={"favorite-row "+(dot ? "fr-dot" : main ? "fr-main" : "fr-stage")}
    data-changed={changed || undefined} data-excluded={excluded || undefined}>
    <div className="fr-original">
      <div className="fr-line">
        {dot ? <label className="fr-pick" title={(excluded ? "가져오기 · " : "제외 · ")+original}>
          <input type="checkbox" aria-label={label+" 가져오기"} checked={!excluded} disabled={locked}
            onChange={e=>change({excluded:!e.currentTarget.checked})}/>
          <span aria-hidden="true">{badge}</span>
        </label> : <span className="fr-node">{badge}</span>}
        <textarea rows={1} aria-label={inputLabel} disabled={locked || excluded} required maxLength={main ? structureLimits.title : workflowStepTitleLimit}
          value={value} aria-invalid={!value.trim()} title={value}
          onChange={e=>change({title:e.currentTarget.value.replace(/[\r\n]+/g," ")})}/>
        {dot && !excluded && <button type="button" aria-expanded={show} aria-controls={panel} aria-label={label+" 자료"}
          className="fr-material-btn" onClick={()=>setShow(!show)}>
          <Icon icon="attach"/>자료{names?.length ? " "+names.length : ""}<Icon icon={show?"chevronUp":"chevronDown"}/>
        </button>}
      </div>
      {value !== original && <small className="fr-before">기존 · {original}</small>}
      {!dot && <References names={names}/>}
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
      {changed && <button type="button" className="fr-undo" disabled={locked}
        aria-label={label+(excluded ? " 다시 포함" : " 되돌리기")} title={excluded ? "다시 포함" : "이 항목만 되돌리기"}
        onClick={()=>{setError(""); if (excluded) change({excluded:false}); else reset();}}><Icon icon="undo"/></button>}
    </div>
    {dot && <div className="fr-materials" id={panel} hidden={!show || excluded}>
      <div>
        <References names={names}/>
        <label>자료 안내
          <textarea rows={1} aria-label={label+" 자료 안내"} value={edit.hint ?? hint} disabled={locked} placeholder="예시 · 이번 달 지급 내역서"
            maxLength={workflowStepTitleLimit} onChange={e=>change({hint:e.currentTarget.value.replace(/[\r\n]+/g," ")})}/>
        </label>
        {hintChanged && <small>기존 안내 · {hint || "없음"}</small>}
      </div>
      <div>
        <div className="fr-file-tools">
          <input type="file" ref={fileInput} hidden aria-label={label+" 새 파일"} disabled={locked}
            accept={staffWorkflowFileAccept} onChange={e=>{void pick(e.currentTarget.files?.[0]);e.currentTarget.value="";}}/>
          <button type="button" disabled={locked} onClick={()=>fileInput.current?.click()}>
            <Icon icon="attach"/>{edit.file ? "새 파일 변경" : "새 파일 선택"}</button>
          {edit.file && <button type="button" disabled={locked} onClick={()=>{change({file:undefined});setError("");}}>선택 취소</button>}
          <label className="fr-mark"><input type="checkbox" disabled={locked} checked={required} aria-label={label+" 자료 등록 필요"}
            onChange={e=>change({required:e.currentTarget.checked})}/>자료 등록 필요</label>
        </div>
        <small>{required && perDay ? "여기서 고른 파일은 공통 자료예요. 날짜별 자료는 일정에서 따로 등록하세요."
          : required ? "새 파일을 등록할 때까지 알려드립니다." : "기존 자료는 참고용으로 연결됩니다."}</small>
        {error && <p role="alert">{error}</p>}
      </div>
      {required && <DutyMaterialOptions label={label} locked={locked} perDay={perDay} byOwner={byOwner} onChange={change}/>}
    </div>}
  </div>;
}

export function FavoriteReview({task,source,day,dayLabel,holiday,time,owner,outline,status,choices,
  pending,busy,canCopy,canEdit,startEditing,resolveTitle,close,choose}:ReviewProps) {
  const navigation = useRef<DrawerNavigation|null>(null);
  const [draft,setDraft] = useState<FavoriteDraft>({});
  const [editing,setEditing] = useState(startEditing);
  const [reading,setReading] = useState(false);
  const [filter,setFilter] = useState(false);
  const materials = useCopyMaterials(outline.materials);
  const data = outline.data;
  const startOn = personalCopy(task,source,"",day).calendar.startOn;
  const checklist = favoriteChecklist(source,day);
  const steps = data?.plan.steps ?? [];
  const saved = projectFavorite(data,draft);
  const count = saved.changed.size + Number((draft.main?.title ?? task.title).trim() !== task.title.trim());
  const dirty = count > 0;
  const paused = !editing && dirty;
  const active = paused ? {} : draft;
  const preview = paused ? projectFavorite(data,{}) : saved;
  const input = active.main?.title ?? task.title;
  const title = resolveTitle?.(task.title,input) ?? input.trim();
  const error = !title ? "새 업무명을 입력해 주세요." : preview.error;
  const readOnly = busy || reading || paused || pending;
  const blocked = busy || pending || reading || !!error;
  const showFilter = editing && preview.changed.size > 0;
  const onlyChanges = showFilter && filter;
  const navigate:DrawerNavigation = next=>navigation.current?.(next);
  const omitted = preview.excluded.size;
  const pointCount = "점 업무 "+preview.included+(omitted ? "/"+preview.total : "")+"개";
  const edits = editing ? count-omitted : 0;
  // Placement counts include the original task's files. After deselecting a
  // dot, count only the surviving destinations, including common stage files.
  let summary = materials.summary;
  if (omitted && materials.names) {
    let common = 0, point = 0;
    for (const step of preview.outline!.plan.steps) {
      common += materials.names.get(dotSlot(step.key))?.length ?? 0;
      for (const dot of step.subtasks ?? []) point += materials.names.get(dotSlot(step.key,dot.key))?.length ?? 0;
    }
    summary = <div className="copy-material-summary" role="status">
      {[common && "단계 자료 "+common+"건",point && "점 업무 자료 "+point+"건"].filter(Boolean).join(" · ") || "연결할 자료 없음"}
    </div>;
  }

  function selectAll(include:boolean) {
    setEditing(true);
    setFilter(false);
    setDraft(current=>{
      const next = {...current};
      for (const step of steps) for (const dot of step.subtasks ?? []) {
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
        setEditing(true);
        setDraft(current=>({...current,[key]:{...current[key],...patch}}));
      },
      reset:()=>setDraft(current=>{const copy={...current}; delete copy[key]; return copy;}),
      locked:readOnly, onReading:setReading, names:materials.names?.get(key),
    };
  }
  function proceed(action:"copy"|"edit") {
    if (!blocked) choose(action,preview.outline,input,preview.uploads);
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
          <button type="button" disabled={reading} aria-pressed={!editing} onClick={()=>setEditing(false)}><Icon icon="check"/>그대로</button>
          <button type="button" disabled={reading} aria-pressed={editing} onClick={()=>setEditing(true)}><Icon icon="edit"/>변경</button>
        </div>
      </div>
      {choices(navigate)}
      {paused && <div className="fr-note" role="status">원본 구성으로 복사합니다. ‘변경’을 누르면 작성한 내용이 돌아옵니다.</div>}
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
          const dots = step.subtasks ?? [];
          const retained = new Map(next.subtasks?.map(dot=>[dot.key,dot]));
          if (onlyChanges && !preview.changed.has(key) && !dots.some(d=>preview.changed.has(dotSlot(step.key,d.key)))) return null;
          return <section className="fr-box" key={key} aria-label={label}>
            <CompareRow label={label} original={step.title} result={next.title} badge={<b>{i+1}</b>} {...bind(key)}/>
            {dots.map((dot,j)=>{
              const slot = dotSlot(step.key,dot.key);
              if (onlyChanges && !preview.changed.has(slot)) return null;
              return <CompareRow key={slot} label={label+" 점 업무 "+(j+1)} original={dot.title} dot={dot}
                result={retained.get(dot.key)?.title ?? ""} badge={j+1} {...bind(slot)}/>;
            })}
          </section>;
        })}
        {summary}
      </>}
      {!data && !pending && !checklist.length && <p className="fr-empty">이 원본에는 진행 단계와 점 업무가 없습니다.</p>}
      {!!checklist.length && <details className="fr-list" open={!data}>
        <summary>체크 항목 {checklist.length}개 포함 · 기존과 동일</summary>
        <ul>{checklist.map((item,i)=><li key={i}>{item.title}</li>)}</ul>
      </details>}
      <details className="fr-policy">
        <summary>복사 범위 · 내 업무</summary>
        <div>{task.category} · 담당 {owner} · 미완료</div>
        {data && <div>단계와 선택한 점 업무의 자료는 참고용으로 연결합니다.</div>}
        <div>원본과 이전 배정, 대화는 그대로 남습니다.</div>
      </details>
    </section>
    <footer className="fr-footer">
      <div className="fr-feedback" aria-live="polite">
        {error || !canCopy && !canEdit ? <span role="alert">{error || "이 업무를 등록할 권한이 없습니다."}</span> :
          reading ? "새 파일 확인 중…" : pending ? "원본을 확인해 주세요." :
          <><b>{preview.total ? pointCount : edits ? edits+"곳 변경" : "원본 구성 유지"}</b>
            {!!omitted && <span className="fr-omit">{omitted}개 제외</span>}
            {!!preview.total && !!edits && <span>{edits}곳 수정</span>}
            {!!preview.uploads.length && <span>새 파일 {preview.uploads.length}건</span>}
            {!!preview.outstanding && <span className="fr-required">자료 등록 필요 {preview.outstanding}건</span>}</>}
      </div>
      <div className="fr-buttons">
        <button type="button" disabled={reading} onClick={()=>navigate(close)}>취소</button>
        {canEdit && <button type="button" disabled={blocked} aria-label="수정 후 등록" title="날짜·예산·세부 설정을 확인한 뒤 등록"
          onClick={()=>proceed("edit")}>수정 후 등록</button>}
        {canCopy && <button type="button" disabled={blocked} className="shared-duty-primary" aria-label="내 업무로 복사"
          onClick={()=>proceed("copy")}>내 업무로 복사</button>}
      </div>
    </footer>
  </CalendarDrawerShell>;
}
