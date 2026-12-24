import { useEffect, useRef, useState } from "react";
import { purchaseCalendarHref } from "./inventory-navigation";
import type { SharedDutyScope } from "./shared-staff-duty-api";
import type { StaffPurchaseApi, StaffPurchaseExecutionSnapshot } from "./staff-purchase-execution-api";
import { purchaseFinanceTask, StaffPurchaseExecutionPanel } from "./staff-purchase-execution-panel";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import { staffWorkflowFileAccept, type createStaffWorkflowFilesApi } from "./staff-workflow-files-api";
import type { WorkflowCaseSummary, WorkflowDetails, WorkflowStep } from "./staff-workflow-model";
import { purchasePhaseForStep } from "./staff-workflow-purchase-stages";
import "./inventory-purchase-workflow.css";
import { WorkflowFilePicker } from "./staff-workflow-file-picker";

export type InventoryWorkflowServices = {
  execution: StaffPurchaseApi;
  cases: ReturnType<typeof createStaffWorkflowApi>;
  files: ReturnType<typeof createStaffWorkflowFilesApi>;
};
export type InventoryWorkflowFactory = (scope: SharedDutyScope, active: () => boolean) => InventoryWorkflowServices | null;

type EvidenceTarget = { step: string; dot: string | null; label: string; hint: string; photo: boolean };
export function purchaseEvidenceTargets(steps: readonly WorkflowStep[], hasReceipt: boolean, allSteps = false): EvidenceTarget[] {
  return steps.flatMap<EvidenceTarget>(step => {
    const phase = purchasePhaseForStep(step);
    if (step.status === "skipped" || step.status === "not_applicable") return [];
    const physical = phase === "inspection" || phase === "storage";
    if (physical && !hasReceipt || !physical && phase !== "paperwork" && !allSteps) return [];
    if (!step.subtasks?.length) return [{ step: step.key, dot: null, label: step.title, hint: step.hint ?? "", photo: false }];
    return step.subtasks.map(dot => ({ step: step.key, dot: dot.key, label: step.title + " · " + dot.title,
      hint: dot.evidenceHint ?? "", photo: dot.key === "purchase-inspection-photo" }));
  });
}
const targetKey = (item: EvidenceTarget) => item.step + "/" + (item.dot ?? "");
function errorText(problem: unknown, fallback: string) { return problem instanceof Error ? problem.message : fallback; }

