import { CalendarLinkDetail, RemoveCalendarLink, linkDay, linkIdentity } from "./calendar-link-card";
import { mapSearchRank } from "./staff-workflow-map-layout";
import { workflowIdLabel } from "./workflow-id-label";
import { StatusToast } from "./status-toast-view";
import { WorkflowActionButton, WorkflowActionIcon } from "./workflow-action-button";
import { createDutySearch } from "./shared-duty-search";
import { CalendarDrawerShell, type DrawerNavigation } from "./shared-duty-calendar-drawer-shell";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { dutyAssigneeLabel } from "./shared-duty-assignees";
import { saveWorkflowFile } from "./staff-workflow-save-file";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { dutyDatePlan } from "./shared-duty-calendar-layout";
import { workflowSourceRecords, workflowSourceBase, workflowSourceKey, type WorkflowSourceRecord as Dot } from "./staff-workflow-source-records";
import { SharedDutyError, type SharedDuty, type SharedDutyScope } from "./shared-staff-duty-api";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import type { createStaffWorkflowFilesApi, StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowFlow, WorkflowFlowCommand, WorkflowFlowLink, WorkflowHandoff } from "./staff-workflow-flow";
import type { WorkflowCaseSummary, WorkflowStep } from "./staff-workflow-model";
import { WorkflowEvidenceBundleDownload } from "./staff-workflow-evidence-bundle-download";
import "./staff-workflow-flow-panel.css";

const loadRelationMap = () => import("./calendar-workflow-relation-map");

type Api = Pick<ReturnType<typeof createStaffWorkflowApi>, "flow" | "flowCommand" | "get">;
type FileApi = Pick<ReturnType<typeof createStaffWorkflowFilesApi>, "list" | "download" | "downloadHandoff">;
type Stage = Pick<WorkflowStep, "key" | "title"> & Partial<Pick<WorkflowStep, "status">>;
type Common = {
  api: Api;
  fileApi: FileApi;
  locked?: boolean;
  reloadToken?: number;
  onPendingChange?: (value: boolean) => void;
  onChanged?: () => void;
};
const dateText = (date: string | null) => date ? date.slice(0, 10) : "날짜 미정";
const errorText = (error: unknown) => error instanceof Error ? error.message : "업무 정보를 확인할 수 없습니다. 다시 시도해 주세요.";
const time = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" });

export function useRead<T>(load: () => Promise<T>, revision = 0) {
  type Result = { load: typeof load; revision: number; value?: T; error?: string };
  const [result, setResult] = useState<Result>();
  useEffect(() => {
    let current = true;
    void load().then(value => {
      if (current) setResult({ load, revision, value });
    }).catch(reason => {
      if (current) setResult({ load, revision, error: errorText(reason) });
    });
    return () => { current = false; };
  }, [load, revision]);
  return result?.load === load && result.revision === revision ? result : undefined;
}

function useActions({ api, locked, onPendingChange, onChanged }: Common) {
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const pending = useRef(false);
  const mounted = useRef(false);
  const notify = useRef(onPendingChange);
  notify.current = onPendingChange;
  const updated = useRef(onChanged);
  updated.current = onChanged;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (pending.current) notify.current?.(false);
    };
  }, []);
  async function perform(action: () => Promise<void>, success = "") {
    if (locked || pending.current) return false;
    pending.current = true;
    notify.current?.(true);
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
      if (!mounted.current) return false;
      if (success) setMessage(success);
      return true;
    } catch (reason) {
      if (mounted.current) {
        setError(errorText(reason));
        if (reason instanceof SharedDutyError && reason.code === "access") {
          setRevision(value => value + 1);
          updated.current?.();
        }
      }
      return false;
    } finally {
      pending.current = false;
      if (mounted.current) {
        setBusy(false);
        notify.current?.(false);
      }
    }
  }
  async function save(command: WorkflowFlowCommand, message: string, verify?: () => Promise<void>) {
    const saved = await perform(async () => {
      if (verify) await verify();
      await api.flowCommand(command);
    }, message);
    if (saved) {
      setRevision(value => value + 1);
      updated.current?.();
    }
    return saved;
  }
  function clear() { setError(""); setMessage(""); }
  function refresh() { setRevision(n=>n+1); updated.current?.(); }
  return { clear, refresh, revision, saving: busy, busy: !!locked || busy, error, message, perform, save };
}
type Actions = ReturnType<typeof useActions>;

function Feedback({ actions }: { actions: Actions }) {
  return <>{actions.error && <p className="workflow-error" role="alert">{actions.error}</p>}
    {actions.message && <StatusToast message={actions.message} />}</>;
}
export function ReadState({ error, retry }: { error?: string; retry: () => void }) {
  return error
    ? <div className="workflow-flow-error"><p role="alert">{error}</p><button type="button" onClick={retry}>다시 조회</button></div>
    : <p role="status" className="workflow-subtle">불러오는 중입니다.</p>;
}
function CalendarRelationMapEntry(props: ComponentProps<typeof import("./calendar-workflow-relation-map").default>) {
  const [retry, setRetry] = useState(0);
  const read = useRead(loadRelationMap, retry);
  const MapView = read?.value?.default;
  return MapView ? <MapView {...props} /> : <ReadState error={read?.error} retry={() => setRetry(value => value + 1)} />;
}

export function StageSelect({ label, stages, value, onChange }: {
  label: string; stages: readonly Stage[]; value: string; onChange: (key: string) => void;
}) {
  return <label>{label}<select required value={value} onChange={event => onChange(event.currentTarget.value)}>
    <option value="">단계 선택</option>{stages.filter(step => step.status !== "not_applicable" && step.status !== "skipped").map(step => <option value={step.key} key={step.key}>{step.title}</option>)}
  </select></label>;
}
export function FileChoices({ files, selected, onChange, label, origins }: {
  files: readonly Pick<StaffWorkflowFile, "id" | "name">[]; selected: readonly string[]; onChange: (ids: string[]) => void; label: string;
  origins?: ReadonlyMap<string, string>;
}) {
  if (!files.length) return <p className="workflow-subtle">선택할 자료가 없습니다.</p>;
  return <fieldset className="workflow-flow-files"><legend>{label}</legend>
    {files.length > 1 && files.length <= 30 && <button type="button" onClick={() =>
      onChange(selected.length === files.length ? [] : files.map(file => file.id))}>
      {selected.length === files.length ? "전체 선택 해제" : "전체 선택"}
    </button>}
    {files.map(file => <label key={file.id}><input type="checkbox" aria-label={file.name} aria-description={origins?.get(file.id)}
      checked={selected.includes(file.id)} disabled={!selected.includes(file.id) && selected.length >= 30} onChange={event => {
      onChange(event.currentTarget.checked ? [...selected, file.id] : selected.filter(id => id !== file.id));
    }} /><span>{file.name}{origins?.get(file.id) && <small className="workflow-file-origin">{origins.get(file.id)}</small>}</span></label>)}
  </fieldset>;
}
export function SourceFiles({ fileApi, caseId, selected, onChange, label = "이 DOT에 연결할 원본 자료" }: { fileApi: FileApi; caseId: string; selected: string[]; onChange: (ids: string[]) => void; label?: string }) {
  const [retry, setRetry] = useState(0);
  const load = useCallback(() => fileApi.list(caseId), [fileApi, caseId]);
  const result = useRead(load, retry);
  if (!result?.value) return <ReadState error={result?.error} retry={() => setRetry(v => v + 1)} />;
  return <FileChoices files={result.value.filter(file => file.kind === "material" && !file.originalFileId)} selected={selected} onChange={onChange} label={label} />;
}
function sameRecord(link: WorkflowFlowLink, dot: Dot) {
  return !link.wholeCase && link.dutyId === dot.task.id && link.childIndex === dot.childIndex && link.occurrenceOn === dot.occurrenceOn;
}
function DotMaterialSelection({ dot, cases, fileApi, selected, onChange }: {
  dot: Dot; cases: readonly WorkflowCaseSummary[]; fileApi: FileApi; selected: string[]; onChange: (ids: string[]) => void;
}) {
  const original = cases.find(row => row.dutyId === dot.task.id);
  return original ? <SourceFiles caseId={original.id} fileApi={fileApi} selected={selected} onChange={onChange} /> : null;
}

