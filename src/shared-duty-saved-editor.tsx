import { useEffect, useRef, useState, type MouseEvent } from "react";
import { SharedDutyEditor, DutyShapeField, dutyDateSummary, type DutyEditorRow } from "./shared-duty-editor";
import { DutyBudgetFields, DutyNotesField, DutyOwnerField, DutyScheduleFields, calendarSettingsError, calendarSummary } from "./shared-duty-editor-fields";
import { dutyColorLabel, SharedDutyCalendarFields } from "./shared-duty-calendar-settings";
import { dutyAssigneeLabel } from "./shared-duty-assignees";
import { dutyCalendarInterval, dutyChecklistShape, dutyDatePlan } from "./shared-duty-calendar-layout";
import { calendarWithOwner, dutyBandPalette, dutyBandScope, dutyBandScopeForTeam, dutyDefaultColor, dutyLeadTeamForBandScope } from "./shared-duty-calendar-colors";
import { dutyBudgetSummary, emptyDutyMetadata } from "./shared-duty-metadata";
import { dutyStageSnapshot, type DutyStageSnapshot } from "./shared-duty-detail-overview";
import type { WorkflowDetails, WorkflowCaseSummary } from "./staff-workflow-model";
import { DutyAttachmentList, DutyAttachmentPicker } from "./shared-duty-attachments";
import type { DutyAttachmentApi } from "./shared-duty-attachment-api";
import { defaultSharedDutyCalendar, structureLimits, type DutyBandScope, type DutyDetailsChanges, type SharedDuty, type SharedDutyCalendarSettings } from "./shared-staff-duty-api";