function PurchaseEvidence({ caseId, services, hasReceipt, active, disabled, onSaved }: {
  caseId: string; services: InventoryWorkflowServices; hasReceipt: boolean; active: () => boolean; disabled: boolean; onSaved: () => void;
}) {
  const [expanded, setExpanded] = useState(false), [retry, setRetry] = useState(0);
  const [details, setDetails] = useState<WorkflowDetails | null>(null);
  const [allSteps, setAllSteps] = useState(false);
  const [choice, setChoice] = useState(""), [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [saved, setSaved] = useState("");
  const [inputKey, setInputKey] = useState(0);
  const request = useRef(""), submitting = useRef(false), mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!expanded) return;
    let valid = true; setError(""); setDetails(null);
    void services.cases.get(caseId).then(value => {
      if (valid && active()) setDetails(value);
    }).catch(reason => { if (valid && active()) setError(errorText(reason, "업무 자료 권한을 확인하세요.")); });
    return () => { valid = false; };
  }, [expanded, services, caseId, retry, active]);
  const recommended = details ? purchaseEvidenceTargets(details.case.steps, hasReceipt) : [];
  const targets = details && (allSteps || !recommended.length) ? purchaseEvidenceTargets(details.case.steps, hasReceipt, true) : recommended;
  const chosen = targets.find(item => targetKey(item) === choice);
  async function upload() {
    if (!file || !chosen || disabled || submitting.current || !active() || !details?.canEdit || details.case.status !== "open") return;
    if (chosen.photo && !/\.(jpe?g|png|webp)$/i.test(file.name)) { setError("검수 사진 파일을 선택하세요."); return; }
    request.current ||= crypto.randomUUID();
    submitting.current = true; setBusy(true); setError(""); setSaved("");
    try {
      await services.files.upload(caseId, "material", file, request.current, chosen.step, chosen.dot);
      if (!mounted.current || !active()) return;
      setFile(null); setInputKey(value => value + 1); request.current = "";
      setSaved(chosen.label + "에 자료를 저장했습니다."); onSaved();
    } catch (problem) {
      if (mounted.current && active()) setError(errorText(problem, "자료를 저장하지 못했습니다. 같은 파일로 다시 확인하세요."));
    } finally { submitting.current = false; if (mounted.current && active()) setBusy(false); }
  }
  return <details className="si-purchase-evidence" open={expanded} onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary>배송 전 증빙·검수 자료 등록</summary>
    {expanded && <>
      {error && <p role="alert">{error} {!details && <button type="button" onClick={() => setRetry(value => value + 1)}>권한 다시 확인</button>}</p>}
      {details ? (details.case.status === "open" && details.canEdit ? targets.length > 0 ? <fieldset disabled={disabled || busy}>
        {recommended.length > 0 && <label><input type="checkbox" checked={allSteps} onChange={e => {
          setAllSteps(e.currentTarget.checked); setChoice(""); setFile(null); setError(""); setSaved(""); request.current = "";
        }} />전체 단계에서 선택</label>}
        <label className="si-field"><span>자료를 제출할 단계·DOT</span><select value={choice} onChange={e => {
          setChoice(e.currentTarget.value); setFile(null); setInputKey(value => value + 1);
          request.current = ""; setError(""); setSaved("");
        }}><option value="">선택</option>{targets.map(item => <option key={targetKey(item)} value={targetKey(item)}>{item.label}</option>)}</select></label>
        {chosen && <><span>{chosen.hint || "제출 파일"}</span>
          <WorkflowFilePicker key={inputKey} label={chosen.hint || "제출 파일"} selected={file?.name ?? null} disabled={disabled || busy}
            accept={chosen.photo ? ".jpg,.jpeg,.png,.webp" : staffWorkflowFileAccept}
            onChange={next => { setFile(next); request.current = ""; setError(""); setSaved(""); }} />
          <button type="button" disabled={!file} onClick={() => void upload()}>선택한 곳에 자료 저장</button></>}
      </fieldset> : <p>캘린더에서 구매 절차의 자료 제출 DOT를 추가하거나 기존 단계에 자료를 연결하세요.</p>
        : <p>이 업무의 진행 담당자가 자료를 제출할 수 있습니다.</p>) : !error && <p role="status">업무 단계를 확인하고 있습니다.</p>}
      {saved && <p role="status" data-status-toast="">{saved}</p>}
    </>}
  </details>;
}

type OrderWorkflowProps = {
  services: InventoryWorkflowServices; active: () => boolean; actorId: string; requestId: string;
  initialCaseId: string | null; hasReceipt: boolean; disabled: boolean; onLinked: (caseId: string) => void;
};
export function InventoryOrderWorkflow(props: OrderWorkflowProps) {
  const [expanded, setExpanded] = useState(!!props.initialCaseId);
  return <details className="si-order-workflow" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>캘린더 구매 업무</summary>{expanded && <PurchaseAssociation {...props} />}
  </details>;
}