function DownloadList({ files, download, disabled, label }: {
  files: readonly StaffWorkflowFile[]; download: (file: StaffWorkflowFile) => void; disabled: boolean; label: string;
}) {
  if (!files.length) return null;
  return <details className="workflow-flow-docs"><summary>{label} {files.length}건</summary>
    <ul>{files.map(file => <li key={file.id}><span>{file.name}<small className="workflow-file-origin">{file.uploaderName} · <time dateTime={file.uploadedAt}>{time.format(new Date(file.uploadedAt))}</time></small></span><button type="button" disabled={disabled}
      aria-label={file.name + " 다운로드"} onClick={() => download(file)}>다운로드</button></li>)}</ul>
  </details>;
}

function LinkedDots({ api, tasks, links, fileApi, actions, editable, reverse = false, onOpenCase }: {
  api?: Api; tasks?: readonly SharedDuty[];
  links: readonly WorkflowFlowLink[]; fileApi: FileApi; actions: Actions; editable: boolean; reverse?: boolean; onOpenCase?: (id: string, stepKey:string, opener:HTMLButtonElement) => void;
}) {
  const [adjust, setAdjust] = useState<WorkflowFlowLink | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  useCalendarDrawerDraft({dirty: !!adjust && (selected.length !== adjust.files.length || adjust.files.some(file => !selected.includes(file.id))),
    label: "연결 자료 선택", discard: () => setAdjust(null)});
  return links.length ? <ul className="workflow-flow-rows" aria-label={reverse ? "연결된 최종업무" : "단계에 연결된 캘린더 업무"}>
    {links.map(link => <li key={link.id} tabIndex={-1} data-flow-link={link.id}>
      {!reverse && <small>{link.caseTitle} › {link.stepTitle}</small>}
      <div className="workflow-flow-line">{!reverse && api ? <CalendarLinkDetail titleOnly api={api} task={tasks?.find(row=>row.id===link.dutyId)} link={link} disabled={actions.busy}/> : <strong>{reverse ? link.caseTitle : link.title}</strong>}
        <span>{link.completedAt ? "수행 완료" : "진행 중"}</span></div>
      <p>{reverse && link.stepTitle+" · "}{linkDay(link)}{link.assigneeName && " · 담당 " + link.assigneeName}</p>
      <small title={link.dutyId}>{linkIdentity(link)}</small>
      {link.completedAt && <small>완료 기록 · {link.completedByName && link.completedByName + " · "}<time dateTime={link.completedAt}>{time.format(new Date(link.completedAt))}</time></small>}
      <DownloadList label="원본 자료" files={link.files} disabled={actions.busy} download={file => {
        void actions.perform(async () => saveWorkflowFile(await fileApi.download(file.caseId, file), file.name));
      }} />
      {reverse && onOpenCase && <button type="button" disabled={actions.busy} onClick={event => onOpenCase(link.caseId,link.stepKey,event.currentTarget)}>최종업무 열기</button>}
      {!reverse && <div className="workflow-flow-tools">
        {api && <CalendarLinkDetail api={api} task={tasks?.find(row=>row.id===link.dutyId)} link={link} disabled={actions.busy} />}
        {editable && <>
        {link.sourceCaseId && link.canShareFiles && <button type="button" disabled={actions.busy} onClick={() => {
          setSelected(link.files.map(file => file.id)); setAdjust(adjust?.id === link.id ? null : link);
        }}>자료 선택</button>}
        <RemoveCalendarLink key={link.id+"-"+link.revision} title={link.title} path={[link.caseTitle+" › "+link.stepTitle,linkDay(link),linkIdentity(link)].join(" · ")}
          disabled={actions.busy} error={actions.error} clear={actions.clear} confirm={()=>actions.save({op:"unlink",caseId:link.caseId,linkId:link.id,
            expectedLinkRevision:link.revision},"관계만 해제했습니다. 캘린더 원본은 유지됩니다.")}/></>}
      </div>}
      {adjust?.id === link.id && editable && link.canShareFiles && link.sourceCaseId && <fieldset className="workflow-flow-form" disabled={actions.busy}>
        <SourceFiles caseId={link.sourceCaseId} fileApi={fileApi} selected={selected} onChange={setSelected} />
        <button type="button" onClick={async () => {
          if (await actions.save({ op: "link", caseId: link.caseId, stepKey: link.stepKey, dutyId: link.dutyId,
            childIndex: adjust.childIndex, occurrenceOn: adjust.occurrenceOn, sourceRevision: adjust.sourceRevision, fileIds: selected,
            ...(adjust.revision !== undefined && { linkId: adjust.id, expectedLinkRevision: adjust.revision }) }, "연결 자료를 저장했습니다.")) setAdjust(null);
        }}>자료 선택 저장</button>
      </fieldset>}
    </li>)}
  </ul> : null;
}

