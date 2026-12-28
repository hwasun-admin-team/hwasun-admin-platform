import { useCallback, useEffect, useRef, useState } from "react";
import { previousRequests, type CopiedDuty, type PreviousRequest } from "./calendar-personal-copy";
import { CalendarDrawerShell, type DrawerNavigation } from "./shared-duty-calendar-drawer-shell";
import { reserveStaffWorkflowRequest, type createStaffWorkflowApi } from "./staff-workflow-api";
import type { WorkflowAttach, WorkflowStep } from "./staff-workflow-model";
import { StageHelpCompose } from "./staff-workflow-stage-help-compose";
import { materialHandoffMessage } from "./staff-workflow-help-presentation";
import "./calendar-copy.css";

type Props = {
  copy: CopiedDuty;
  api: ReturnType<typeof createStaffWorkflowApi>;
  hasWorkflow: boolean;
  openTask?: (opener: HTMLButtonElement) => void;
  onPending: (busy: boolean) => void;
  refresh: () => void;
  close: (result?: string) => void;
};

// The original is read only after a successful registration. A missing source or
// a failed inbox read can never cause the new duty to be submitted a second time.
export function CalendarCopyRequests({ copy, api, hasWorkflow, openTask, onPending, refresh, close }: Props) {
  const [review, setReview] = useState(false);
  const [requests, setRequests] = useState<PreviousRequest[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [choice, setChoice] = useState("");
  const [steps, setSteps] = useState<WorkflowStep[]>();
  const [stepKey, setStepKey] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState("");
  const [pending, setPending] = useState(false);
  const navigation = useRef<DrawerNavigation | null>(null);
  const mounted = useRef(false);
  const preparing = useRef(false);
  const attached = useRef(false);
  const selectRequest = requests.find(row => row.key === choice) ?? requests[0];
  const step = steps?.find(row => row.key === stepKey);
  const loadRecipients = useCallback(async () => (await api.flow(copy.id)).recipients, [api, copy.id]);
  const setBusy = useCallback((busy: boolean) => {
    setPending(busy);
    onPending(busy);
  }, [onPending]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    let current = true;
    if (copy.id === copy.sourceId) return;
    void Promise.allSettled([api.help.inbox(), api.dotPlans.mine()]).then(([help, plans]) => {
      if (!current) return;
      setRequests(previousRequests(copy.sourceId, copy.actorId, help.status === "fulfilled" ? help.value : [],
        plans.status === "fulfilled" ? plans.value : []));
      setLoadError(help.status === "rejected" || plans.status === "rejected");
    });
    return () => { current = false; };
  }, [copy, api, attempt]);

  async function prepare() {
    if (preparing.current || !selectRequest || copy.sourceId === copy.id) return;
    preparing.current = true;
    setBusy(true);
    setError("");
    try {
      if (!hasWorkflow && !attached.current) {
        const command: WorkflowAttach = { op: "attach", category: "general", dutyId: copy.id, year: Number(copy.date.slice(0, 4)) };
        const request = await reserveStaffWorkflowRequest({ projectId: copy.projectId, userId: copy.actorId }, command);
        if (!mounted.current) return;
        await api.command(command, request.id);
        request.release();
        attached.current = true;
        if (mounted.current) refresh();
      }
      if (!mounted.current) return;
      const details = await api.get(copy.id);
      if (!mounted.current) return;
      if (!details.canEdit || details.case.dutyId !== copy.id || details.case.assigneeId !== copy.actorId ||
        details.case.status !== "open" || !details.case.steps.length || details.workCompletedAt) {
        throw new Error("새 업무의 담당자와 진행 상태를 확인해 주세요.");
      }
      const available = details.case.steps.filter(row => row.status !== "skipped" && row.status !== "not_applicable");
      if (!available.length) throw new Error("새 업무에 협조를 요청할 수 있는 단계가 없습니다. 진행 단계를 확인해 주세요.");
      setStepKey(available.find(row => row.key === selectRequest.stepKey)?.key ?? (available.length === 1 ? available[0].key : ""));
      setSteps(available);
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : "새 업무의 진행 단계를 불러오지 못했습니다.");
    } finally {
      preparing.current = false;
      setBusy(false);
    }
  }

  if (!review || !selectRequest) return <section className="calendar-copy-retry calendar-copy-saved" aria-label="복사한 업무">
    <div role="status"><span>{copy.date} · 복사 완료</span><strong>{copy.title}</strong></div>
    {openTask && <button type="button" className="shared-duty-primary"
      onClick={event=>openTask(event.currentTarget)}>복사한 업무 열기</button>}
    {selectRequest && <button type="button" onClick={()=>setReview(true)}>이전 협조 요청 {requests.length}건</button>}
    {loadError && <><span role="status">이전 협조 요청 일부를 확인할 수 없습니다.</span>
      <button type="button" onClick={() => { setLoadError(false); setAttempt(n => n + 1); }}>다시 확인</button></>}
    <button type="button" aria-label="복사 안내 닫기" onClick={() => close()}>닫기</button>
  </section>;
  const previous = selectRequest;
  // Old responsibility instructions refer to a different DOT and are not valid in the new case.
  const note = previous.note.startsWith(materialHandoffMessage)
    ? previous.note.slice(materialHandoffMessage.length).trim() : previous.note;
  return <CalendarDrawerShell title="이전 협조 요청" blocked={pending} navigation={navigation} onClose={() => close()}>
    <section className="calendar-copy-request">
      <header><span>{copy.date} · 새 업무</span><h3>{copy.title}</h3>
        {sent && <p role="status">{sent}</p>}
        <p>{sent ? "남은 요청도 검토할까요?" : previous.assignment
          ? "원본에 다른 담당자에게 배정된 점 업무가 있습니다. 새 업무에서도 도움을 요청할까요?"
          : "이전에 보낸 협조 요청이 있습니다. 새 업무에서도 요청할까요?"}</p>
        <small>{copy.hasTimeline ? "이전 대화와 답변은 새 업무의 과거 기록 보관함에서 확인하세요. 요청은 직접 보낼 때만 전달됩니다." : "이전 대화와 답변, 파일, 알림은 가져오지 않습니다."}</small>
        {loadError && <small>일부 내역을 불러오지 못해 확인된 요청만 표시합니다.</small>}
      </header>
      {requests.length > 1 && <label>검토할 요청
        <select disabled={pending} value={previous.key} onChange={event => {
          const next = event.currentTarget.value;
          navigation.current?.(() => { setChoice(next); setSteps(undefined); setError(""); });
        }}>
          {requests.map((row, i) => <option key={row.key} value={row.key}>{i+1}. {row.name} · {row.dotTitle || row.stepTitle} · {(row.material || row.note).slice(0, 38)}</option>)}
        </select>
      </label>}
      <div className="calendar-copy-source">
        <strong>{previous.name} · {previous.dotTitle || previous.stepTitle}</strong>
        {previous.material && <p>{previous.material}</p>}
        {note !== previous.material && <p>{note}</p>}
        {previous.assignment && <small>원본은 담당자가 직접 완료하는 업무입니다. 새 업무는 내가 담당하고 상대방에게 도움만 요청합니다.</small>}
      </div>
      {!steps ? <>
        <small>검토를 누르면 새 업무에 필요한 진행 단계를 준비합니다. 내용을 확인하고 ‘요청 보내기’를 눌러야 전송됩니다.</small>
        {error && <p role="alert">{error}</p>}
        <div className="calendar-copy-buttons">
          <button type="button" disabled={pending} onClick={() => close()}>{sent || attached.current ? "검토 마치기" : "복사만 유지"}</button>
          <button type="button" className="shared-duty-primary" disabled={pending} onClick={() => void prepare()}>이전 요청 검토</button>
        </div>
      </> : <>
        <label>요청 단계<select value={stepKey} disabled={pending} onChange={event => {
          const next = event.currentTarget.value;
          navigation.current?.(() => setStepKey(next));
        }}>
          <option value="" disabled>새 업무의 단계 선택</option>
          {steps.map(row => <option key={row.key} value={row.key}>{row.title}</option>)}
        </select></label>
        {step && <div className="workflow-help-content">
          <StageHelpCompose key={previous.key + "/" + step.key} api={api.help} caseId={copy.id} actorId={copy.actorId} stepKey={step.key} stepTitle={step.title}
            initial={{ material: previous.material, note }} suggestedRecipientId={previous.recipientId}
            dots={step.subtasks ?? []} stageFiles={[]} filesReady loadRecipients={loadRecipients} locked={pending}
            onPending={setBusy} onSent={message => {
              refresh();
              if (requests.length === 1) return close(message);
              setSent(message);
              setRequests(rows => rows.filter(row => row.key !== previous.key));
              setSteps(undefined);
              setChoice("");
            }} />
        </div>}
      </>}
    </section>
  </CalendarDrawerShell>;
}