function PurchaseAssociation({ services, active, actorId, requestId, initialCaseId, hasReceipt, disabled, onLinked }: OrderWorkflowProps) {
  const [association, setAssociation] = useState<StaffPurchaseExecutionSnapshot | null>(null);
  const [cases, setCases] = useState<WorkflowCaseSummary[] | null>(null);
  const [caseId, setCaseId] = useState(initialCaseId ?? "");
  const [channel, setChannel] = useState<"online" | "offline">("online");
  const [queryRevision, setQueryRevision] = useState(0), [fileRevision, setFileRevision] = useState(0);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [readError, setReadError] = useState("");
  const [permission, setPermission] = useState<{ id: string; allowed: boolean; message: string;
    previous: StaffPurchaseExecutionSnapshot["execution"] } | null>(null);
  const mounted = useRef(false), saving = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    let valid = true; setReadError(""); setCases(null);
    void (async () => {
      const data = await services.execution.byRequest(requestId);
      if (!valid || !active()) return;
      setAssociation(data);
      if (!data.execution && data.canLink) {
        const options = await services.cases.list();
        if (valid && active()) setCases(options.filter(row => row.status === "open"));
      }
    })().catch(reason => {
      if (valid && active()) { setAssociation(null); setReadError(errorText(reason, "연결할 업무를 조회하지 못했습니다.")); }
    });
    return () => { valid = false; };
  }, [services, requestId, queryRevision, active]);

  const candidate = !association?.execution && association?.canLink && cases?.some(row => row.id === caseId) ? caseId : null;
  useEffect(() => {
    if (!candidate) return;
    let valid = true;
    setPermission(null);
    void services.execution.byCase(candidate).then(data => {
      if (valid && active()) setPermission({ id: candidate, allowed: data.canLink, previous: data.execution,
        message: data.execution ? "이 업무에는 이미 구입신청서가 연결돼 있습니다." : "해당 업무의 담당자 또는 관리자가 연결할 수 있습니다." });
    }).catch(reason => {
      if (valid && active()) setPermission({ id: candidate, allowed: false, previous: null, message: errorText(reason, "업무 연결 권한을 확인하지 못했습니다.") });
    });
    return () => { valid = false; };
  }, [candidate, services, active, queryRevision]);
  const canLink = !!candidate && permission?.id === candidate && permission.allowed;
  const previous = canLink ? permission.previous : null;
  async function link() {
    if (!canLink || disabled || saving.current || !active()) return;
    setError(""); setBusy(true); saving.current = true;
    try {
      await services.execution.command(previous
        ? { op: "replace", caseId, requestId, channel, expectedRevision: previous.revision }
        : { op: "link", caseId, requestId, channel });
      if (mounted.current && active()) { onLinked(caseId); setQueryRevision(value => value + 1); }
    } catch (reason) { if (mounted.current && active()) setError(errorText(reason, "구입신청서를 연결하지 못했습니다.")); }
    finally { saving.current = false; if (mounted.current && active()) setBusy(false); }
  }
  const execution = association?.execution;
  const financeTask = execution && purchaseFinanceTask(execution);
  return <section className="si-purchase-association" aria-label="캘린더 구매 업무">
    {(readError || error) && <p role="alert">{readError || error} <button type="button"
      onClick={() => { setError(""); setQueryRevision(value => value + 1); }}>다시 조회</button></p>}
    {!association && !readError && <p role="status">구입신청 연결을 조회하고 있습니다.</p>}
    {execution ? <>
      <p><strong>{execution.caseTitle}</strong> · <a href={purchaseCalendarHref(execution.caseId)}>캘린더로 돌아가기</a></p>
      {financeTask && <div className="si-finance-action">
        <strong>행정팀 구매 확인</strong>
        <p>{financeTask.summary}</p>
        <a href={"?view=common-staff-duties&purchaseExecution=" + encodeURIComponent(execution.caseId)}>
          {financeTask.title} 열기
        </a>
      </div>}
      <StaffPurchaseExecutionPanel api={services.execution} flowApi={services.cases} fileApi={services.files}
        active={active} actorId={actorId} caseId={execution.caseId} locked={disabled} reloadToken={fileRevision}
        onChanged={() => setQueryRevision(value => value + 1)} />
      {execution.canEdit && execution.state !== "approved" && <PurchaseEvidence caseId={execution.caseId} services={services} active={active}
        hasReceipt={hasReceipt} disabled={disabled} onSaved={() => setFileRevision(value => value + 1)} />}
    </> : association && !readError && (association.canLink ? !cases ? <p role="status">진행 중인 업무를 확인하고 있습니다.</p>
      : !cases.length ? <p>연결할 진행 중 업무가 없습니다. <a href="?view=common-staff-duties">캘린더에서 업무 등록</a></p>
      : <fieldset disabled={disabled || busy}>
      <label className="si-field"><span>연결할 캘린더 업무</span><select value={cases?.some(row => row.id === caseId) ? caseId : ""} onChange={e => setCaseId(e.currentTarget.value)}>
        <option value="">진행 중인 업무 선택</option>{cases.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}</select></label>
      <label className="si-field"><span>구매 방식</span><select value={channel} onChange={e => setChannel(e.currentTarget.value === "offline" ? "offline" : "online")}>
        <option value="online">온라인</option><option value="offline">오프라인</option></select></label>
      {candidate && permission?.id === candidate && !permission.allowed && <p role="status">{permission.message} <button type="button" onClick={() => setQueryRevision(value => value + 1)}>다시 확인</button></p>}
      {candidate && permission?.id !== candidate && <p role="status">선택한 업무의 연결 권한을 확인하고 있습니다.</p>}
      {previous && <p>기존 신청번호 {previous.requestId} · {previous.state === "cancelled" ? "연결 취소됨" : "결제 대기"}</p>}
      <button type="button" disabled={!canLink} onClick={() => void link()}>
        {previous ? previous.state === "cancelled" ? "이 신청서로 다시 연결" : "이 신청서로 교체" : "구입신청서 연결"}</button>
    </fieldset> : <p>물품 원장을 볼 수 있는 업무 담당자가 연결할 수 있습니다.</p>)}
  </section>;
}