function AddDot({ api, caseId, dutyId, steps, tasks, cases, links, fileApi, actions, actorId, canManage, close, initialStep = "" }: {
  api: PanelProps["api"]; initialStep?: string; actorId: string; canManage: boolean;
  caseId: string; dutyId: string; steps: readonly Stage[]; tasks: readonly SharedDuty[]; cases: readonly WorkflowCaseSummary[];
  links: readonly WorkflowFlowLink[]; fileApi: FileApi; actions: Actions; close: () => void;
}) {
  const [step, setStep] = useState(initialStep);
  const [date, setDate] = useState("");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(12);
  const [choice, choose] = useState<{key:string; revision:number; prior?:string; priorRevision?:number}>();
  const [files, setFiles] = useState<string[]>([]);
  const [retry, setRetry] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const review = useRef<HTMLHeadingElement>(null);
  const goal = cases.find(row=>row.id===caseId);
  const stage = steps.find(row=>row.key===step && row.status!=="skipped" && row.status!=="not_applicable");
  const path = [goal?.title ?? links[0]?.caseTitle,stage?.title].filter(Boolean).join(" › ");
  const rows = useMemo(()=>{
    const dates = new Map<string,string[]>();
    for (const link of links) if (link.occurrenceOn && !link.wholeCase) {
      const key = workflowSourceBase(link.dutyId,link.childIndex);
      dates.set(key,[...dates.get(key)??[],link.occurrenceOn]);
    }
    const rank = mapSearchRank(query);
    return workflowSourceRecords(tasks,dutyId,date,"dot",undefined,dates).map(dot=>{
      const prior = links.find(link=>link.caseId===caseId && sameRecord(link,dot));
      const source = dot.childIndex===null ? "캘린더 점 업무" : dot.task.title+" · 체크 항목 "+(dot.childIndex+1);
      const status = prior ? prior.stepKey===step ? "이 단계에 연결됨" : "기존 연결 · "+prior.stepTitle : "연결 가능";
      const details = [dot.occurrenceOn ?? "날짜 미정",dutyAssigneeLabel(dot.task),source,dot.done ? "완료" : "진행 중"];
      return {dot,key:workflowSourceKey(dot),prior,status,details,score:rank(dot.title,...details,status,dot.task.structure?.section)};
    }).filter(row=>Number.isFinite(row.score)).sort((a,b)=>a.score-b.score);
  },[tasks,dutyId,date,query,caseId,step,links]);
  const selected = choice && rows.find(row=>row.key===choice.key && row.dot.task.revision===choice.revision &&
    row.prior?.id===choice.prior && row.prior?.revision===choice.priorRevision);
  const prior = selected?.prior;
  const map = useRead(useCallback(async()=>prior ? api.map.overview() : null,[api,prior]),retry);
  const move = prior && map?.value?.links.find(row=>row.id===prior.id && row.caseId===caseId && row.stepKey===prior.stepKey &&
    row.revision===prior.revision && row.sourceRevision===choice?.revision && row.dutyId===prior.dutyId &&
    row.childIndex===prior.childIndex && row.occurrenceOn===prior.occurrenceOn && !row.wholeCase);
  const canMove = move?.canMove && map?.value?.cases.some(row=>row.id===caseId && row.canEdit && row.status==="open" &&
    row.stages.some(item=>item.key===step && item.status!=="skipped" && item.status!=="not_applicable"));
  const valid = !!stage && !!selected && (!prior || !!canMove && prior.stepKey!==step);
  useCalendarDrawerDraft({dirty:!!choice || !!date || step!==initialStep || files.length>0,label:"점 업무 단계 연결",discard:close});
  useEffect(()=>{ (choice ? review.current : input.current)?.focus(); },[choice]);
  function reset() { choose(undefined); setFiles([]); actions.clear(); setLimit(12); }
  async function save() {
    if (!valid || !selected || !choice || !stage || actions.busy) return;
    const dot = selected.dot;
    if (prior) {
      if (!move || !canMove) return;
      if (await actions.perform(async()=>{await api.map.move(move,caseId,step);},"단계 연결을 이동했습니다.")) {
        actions.refresh();
        close();
      }
    } else if (await actions.save({op:"link",caseId,stepKey:step,dutyId:dot.task.id,childIndex:dot.childIndex,
      occurrenceOn:dot.occurrenceOn,wholeCase:false,sourceRevision:choice.revision,...(files.length ? {fileIds:files} : {})},"캘린더 점 업무를 연결했습니다.")) close();
  }
  return <form className="workflow-flow-form calendar-link-form" aria-label="기존 점 업무 연결" onSubmit={event=>event.preventDefault()}>
    <fieldset disabled={actions.busy}>
      <div className="calendar-link-target">
        <small>{choice ? "저장 전 확인" : "연결할 위치"}{goal?.dueOn && " · 띠 마감 "+goal.dueOn}</small>
        <strong>{path}</strong>
      </div>
      {!initialStep && !choice && <StageSelect label="연결할 단계" stages={steps} value={step} onChange={key=>{reset();setStep(key);}} />}
      {choice ? <>
        <h4 ref={review} tabIndex={-1}>{selected?.dot.title ?? "선택한 업무가 변경되었습니다."}</h4>
        {selected && <>
          <p>{selected.details.join(" · ")}</p>
          <small>원본 번호 {workflowIdLabel(selected.dot.task.id)}</small>
          {prior ? <>
            <p>기존 위치 {prior.caseTitle} › {prior.stepTitle}</p>
            <p>이동할 위치 {path}</p>
            {!map ? <p role="status">이동 권한을 확인하고 있습니다.</p> :
              map.error ? <ReadState error={map.error} retry={()=>{actions.clear();setRetry(n=>n+1);}}/> :
              !move ? <p role="alert">업무나 연결이 변경되었습니다. 목록을 다시 열어 주세요.</p> :
              !canMove ? <p role="status">연결을 이동할 권한이 없거나 대상 단계가 닫혔습니다.</p> :
              <p>기존 단계에서는 연결이 사라집니다. 원본 업무와 연결한 증빙은 유지됩니다.</p>}
          </> : <>
            <p>기존 업무를 연결하며 새 업무를 만들지 않습니다.</p>
            {(selected.dot.task.assigneeId===actorId || canManage) &&
              <DotMaterialSelection dot={selected.dot} cases={cases} fileApi={fileApi} selected={files} onChange={setFiles} />}
          </>}
        </>}
        {actions.error && <div><p role="alert" className="workflow-error">{actions.error}</p>
          <button type="button" onClick={()=>{reset();actions.refresh();}}>최신 연결 다시 조회</button></div>}
        <div className="workflow-flow-tools">
          <button type="button" className="workflow-primary" disabled={!valid} onClick={()=>void save()}>{prior ? "이 단계로 연결 이동" : "단계에 연결"}</button>
          <button type="button" onClick={reset}>다시 선택</button>
          <button type="button" onClick={close}>취소</button>
        </div>
      </> : <>
        <div className="calendar-link-search">
          <label>점 업무 검색<input ref={input} type="search" value={query} placeholder="업무명, 날짜, 담당, 출처, 연결 상태"
            onChange={event=>{setQuery(event.currentTarget.value);setLimit(12);}} /></label>
          <button type="button" onClick={close}>취소</button>
        </div>
        <label>점 업무 날짜 · 반복 회차<input type="date" value={date}
          onChange={event=>{setDate(event.currentTarget.value);setLimit(12);}} /></label>
        <p role="status">{!stage ? "연결할 단계를 선택하세요." : !tasks.length ? "열람 가능한 캘린더 업무가 없습니다." :
          rows.length ? rows.length+"건 · 기존 업무를 선택하세요." : "조건에 맞는 점 업무가 없습니다. 반복 업무는 날짜를 선택해 보세요."}</p>
        {stage && <ul className="calendar-link-results">{rows.slice(0,limit).map(({key,dot,prior,status,details})=>
          <li key={key}><button type="button" data-source-id={dot.task.id}
            disabled={!dot.task.revision || prior?.stepKey===step}
            onClick={()=>{if(dot.task.revision) choose({key,revision:dot.task.revision,prior:prior?.id,priorRevision:prior?.revision});}}>
            <strong>{dot.title}</strong>
            <span>{details.join(" · ")}</span>
            <small>{workflowIdLabel(dot.task.id)} · {!dot.task.revision ? "최신 정보 확인 필요" : status}</small>
          </button></li>)}</ul>}
        {stage && rows.length>limit && <button type="button" onClick={()=>setLimit(n=>n+12)}>결과 더 보기</button>}
        <details><summary>연결과 복사는 어떻게 다른가요?</summary>
          <p>캘린더 연결은 선택한 날짜의 기존 업무를 단계에 표시합니다. 다른 업무의 단계 점을 원본으로 참조하면 원본 상태를 봅니다. 복사는 별개의 새 업무를 만듭니다.</p>
        </details>
      </>}
    </fieldset>
  </form>;
}