type Props = {
  task: SharedDuty; index?: number; section: string; sections: readonly string[]; shareTeam?: string | null; colors: readonly string[];
  initialSection?: "budget" | "classification"; stage?: DutyStageSnapshot; calendarCase?: string; summary?: WorkflowCaseSummary; loadCase:(id:string)=>Promise<WorkflowDetails>; filesApi: DutyAttachmentApi; actor:string;
  busy:boolean; error?: string; onRetry?:()=>Promise<boolean>; onSkipFiles?:()=>Promise<boolean>; onClose:()=>void;
  onRelations: (opener:HTMLButtonElement)=>void; onSave:(changes:Partial<DutyDetailsChanges>,files:File[])=>Promise<boolean>;
};
export function SavedDutyEditor(p:Props) {
  const {task,index} = p;
  const child = index === undefined ? undefined : task.structure?.checklist[index];
  const done = !!task.completedAt || task.completedSubtasks?.some(item => item.index === index);
  const [requested] = useState(() => p.initialSection ? { key: p.initialSection } : undefined);
  const [initial] = useState(() => {
    const schedule = dutyDatePlan(task,index);
    const calendar: SharedDutyCalendarSettings = { ...(task.calendar ?? defaultSharedDutyCalendar),
      startOn:schedule.startOn,recurring:schedule.recurring,repeat:schedule.repeat };
    const metadata = task.metadata ?? { ...emptyDutyMetadata, expenditure: p.summary?.expenditure ?? (p.stage?.state === "ready" ? p.stage.expenditure ?? null : null) };
    return {revision:task.revision ?? 1, title:child?.title ?? task.title, section:child ? child.section ?? "" : task.structure?.section ?? p.section,
      workType:child ? child.workType : task.structure?.workType ?? null, visibility:task.visibility, metadata, calendar, dueOn:schedule.dueOn};
  });
  const [draft,setDraft] = useState(initial);
  const [files,setFiles] = useState<File[]>([]);
  const [count,setCount] = useState<number>();
  const [confirm,setConfirm] = useState(false);
  const confirmCancel = useRef<HTMLButtonElement>(null);
  const [readingAttachment,setReadingAttachment] = useState(false);
  const busy = p.busy || readingAttachment;
  useEffect(() => {
    if (child) return;
    let live = true;
    void p.filesApi.list(task.id).then(rows => { if(live) setCount(rows.length); },() => { if(live) setCount(undefined); });
    return () => { live = false; };
  },[p.filesApi,task.id,!!child]);
  useEffect(() => { if (confirm) confirmCancel.current?.focus(); },[confirm]);
  const stale = (task.revision ?? 1) !== initial.revision;
  const selectedShape = dutyChecklistShape(task,index) ?? dutyCalendarInterval({calendar:draft.calendar,visibility:draft.visibility,dueOn:draft.dueOn})?.shape ??
    (draft.calendar.importance === "low" ? "dot" : "bar");
  function setCalendar(calendar:SharedDutyCalendarSettings,dueOn=draft.dueOn) { setDraft(previous => ({...previous,calendar,dueOn})); }
  function openRelations(event: MouseEvent<HTMLButtonElement>) { p.onRelations(event.currentTarget); }
  async function save(confirmed=false) {
    if (busy || stale || !draft.title.trim()) return;
    if (!confirmed && draft.visibility !== initial.visibility) {setConfirm(true); return;}
    const changes:Partial<DutyDetailsChanges> = {};
    if (draft.title.trim() !== initial.title) changes.title = draft.title.trim();
    if (draft.section !== initial.section) changes.section = draft.section || null;
    if (draft.workType !== initial.workType) changes.workType = draft.workType;
    if (draft.visibility !== initial.visibility) changes.visibility = draft.visibility;
    if (!done) {
      const changedCalendar = JSON.stringify(draft.calendar) !== JSON.stringify(initial.calendar);
      if (child) {
        if (changedCalendar || draft.dueOn !== initial.dueOn) changes.schedule = {startOn:draft.calendar.startOn,dueOn:draft.dueOn,
          recurring:draft.calendar.recurring,...(draft.calendar.repeat ? {repeat:draft.calendar.repeat} : {})};
      } else {
        if (draft.dueOn !== initial.dueOn) changes.dueOn=draft.dueOn;
        if (changedCalendar) changes.calendar=draft.calendar;
        if (JSON.stringify(initial.metadata) !== JSON.stringify(draft.metadata)) changes.metadata=draft.metadata;
      }
    }
    setConfirm(false);
    if (await p.onSave(changes,files)) p.onClose();
  }
  const budgetLocked = done || p.summary?.status === "closed";
  const meta = {value:draft.metadata,onChange:(metadata:typeof draft.metadata)=>setDraft(current => ({...current,metadata}))};
  const liveStage = p.stage?.state === "ready" && p.stage.dutyId === task.id && p.calendarCase === p.stage.id ? p.stage : undefined;
  const [fetched,setFetched] = useState<DutyStageSnapshot>();
  useEffect(() => {
    const id = p.calendarCase;
    if (!id || liveStage || child) return;
    let active = true;
    void p.loadCase(id).then(({case:entry}) => {
      if (active && entry.id === id && entry.dutyId === task.id) setFetched(dutyStageSnapshot(entry));
    }).catch(() => { if(active) setFetched({id,state:"error"}); });
    return () => {active=false;};
  },[p.calendarCase,p.loadCase,task.id,liveStage,!!child]);
  const cases = liveStage ?? (fetched?.state === "ready" && p.calendarCase === fetched.id && task.id === fetched.dutyId ? fetched : undefined);
  const link = <button type="button" onClick={openRelations}>상세정보 연동</button>;
  const sectionOptions = [...new Set([...p.sections,initial.section].filter(Boolean))];
  const owner = draft.calendar.bandScope ?? dutyBandScopeForTeam(draft.metadata.leadTeam) ?? dutyBandScope(task, p.shareTeam);
  const ownerLabel = owner ? dutyBandPalette[owner].label : undefined;
  const titles = [ownerLabel,draft.section,child ? "" : dutyColorLabel(draft.calendar)].filter(Boolean);
  const changeOwner = (bandScope: DutyBandScope) => setDraft(current => ({
    ...current,
    calendar: calendarWithOwner(current.calendar, bandScope),
    metadata: { ...current.metadata, leadTeam: dutyLeadTeamForBandScope(bandScope) },
  }));
  const rows:DutyEditorRow[] = [
    ...(!done ? [{key:"schedule" as const,error:calendarSettingsError(draft.calendar,draft.dueOn),summary:calendarSummary(draft.calendar,draft.dueOn,!child),
      fields:<DutyScheduleFields singleDay={selectedShape === "dot"} calendar={draft.calendar} dueOn={draft.dueOn}
        allowTimes={!child} onChange={setCalendar} />}] : []),
    {key:"people",summary:[task.assigneeId === p.actor ? "본인" : task.assigneeName,draft.visibility === "team" ? "팀 공유" : "비공개"].join(" · "),
      fields:<><p>담당자 · {dutyAssigneeLabel(task)}</p>{child ? <p>공유 범위는 상위 업무를 따릅니다.</p> :
        <label>공유 범위<select value={draft.visibility} disabled={!!done} onChange={e => setDraft({...draft,visibility:e.target.value === "team" ? "team" : "private"})}>
          <option value="private">비공개</option><option value="team" disabled={!p.shareTeam && initial.visibility !== "team"}>{p.shareTeam || "기존 공유 팀"}에 공유</option></select></label>}{link}</>},
    {key:selectedShape === "dot" ? "parent":"stages",summary:cases ? `단계 ${cases.stepCount}개 · 점 업무 ${cases.dotCount}개` :
      child ? "상위 업무" : p.calendarCase ? "진행 절차 연결됨" : "미설정",fields:link},
    ...(!child ? [{key:"budget" as const,summary:dutyBudgetSummary(draft.metadata),fields:budgetLocked ? <p>{dutyBudgetSummary(draft.metadata)}</p> : <DutyBudgetFields {...meta} expenditureLocked={task.purchaseLinked} />}] : []),
    {key:"classification",summary:titles.join(" · ") || "미지정",fields:<>
      <label>{child ? "하위업무 대분류" : "대분류"}<select value={draft.section} onChange={e=>setDraft({...draft,section:e.target.value})}>
        {(!initial.section || child) && <option value="">{child ? "상위 업무 분류" : "미지정"}</option>}
        {sectionOptions.map(section => <option key={section}>{section}</option>)}</select></label>
      {(task.structure || child) && <label>업무 구분<select value={draft.workType ?? ""} onChange={e=>setDraft({...draft,workType:e.target.value === "primary" ? "primary" : e.target.value === "secondary" ? "secondary" : null})}>
        <option value="">지정 안 함</option><option value="primary">주업무</option><option value="secondary">부업무</option></select></label>}
      {!child && !done && <><DutyOwnerField value={owner} team={p.shareTeam} onChange={changeOwner} />
        <SharedDutyCalendarFields dutyId={task.id} value={draft.calendar} dueOn={draft.dueOn} recentColors={p.colors}
        showStart={false} showRecurrence={false} onChange={calendar=>setCalendar(calendar)} /></>}
      {!child && done && <p>{ownerLabel || "주관 미지정"} · {draft.calendar.color || draft.calendar.defaultColor || dutyDefaultColor(task.id)}</p>}
    </>},
    {key:"notes",summary:[!child && draft.metadata.memo.trim() ? "메모 있음" : "",!child && (count !== undefined || files.length) ? `파일 ${(count ?? 0) + files.length}개` : ""].filter(Boolean).join(" · ") || "자료 확인",
      fields:child ? link : <><fieldset disabled={!!done}><DutyNotesField {...meta} /></fieldset>
        {!done && <DutyAttachmentPicker onPendingChange={setReadingAttachment} files={files} onChange={setFiles} disabled={busy} />}
        <DutyAttachmentList api={p.filesApi} dutyId={task.id} />{link}</>},
  ];
  const signature = JSON.stringify([draft,files.map(f=>[f.name,f.size,f.lastModified])]);
  return <SharedDutyEditor title="업무 수정" dates={dutyDateSummary(draft.calendar.startOn,draft.dueOn)} busy={busy} canSave={!!draft.title.trim() && !stale}
    nameField={<label>업무 명<textarea rows={1} maxLength={task.structure || child ? structureLimits.title : 200}
      placeholder="캘린더 표출" value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})} /></label>}
    shapeField={<DutyShapeField value={selectedShape} disabled={!!child || !!done} onChange={value =>
      setCalendar({...draft.calendar,importance:value === "bar" ? "high" : "low"})} />}
    rows={rows} requested={requested} signature={signature} onRestore={() => () => {setDraft(draft);setFiles(files);}} onSave={() => void save()} onClose={p.onClose}
    onCancelConfirmation={()=>setConfirm(false)} confirmation={confirm && <section className="duty-editor-confirm" role="alertdialog" aria-label="공유 범위 변경 확인">
      <p>{draft.visibility === "team" ? `${p.shareTeam || "기존 팀"}에 이 업무와 하위업무를 공유합니다. 팀원은 열람 권한이 있는 자료를 볼 수 있습니다.` : "이 업무와 하위업무의 팀 공유를 해제합니다."}</p>
      <button ref={confirmCancel} type="button" onClick={()=>setConfirm(false)}>계속 수정</button>
      <button type="button" disabled={busy} onClick={()=>void save(true)}>{draft.visibility === "team" ? "팀 공유하고 저장":"공유 해제하고 저장"}</button>
    </section>}
    error={<>{stale && <p role="alert">업무가 변경되었습니다. 닫은 뒤 최신 내용으로 다시 열어 주세요.</p>}{p.error && <p role="alert">{p.error}</p>}
      {p.onRetry && <button type="button" onClick={()=>void p.onRetry?.().then(ok=>{if(ok) p.onClose();})}>같은 요청 다시 보내기</button>}
      {p.onSkipFiles && <button type="button" onClick={()=>void p.onSkipFiles?.().then(ok=>{if(ok) p.onClose();})}>남은 첨부는 나중에</button>}</>} />;
}