const handoffStatus = { sent: "접수 대기", accepted: "접수 완료", returned: "보완 요청" };

function HandoffHistory({ items, actorId, api, fileApi, actions, inbox = false, cases, canManage, onOpenCase, onRevise, onProcessed }: {
  items: readonly WorkflowHandoff[]; actorId: string; api: Api; fileApi: FileApi; actions: Actions; inbox?: boolean;
  cases?: readonly WorkflowCaseSummary[]; onOpenCase?: (caseId: string, stepKey: string) => void;
  canManage?: boolean; onProcessed?: (handoffId: string) => void;
  onRevise?: (item: WorkflowHandoff) => void;
}) {
  const [returnId, setReturnId] = useState("");
  const [forwardId, setForwardId] = useState("");
  const [note, setNote] = useState("");
  const returnNavigation = useRef<DrawerNavigation | null>(null);
  useCalendarDrawerDraft({dirty: !!returnId && !!note, label: "인계 보완 요청", discard: () => { setNote(""); setReturnId(""); }});
  async function respond(item: WorkflowHandoff, op: "accept" | "return") {
    if (item.recipientId !== actorId || item.state !== "sent" || (op === "return" && !note.trim())) return;
    if (await actions.save({op, handoffId:item.id, note:op === "accept" ? "" : note.trim()},
      op === "accept" ? "인계받은 단계를 접수했습니다." : "보완 요청을 보냈습니다.")) {
      setNote("");
      setReturnId("");
      onProcessed?.(item.id);
    }
  }
  return <ol className={"workflow-flow-rows" + (inbox ? " workflow-inbox-cards" : "")} aria-label={inbox ? "받은 인계 목록" : "단계 인계 이력"}>
    {items.map(item => {
      const source = inbox ? cases?.find(entry => entry.id === item.caseId) : undefined;
      const original = source && onOpenCase ? () => onOpenCase(item.caseId, item.stepKey) : undefined;
      const canForward = item.state === "accepted" && item.recipientId === actorId && source?.status === "open"
        && !source.completedAt && (source.assigneeId === actorId || canManage);
      const response = returnId === item.id && <form className="workflow-flow-form" onSubmit={event => {
        event.preventDefault();
        void respond(item, "return");
      }}><fieldset disabled={actions.busy}>
        {inbox && <p><strong>{item.caseTitle} · {item.stepTitle}</strong><br />보낼 사람 {item.senderName}</p>}
        <label>보완 사유<textarea rows={3} maxLength={2000} required value={note} onChange={event => setNote(event.currentTarget.value)} /></label>
        <div className="workflow-flow-tools"><button type="button" onClick={() => {
          if (inbox) returnNavigation.current?.(() => setReturnId(""));
          else setReturnId("");
        }}>취소</button>
          <button className="workflow-primary" disabled={!note.trim()}>보완 요청 보내기</button></div>
      </fieldset></form>;
      const details = <>
      {item.fileScope === "case" && <p>{item.replacesId ? "보완 제출한 증빙 파일철" : "증빙 파일철"} · 자료 {item.files.length}건</p>}
      {item.note && <p className="workflow-flow-note">{item.note}</p>}
      <DownloadList label="인계 자료" files={item.files} disabled={actions.busy} download={file => {
        void actions.perform(async () => saveWorkflowFile(await fileApi.downloadHandoff(item.id, file, inbox ? undefined : item.caseId), file.name));
      }} />
      {item.fileScope === "case" && item.files.length > 0 && <WorkflowEvidenceBundleDownload title={item.caseTitle}
        files={item.files} loadFile={file => fileApi.downloadHandoff(item.id, file, inbox ? undefined : item.caseId)}
        refreshFiles={async () => {
          const flow = await api.flow(inbox ? null : item.caseId);
          return flow.handoffs.find(handoff => handoff.id === item.id && handoff.fileScope === "case")?.files ?? [];
        }} />}
      {item.respondedAt && <p>{handoffStatus[item.state]} · <time dateTime={item.respondedAt}>{time.format(new Date(item.respondedAt))}</time></p>}
      {item.responseNote && <p className="workflow-flow-note">{item.responseNote}</p>}
      </>;
      return <li key={item.id} data-inbox-handoff={inbox ? item.id : undefined} data-state={item.state}>
      {inbox ? <>
        <button type="button" className="workflow-inbox-title" disabled={actions.busy}
          aria-label={item.caseTitle} aria-description="인계 내용 확인"
          onClick={event => {
            const panel = event.currentTarget.closest("li")?.querySelector<HTMLDetailsElement>("[data-inbox-source]");
            if (panel) { panel.open = true; panel.querySelector("summary")?.focus(); }
          }}><strong>{item.caseTitle}</strong><small>인계 확인</small></button>
        <p className="workflow-inbox-context">{item.stepTitle}</p>
        <div className="workflow-inbox-meta"><span className="workflow-inbox-state" data-pending={item.state === "sent"}>{handoffStatus[item.state]}</span>
          <span>인계자 {item.senderName}</span>
          <span>받은 날 <time dateTime={item.sentAt}>{time.format(new Date(item.sentAt))}</time></span></div>
        <details data-inbox-source=""><summary>인계 내용{item.files.length ? ` · 첨부 ${item.files.length}건` : ""}</summary>
          <p>보낸 사람 {item.senderName} · 받은 사람 {item.recipientName}</p>{details}
          {!source && <p>원래 업무를 볼 수 없어 인계받은 내용만 표시합니다.</p>}
          {item.state === "sent" && <p>접수해도 업무 담당자와 열람 권한은 그대로입니다.</p>}
        </details>
        {original && <button type="button" className="workflow-handoff-origin" disabled={actions.busy}
          onClick={original}>원래 단계 열기 <WorkflowActionIcon icon="expand" /></button>}
        {canForward ? <button type="button" className="workflow-primary" disabled={actions.busy} aria-haspopup="dialog"
          onClick={() => setForwardId(item.id)}>다음 담당자에게 인계</button> : item.state === "accepted" &&
          <small>{source?.status === "closed" || source?.completedAt ? "마감한 업무입니다." : "원래 업무의 대표 담당자나 관리자만 다음 인계를 보낼 수 있습니다."}</small>}
        {canForward && forwardId === item.id && <ForwardHandoff {...{item, actorId, api, fileApi, actions}}
          close={() => setForwardId("")} onSent={() => onProcessed?.(item.id)} />}
      </> : <>
        <div className="workflow-flow-line"><strong>{item.stepTitle}</strong><span data-state={item.state}>{handoffStatus[item.state]}</span></div>
        <p>{item.senderName} → {item.recipientName} · <time dateTime={item.sentAt}>{time.format(new Date(item.sentAt))}</time></p>{details}
      </>}
      {item.state === "returned" && item.senderId === actorId && onRevise && !items.some(next => next.replacesId === item.id) &&
        <button type="button" disabled={actions.busy} onClick={() => onRevise(item)}>보완하여 다시 인계</button>}
      {item.state === "sent" && item.recipientId === actorId && (returnId !== item.id
        ? <div className="workflow-flow-tools">
          <button type="button" className={inbox ? "workflow-primary" : undefined} disabled={actions.busy}
            onClick={() => void respond(item, "accept")}>접수</button>
          <button type="button" disabled={actions.busy} aria-haspopup={inbox ? "dialog" : undefined}
            onClick={() => { setNote(""); setReturnId(item.id); }}>보완 요청</button>
        </div> : inbox ? <CalendarDrawerShell title="인계 보완 요청" blocked={actions.busy} onClose={() => setReturnId("")}
          navigation={returnNavigation} draft={{label:"보완 사유", dirty:!!note.trim()}} centered>
          <div className="workflow-inbox-dialog">{response}{actions.error && <p role="alert">{actions.error}</p>}</div>
        </CalendarDrawerShell> : response)}
    </li>;
    })}
  </ol>;
}

function ForwardHandoff({ item, api, actorId, fileApi, actions, close, onSent }: {
  item: WorkflowHandoff; api: Api; actorId: string; fileApi: FileApi; actions: Actions; close: () => void; onSent: () => void;
}) {
  const [retry, setRetry] = useState(0);
  const navigation = useRef<DrawerNavigation | null>(null);
  const load = useCallback(async () => {
    const [details, flow] = await Promise.all([api.get(item.caseId), api.flow(item.caseId)]);
    const step = details.case.steps.find(row => row.key === item.stepKey);
    const received = flow.handoffs.find(row => row.id === item.id && row.caseId === item.caseId && row.stepKey === item.stepKey
      && row.state === "accepted" && row.recipientId === actorId && row.senderId === item.senderId);
    if (!received || !step || step.status === "not_applicable" || step.status === "skipped" || details.case.status !== "open"
        || details.workCompletedAt || !(details.canEdit && details.case.assigneeId === actorId || details.canManage)) {
      throw new Error("접수한 단계 또는 인계 권한이 변경되었습니다. 원래 업무를 확인해 주세요.");
    }
    return { title:details.case.title, step, flow, received };
  }, [api, actorId, item]);
  const result = useRead(load, retry);
  const current = result?.value;
  return <CalendarDrawerShell centered title="다음 담당자에게 인계" navigation={navigation} onClose={close} blocked={actions.busy}>
    <div className="workflow-inbox-dialog">
      {current ? <>
        <div className="workflow-handoff-route">
          <strong>{current.title}</strong>
          <span>{current.step.title}</span>
          <small>{item.senderName}님에게 받은 단계입니다. 메모와 첨부는 자동으로 전달되지 않습니다.</small>
        </div>
        <SendHandoff caseId={item.caseId} steps={[current.step]} flow={current.flow} initialStep={current.step.key}
          {...{actorId, fileApi, actions}} bundle={false} close={() => { close(); onSent(); }}
          received={current.received} cancel={() => navigation.current?.(close)}
          verify={async (recipient, fileIds) => {
            const latest = await load();
            if (latest.title !== current.title || latest.step.title !== current.step.title)
              throw new Error("업무나 단계 이름이 바뀌었습니다. 다시 열어 확인해 주세요.");
            if (!latest.flow.recipients.some(person => person.id === recipient)
              || fileIds.some(id => !latest.received.files.some(file => file.id === id && shareableHandoffFile(file))))
              throw new Error("받는 담당자나 전달할 자료가 변경되었습니다. 다시 열어 확인해 주세요.");
          }} />
      </> : <ReadState error={result?.error} retry={() => setRetry(value => value + 1)} />}
      {actions.error && <p role="alert">{actions.error}</p>}
    </div>
  </CalendarDrawerShell>;
}

function shareableHandoffFile(file: StaffWorkflowFile) {
  return file.canManageAccess && (file.visibilityMode === "selected" || file.visibilityMode === "project");
}

function SendHandoff({ caseId, steps, flow, actorId, fileApi, actions, close, bundle, prior, initialStep, received, cancel, verify }: {
  caseId: string; steps: readonly Stage[]; flow: WorkflowFlow; actorId: string; fileApi: FileApi; actions: Actions; close: () => void;
  bundle: boolean; prior?: WorkflowHandoff; initialStep?: string;
  received?: WorkflowHandoff; cancel?: () => void; verify?: (recipient: string, fileIds: string[]) => Promise<void>;
}) {
  const [originalStep] = useState(prior?.stepKey ?? initialStep ?? "");
  const [step, setStep] = useState(originalStep);
  const [recipient, setRecipient] = useState(prior?.recipientId ?? "");
  const [note, setNote] = useState("");
  const [selected, setSelected] = useState(() => prior?.files.map(file => file.id) ?? []);
  const [retry, setRetry] = useState(0);
  const needsFiles = !received || received.files.length > 0;
  const load = useCallback(() => needsFiles ? fileApi.list(caseId) : Promise.resolve([]), [fileApi, caseId, needsFiles]);
  const stored = useRead(load, retry);
  const files = new Map<string, Pick<StaffWorkflowFile, "id" | "name">>();
  const titles = new Map(steps.map(stage => [stage.key, stage.title]));
  const origins = new Map<string, string>();
  // Only offer received originals which can be forwarded. The write RPC also
  // checks the selected recipient's live evidence permissions.
  const canOffer = (file: StaffWorkflowFile) => !received || received.files.some(row =>
    row.id === (file.originalFileId ?? file.id) && row.caseId === (file.originalCaseId ?? file.caseId)
      && shareableHandoffFile(row));
  for (const file of stored?.value ?? []) {
    if (file.kind !== "material" || !bundle && file.stepKey !== step || !canOffer(file)) continue;
    if (file.originalFileId && !file.canShareOriginal) continue;
    const id = file.originalFileId ?? file.id;
    files.set(id, { id, name: file.name });
    const stageTitle = file.stepKey ? titles.get(file.stepKey) ?? "단계 자료" : "회차 자료";
    origins.set(id, file.originalCaseTitle ? stageTitle + " · 원본 업무 " + file.originalCaseTitle : stageTitle);
  }
  for (const link of flow.links) {
    if ((bundle || link.stepKey === step) && link.canShareFiles) for (const file of link.files) {
      if (file.kind === "material" && !files.has(file.id) && canOffer(file)) {
        files.set(file.id, file);
        origins.set(file.id, link.stepTitle + " · " + link.title);
      }
    }
  }
  const previous = prior?.files ?? [];
  useCalendarDrawerDraft({dirty: step !== originalStep || recipient !== (prior?.recipientId ?? "") || !!note
    || selected.length !== previous.length || previous.some(file => !selected.includes(file.id)), label: bundle ? "파일철 인계" : "단계 인계", discard: close});
  const selectedIds = selected.filter(id => files.has(id));
  const recipients = flow.recipients.filter(person => person.id !== actorId);
  const already = flow.handoffs.some(row => row.state === "sent" && row.stepKey === step && row.recipientId === recipient);
  return <form className="workflow-flow-form" onSubmit={async event => {
    event.preventDefault();
    if (!step || !recipients.some(person => person.id === recipient) || already || (bundle && !selectedIds.length)) return;
    if (await actions.save({ op: "send", caseId, stepKey: step, recipientId: recipient, note: note.trim(),
      fileIds: selectedIds, ...(bundle ? { fileScope: "case" } : {}), ...(prior ? { replacesId: prior.id } : {}) },
    bundle ? "선택한 증빙 파일철을 인계했습니다." : "다음 담당자에게 단계를 인계했습니다.",
    verify ? () => verify(recipient, selectedIds) : undefined)) close();
  }}><fieldset disabled={actions.busy}>
    {prior ? <p><strong>{prior.stepTitle} · {prior.recipientName}</strong><br/>보완 요청 · {prior.responseNote}</p>
      : !received && <StageSelect label="인계할 단계" stages={steps} value={step} onChange={value => { setStep(value); if (!bundle) setSelected([]); }} />}
    {!prior && <label>받는 담당자<select required value={recipient} onChange={event => setRecipient(event.currentTarget.value)}>
      <option value="">담당자 선택</option>{recipients.map(person => <option value={person.id} key={person.id}>
        {person.name}{person.team ? " · " + person.team : ""}</option>)}</select></label>}
    {prior && !recipients.some(person => person.id === prior.recipientId) && <p>이전 수신 담당자가 현재 인계 대상에 없습니다.</p>}
    {!recipients.length && <p className="workflow-subtle">현재 기관에 인계할 수 있는 다른 담당자가 없습니다.</p>}
    <label>인계 메모<textarea rows={2} maxLength={2000} placeholder="다음 담당자가 이어서 할 일"
      value={note} onChange={event => setNote(event.currentTarget.value)} /></label>
    {needsFiles && (bundle || step) && (stored?.value ? <FileChoices files={[...files.values()]} selected={selectedIds} onChange={setSelected}
      origins={bundle ? origins : undefined} label={bundle ? "전체 단계에서 파일철에 담을 자료 · " + selectedIds.length + "/30건" : "받는 담당자와 공유할 자료"} />
      : <ReadState error={stored?.error} retry={() => setRetry(v => v + 1)} />)}
    {prior && stored?.value && selectedIds.length !== selected.length && <p role="status">현재 공유 가능한 자료만 보완본에 포함됩니다.</p>}
    {already && <p role="status">같은 담당자가 이 단계의 인계를 아직 접수하지 않았습니다.</p>}
    <div className="workflow-flow-tools"><button type="button" onClick={cancel ?? close}>취소</button>
      <button className="workflow-primary" disabled={!step || !recipients.some(person => person.id === recipient) || already || (bundle && !selectedIds.length)}>
        {prior ? "보완본 인계" : bundle ? "파일철 인계 보내기" : "인계 보내기"}</button></div>
  </fieldset></form>;
}

type PanelProps = Common & {
  api: ReturnType<typeof createStaffWorkflowApi>;
  fileApi: ReturnType<typeof createStaffWorkflowFilesApi>;
  inArchive: boolean;
  calendarMap?: { externalTrigger?: boolean; scope: SharedDutyScope; open: boolean; focusStep?: string; focusLink?: string; pickDot?: boolean; onOpen: () => void; onClose: () => void };
  caseId: string; steps: readonly Stage[]; tasks: readonly SharedDuty[]; cases: readonly WorkflowCaseSummary[];
  actorId: string; canManage: boolean; editable: boolean;
  onLinks?: (links: WorkflowFlowLink[] | null) => void;
  onLinksError?: (error: string) => void;
  renderNext?: (links: WorkflowFlowLink[], requestLeave?: DrawerNavigation) => ReactNode;
};
export function StaffWorkflowFlowPanel(props: PanelProps) {
  const { api, fileApi, caseId, steps, tasks, cases, actorId, canManage, editable } = props;
  const actions = useActions(props);
  const [mapStep, setMapStep] = useState("");
  const [mapPair, setMapPair] = useState(false);
  const [mapBusy, setMapBusy] = useState(false);
  const pendingChange = props.onPendingChange;
  const markMapBusy = useCallback((value: boolean) => {
    setMapBusy(value);
    pendingChange?.(value);
  }, [pendingChange]);
  const [form, setForm] = useState<"link" | "send" | "bundle" | null>(null);
  const [prior, setPrior] = useState<WorkflowHandoff>();
  const [retry, setRetry] = useState(0);
  const load = useCallback(() => api.flow(caseId), [api, caseId]);
  const flow = useRead(load, actions.revision + (props.reloadToken ?? 0) + retry);
  const close = () => { setForm(null); setPrior(undefined); actions.clear(); };
  function savedOrCancel() { setForm(null); setPrior(undefined); if (actions.error) actions.clear(); }
  const data = flow?.value;
  useLayoutEffect(() => {
    props.onLinks?.(data?.links ?? null);
    props.onLinksError?.(flow?.error ?? "");
    return () => {
      props.onLinks?.(null);
      props.onLinksError?.("");
    };
  }, [props.onLinks, props.onLinksError, data, flow?.error]);
  const dutyId = cases.find(row => row.id === caseId)?.dutyId ?? caseId;
  const map = props.calendarMap;
  const [showTree, setShowTree] = useState(false);
  const quick = !!map?.pickDot && !!map.focusStep && !showTree;
  const reviewing = !!map && !showTree && !quick;
  const focusStage = steps.find(row=>row.key===map?.focusStep);
  const direct = data?.links.filter(link=>!focusStage || link.stepKey===focusStage.key) ?? [];
  const currentCase = cases.find(row=>row.id===caseId);
  const anchor = useRef<HTMLButtonElement>(null);
  const navigation = useRef<DrawerNavigation | null>(null);
  function closeMap() {
    close();
    setShowTree(false);
    setMapStep("");
    setMapPair(false);
    map?.onClose();
  }
  const linkedGroup = useRef<HTMLElement | null>(null);
  const focusedLink = useRef("");
  useEffect(() => {
    if (!map?.open || quick || !reviewing || form) { focusedLink.current = ""; return; }
    if (!map.focusStep || !data || !linkedGroup.current) return;
    if (!map.focusLink) { linkedGroup.current.focus(); return; }
    if (focusedLink.current === map.focusLink) return;
    const item = linkedGroup.current.querySelector<HTMLElement>('[data-flow-link="' + CSS.escape(map.focusLink) + '"]')
      ?? linkedGroup.current;
    focusedLink.current = map.focusLink;
    item.focus({ preventScroll: true });
    item.scrollIntoView({ block: "nearest" });
  }, [map?.open, map?.focusStep, map?.focusLink, data, quick, reviewing, form]);
  const title = props.inArchive ? "단계 연결과 인계" : "단계 연결";
  const content = <section className="workflow-flow" aria-label={title}>
    {!map && <header><h3>{title}</h3></header>}
    {data ? <>
      {reviewing && !form && <div className="calendar-link-heading">
        <strong>{currentCase?.title ?? direct[0]?.caseTitle} {focusStage && "› "+focusStage.title}</strong>
        <span>직접 연결 {direct.length}건{currentCase?.dueOn && " · 띠 마감 "+currentCase.dueOn}</span>
        <div className="workflow-flow-tools">
          {editable && focusStage && focusStage.status!=="skipped" && focusStage.status!=="not_applicable" && <button className="workflow-primary" type="button" disabled={actions.busy}
            onClick={()=>{actions.clear();setForm("link");}}>다른 점 업무 연결</button>}
          <button type="button" disabled={actions.busy} onClick={()=>{actions.clear();setShowTree(true);}}>{editable ? "업무지도에서 편집" : "업무지도 보기"}</button>
        </div>
        {!editable && <span>읽기 전용 · 연결을 변경할 권한이 없습니다.</span>}
        {!direct.length && <p role="status">직접 연결한 캘린더 업무가 없습니다.</p>}
      </div>}
      {!quick && !form && steps.filter(stage=>!reviewing || !focusStage || stage.key===focusStage.key).map(stage => {
        const links = data.links.filter(link => link.stepKey === stage.key);
        return links.length ? <section key={stage.key} className="workflow-flow-stage" tabIndex={-1}
          ref={map?.focusStep === stage.key ? linkedGroup : undefined} data-flow-linked-stage={stage.key} aria-label={stage.title + " 연결 기록"}>
          {!reviewing && <h4>{stage.title}</h4>}<LinkedDots api={api} tasks={tasks} links={links} fileApi={fileApi} actions={actions} editable={editable} />
        </section> : null;
      })}
      {!quick && !(reviewing && focusStage) && props.renderNext?.(data.links, map ? next => navigation.current?.(() => { closeMap(); next(); }) : undefined)}
      {props.inArchive && data.handoffs.length > 0 && <HandoffHistory items={data.handoffs} api={api} actorId={actorId} fileApi={fileApi} actions={actions}
        onRevise={editable && !form ? item => { setPrior(item); setForm(item.fileScope === "case" ? "bundle" : "send"); } : undefined} />}
      {editable && !form && !mapPair && !(reviewing && focusStage) && <div className="workflow-flow-tools">
        <button type="button" disabled={actions.busy || !steps.length || quick && !mapStep} onClick={() => {actions.clear();setForm("link");}}>캘린더 점 업무 연결</button>
        {quick && <button type="button" disabled={actions.busy} onClick={() => setShowTree(true)}>전체 업무지도 보기</button>}
        {props.inArchive && <>
          <button type="button" disabled={actions.busy || !steps.length} onClick={() => setForm("send")}>단계 인계</button>
          <button type="button" disabled={actions.busy || !steps.length} onClick={() => setForm("bundle")}>증빙 파일철 인계</button>
        </>}
      </div>}
      {editable && form === "link" && <AddDot {...{ api, caseId, dutyId, steps, tasks, cases, fileApi, actions, actorId, canManage }} close={savedOrCancel} initialStep={reviewing ? focusStage?.key : mapStep} links={data.links} />}
      {props.inArchive && editable && (form === "send" || form === "bundle") && <SendHandoff key={prior?.id ?? form}
        {...{ caseId, steps, actorId, fileApi, actions, close, prior }} flow={data} bundle={form === "bundle"} initialStep={mapStep} />}
      {!reviewing && !editable && !data.links.length && (!props.inArchive || !data.handoffs.length) && <p className="workflow-subtle">
        {props.inArchive ? "이 회차의 연결·인계 기록이 없습니다." : "이 회차의 연결 기록이 없습니다."}
      </p>}
    </> : <ReadState error={flow?.error} retry={() => setRetry(value => value + 1)} />}
    {form!=="link" && <Feedback actions={actions} />}
  </section>;
  if (!map) return content;
  return <>
    {!map.externalTrigger && <button ref={anchor} type="button" className="workflow-relation-launch" aria-haspopup="dialog" aria-expanded={map.open}
      onClick={map.onOpen}>{title}<WorkflowActionIcon icon="map" /></button>}
    {map.open && <CalendarDrawerShell navigation={navigation} besideTask taskDetail title={title} blocked={actions.saving || mapBusy} onClose={() => {
      closeMap();
      requestAnimationFrame(() => {
        if (document.activeElement === document.body || document.activeElement?.tagName === "DIALOG")
          anchor.current?.focus({ preventScroll: true });
      });
    }}>
      {showTree && !form && !mapPair && <button type="button" disabled={actions.busy || mapBusy} onClick={()=>setShowTree(false)}>연결 목록으로 돌아가기</button>}
      {!reviewing && <div hidden={!!form}><CalendarRelationMapEntry api={api} fileApi={fileApi} caseId={caseId} scope={map.scope} tasks={tasks} cases={cases} focusStep={map.focusStep} pickDot={quick}
          canManage={canManage} editable={editable} locked={actions.busy || !!form}
          revision={actions.revision + (props.reloadToken ?? 0)} onPending={markMapBusy}
          onChanged={() => { setRetry(n => n + 1); props.onChanged?.(); }} onStep={setMapStep} onPair={setMapPair} /></div>}
      {content}
    </CalendarDrawerShell>}
  </>;
}

export function StaffWorkflowStepReferences({ caseId, stepKey, links, onOpen }: {
  caseId: string; stepKey: string; links: readonly WorkflowFlowLink[]; onOpen?: () => void;
}) {
  const items = links.filter(link => link.caseId === caseId && link.stepKey === stepKey);
  if (!items.length) return null;
  return <div className="workflow-flow-reference">
    <button type="button" onClick={event => {
      if (onOpen) { onOpen(); return; }
      const group = event.currentTarget.closest(".workflow-case")?.querySelector<HTMLElement>(
        '[data-flow-linked-stage="' + CSS.escape(stepKey) + '"]',
      );
      group?.focus();
    }}>캘린더 업무 연결 {items.length}건 보기</button>
    <span>{items.slice(0, 3).map(item => item.title).join(" · ")}{items.length > 3 ? " 외 " + (items.length - 3) + "건" : ""}</span>
  </div>;
}

function ConnectToCase({ api, fileApi, cases, dot, canShare, links, actions, close }: {
  canShare: boolean;
  api: Api; fileApi: FileApi; cases: readonly WorkflowCaseSummary[]; dot: Dot; links: readonly WorkflowFlowLink[];
  actions: Actions; close: () => void;
}) {
  const [target, setTarget] = useState("");
  const [step, setStep] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const [retry, setRetry] = useState(0);
  useCalendarDrawerDraft({dirty: !!target || !!step || files.length > 0, label: "점 업무 연결", discard: close});
  const eligible = cases.filter(row => row.status === "open" && row.dutyId !== dot.task.id);
  const load = useCallback(async () => target ? api.get(target) : null, [api, target]);
  const detail = useRead(load, retry);
  const canLink = !!detail?.value && (detail.value.canEdit || detail.value.canManage) && detail.value.case.status === "open";
  const existing = links.find(link => link.caseId === target && sameRecord(link,dot));
  const already = !!existing;
  return <form className="workflow-flow-form" onSubmit={async event => {
    event.preventDefault();
    if (!target || !step || !canLink || already) return;
    if (await actions.save({ op: "link", caseId: target, stepKey: step, dutyId: dot.task.id,
      childIndex: dot.childIndex, occurrenceOn: dot.occurrenceOn, wholeCase: false, sourceRevision: dot.task.revision, ...(files.length ? {fileIds:files} : {}) }, "DOT를 최종업무 단계에 연결했습니다.")) close();
  }}><fieldset disabled={actions.busy}>
    <label>최종업무<select required value={target} onChange={event => { setTarget(event.currentTarget.value); setStep(""); }}>
      <option value="">진행 중인 업무 선택</option>{[
        { value: true, label: "지출 있음" }, { value: false, label: "지출 없음" }, { value: null, label: "지출 미지정" },
      ].map(group => {
        const rows = eligible.filter(row => (row.expenditure ?? null) === group.value);
        return rows.length > 0 && <optgroup key={group.label} label={group.label}>{rows.map(row => <option value={row.id} key={row.id}>
          {row.title} · {row.dueOn ?? row.year + "년"} · {dutyAssigneeLabel(row)}</option>)}</optgroup>;
      })}
    </select></label>
    {!eligible.length && <p className="workflow-subtle">캘린더 날짜에서 ‘띠 일정 등록’으로 업무를 만든 뒤, 해당 띠를 열고 ‘진행 단계 연결’을 선택하세요.</p>}
    {target && (detail?.value
      ? canLink ? <StageSelect stages={detail.value.case.steps} value={step} label="연결할 단계" onChange={setStep} />
        : <p className="workflow-subtle">이 최종업무에 새 DOT를 연결할 수 없습니다.</p>
      : <ReadState error={detail?.error} retry={() => setRetry(v => v + 1)} />)}
    {already ? <p role="status">이미 {existing?.stepTitle} 단계에 연결되어 있습니다. 연결 이동은 띠 업무의 단계에서 진행하세요.</p>
      : step && canShare && <DotMaterialSelection {...{ dot, cases, fileApi }} selected={files} onChange={setFiles} />}
    <div className="workflow-flow-tools"><button type="button" onClick={close}>취소</button>
      <button className="workflow-primary" disabled={!target || !canLink || !step || already}>단계에 연결</button></div>
  </fieldset></form>;
}

export function StaffWorkflowDotLink(props: Common & {
  canShare: boolean;
  task: SharedDuty; childIndex?: number; occurrenceOn?: string | null; cases: readonly WorkflowCaseSummary[]; onOpenCase?: (id: string, stepKey:string, opener:HTMLButtonElement) => void;
}) {
  const { api, fileApi, task, childIndex, cases } = props;
  const actions = useActions(props);
  const [open, setOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  const load = useCallback(() => api.flow(null, task.id), [api, task.id]);
  const flow = useRead(load, actions.revision + (props.reloadToken ?? 0) + retry);
  const schedule = dutyDatePlan(task, childIndex);
  const day = props.occurrenceOn ?? schedule.dueOn ?? schedule.startOn;
  const dot: Dot = { task, childIndex: childIndex ?? null, occurrenceOn: day,
    title: (childIndex === undefined ? undefined : task.structure?.checklist[childIndex]?.title) ?? task.title,
    done: !!task.completedAt || !!task.completedSubtasks?.some(row => row.index === childIndex) };
  const linked = flow?.value?.links.filter(link => sameRecord(link, dot) || link.wholeCase && childIndex === undefined) ?? [];
  return <section className="workflow-flow" aria-label="DOT의 최종업무">
    <header><h3>연결된 최종업무</h3></header>
    {flow?.value ? <>
      <LinkedDots links={linked} fileApi={fileApi} actions={actions} editable={false} reverse onOpenCase={props.onOpenCase} />
      {!open && <div className="workflow-flow-tools"><button type="button" disabled={actions.busy}
        onClick={() => setOpen(true)}>최종업무에 연결</button></div>}
      {open && <ConnectToCase {...{ api, fileApi, cases, dot, canShare: props.canShare, links: linked, actions }} close={() => {actions.clear(); setOpen(false);}} />}
    </> : <ReadState error={flow?.error} retry={() => setRetry(v => v + 1)} />}
    <Feedback actions={actions} />
  </section>;
}

export function StaffWorkflowInbox(props: Common & {
  actorId: string; cases?: readonly WorkflowCaseSummary[]; canManage?: boolean;
  onOpenCase?: (caseId: string, stepKey: string) => void;
}) {
  const { api, fileApi, actorId } = props;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [state, setState] = useState("");
  const [processed, setProcessed] = useState("");
  const [retry, setRetry] = useState(0);
  const listId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const region = useRef<HTMLElement>(null);
  const actions = useActions({ ...props, onChanged: () => { setOpen(true); props.onChanged?.(); } });
  const refresh = () => setRetry(value => value + 1);
  function reset() {
    setState("");
    setQuery("");
  }
  const load = useCallback(() => api.flow(null), [api]);
  const flow = useRead(load, actions.revision + (props.reloadToken ?? 0) + retry);
  const items = flow?.value?.handoffs.filter(row => row.recipientId === actorId)
    .sort((a, b) => Number(b.state === "sent") - Number(a.state === "sent") || Date.parse(b.sentAt) - Date.parse(a.sentAt));
  const waiting = items?.filter(row => row.state === "sent").length;
  const match = createDutySearch(query);
  const visible = items?.filter(row => (!state || row.state === state)
    && (!match || match(row.caseTitle, row.stepTitle, row.senderName, row.note, row.responseNote, ...row.files.map(file => file.name))));
  useEffect(() => {
    if (!processed || !flow) return;
    const button = region.current?.querySelector<HTMLButtonElement>(
      '[data-inbox-handoff="' + CSS.escape(processed) + '"] .workflow-inbox-title');
    (button ?? toggle.current)?.focus({preventScroll:true});
    button?.scrollIntoView({block:"nearest"});
    setProcessed("");
  }, [processed, flow]);
  let content: ReactNode;
  if (!items) content = <ReadState error={flow?.error} retry={refresh} />;
  else if (items.length) content = <>
    <div className="workflow-handoff-filter">
      <input type="search" value={query} maxLength={160} aria-label="받은 인계 검색" placeholder="업무·단계·인계자"
        disabled={actions.busy} onChange={event => setQuery(event.currentTarget.value)} />
      <select aria-label="인계 처리 상태" disabled={actions.busy} value={state} onChange={event => setState(event.currentTarget.value)}>
        <option value="">전체 {items.length}건</option>
        {Object.entries(handoffStatus).map(([key, label]) =>
          <option key={key} value={key}>{label} {items.filter(row => row.state === key).length}건</option>)}
      </select>
      <WorkflowActionButton icon="refresh" label="받은 인계 새로고침" onClick={refresh} disabled={actions.busy} />
    </div>
    {visible?.length ? <HandoffHistory {...{actorId, api, fileApi, actions}} inbox items={visible} canManage={props.canManage}
      cases={props.cases} onOpenCase={props.onOpenCase} onProcessed={setProcessed} />
      : <><p role="status" className="workflow-subtle">조건에 맞는 인계가 없습니다.</p>
        <button type="button" onClick={reset}>받은 인계 전체 보기</button></>}
  </>;
  else content = <>
    <p className="workflow-subtle">받은 인계가 없습니다.</p>
    <p>담당자가 보관함의 업무 상세에서 ‘단계 인계’를 보내면 여기서 접수할 수 있습니다.</p>
    <button type="button" disabled={actions.busy} onClick={refresh}>다시 조회</button>
  </>;
  return <section ref={region} className="workflow-flow workflow-flow-inbox" aria-label="받은 업무 인계">
    <button ref={toggle} type="button" className="workflow-flow-inbox-toggle" aria-expanded={open} aria-controls={listId}
      disabled={actions.busy} onClick={() => setOpen(value => !value)}>
      <strong>받은 업무 인계</strong>
      {flow?.error ? <span>조회 실패</span> : !!waiting ? <span>접수 대기 {waiting}건</span> : !!items?.length && <small>{items.length}건</small>}
    </button>
    <Feedback actions={actions} />
    <div id={listId} className="workflow-inbox-content" hidden={!open}>{open && content}</div>
  </section>;
}

export { useActions as useWorkflowFlowActions, Feedback as WorkflowFlowFeedback };
