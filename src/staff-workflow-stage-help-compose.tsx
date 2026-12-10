import { useRecipientRequestEvidence } from "./use-request-evidence";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { useEffect, useRef, useState } from "react";
import { SharedDutyError } from "./shared-staff-duty-api";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowFlow } from "./staff-workflow-flow";
import { stageHelpChanged, type HelpDraft } from "./staff-workflow-help-address";
import type { StaffStageHelpApi, StageHelpCommand } from "./staff-workflow-stage-help-api";

type Recipient = WorkflowFlow["recipients"][number];
type Delivery = {
  name: string;
  requestId: string;
  command: Extract<StageHelpCommand, { op: "request" }>;
  outcome: "waiting" | "sent" | "rejected" | "unconfirmed";
  message?: string;
};
const deliveryLabels: Record<Delivery["outcome"], string> = {
  waiting: "발송 대기", sent: "보냄", rejected: "발송 실패", unconfirmed: "발송 확인 필요",
};
export type HelpStageFiles = {
  stageFiles: StaffWorkflowFile[];
  filesReady: boolean;
  dots: { key: string; title: string }[];
};
type Props = HelpStageFiles & {
  api: StaffStageHelpApi;
  caseId: string;
  stepKey: string;
  actorId: string;
  initial: HelpDraft;
  locked: boolean;
  loadRecipients: () => Promise<Recipient[]>;
  onPending: (value: boolean) => void;
  onSent: (message: string, navigating: boolean) => void;
};
const describeError = (error: unknown) => error instanceof Error ? error.message : "요청을 처리하지 못했습니다. 다시 시도해 주세요.";

export function StageHelpCompose({ api, caseId, stepKey, actorId, initial, stageFiles, filesReady, dots, locked, loadRecipients, onPending, onSent }: Props) {
  const [recipientIds, setRecipientIds] = useState<string[]>([]);
  const [target, setTarget] = useState(() => initial.dotKey ? "dot:" + initial.dotKey : dots.length ? "" : "stage");
  const position = dots.findIndex(dot => target === "dot:" + dot.key);
  const selectedDot = dots[position];
  const hasTarget = target === "stage" || !!selectedDot;

  const [material, setMaterial] = useState(initial.material?.slice(0, 160) ?? "");
  const [note, setNote] = useState(initial.note?.slice(0, 2000) ?? "");
  const [people, setPeople] = useState<Recipient[]>();
  const [directoryError, setDirectoryError] = useState("");
  const [retry, setRetry] = useState(0);
  const [included, setIncluded] = useState<Record<string, string[]>>({});
  const [error, setError] = useState("");
  const [batch, setBatch] = useState<Delivery[]>();
  const [sending, setSending] = useState(false);
  const saving = useRef(false);
  const mounted = useRef(false);
  const eligible = () => stageFiles.filter(file => file.caseId === caseId && file.stepKey === stepKey &&
    file.kind === "material" && !file.originalFileId);
  // A live refresh must not silently add newly uploaded files to an open request.
  const captureIds = () => new Set(eligible().map(file => file.id));
  const [snapshot, setSnapshot] = useState<Set<string> | null>(() => filesReady ? captureIds() : null);
  const targetFiles = filesReady && snapshot ? eligible().filter(file => snapshot.has(file.id) &&
    (target === "stage" || selectedDot && file.dotKey === selectedDot.key)) : [];

  const access = useRecipientRequestEvidence(targetFiles, recipientIds, api.access);
  const recipients = (people ?? []).filter(person => recipientIds.includes(person.id)).map(person => {
    const originals = access.eligibleByRecipient.get(person.id) ?? [];
    const selected = included[person.id] ?? [];
    const sharedFileIds = originals.filter(file => selected.includes(file.id)).map(file => file.id);
    return { ...person, originals, selected, sharedFileIds, ready: selected.length === sharedFileIds.length };
  });

  const retryBatch = batch?.some(delivery => delivery.outcome !== "rejected") ? batch : undefined;
  const canSend = !locked && !sending && (retryBatch ? retryBatch.some(delivery => delivery.outcome !== "sent") :
    hasTarget && recipientIds.length > 0 && recipients.length === recipientIds.length && recipients.every(person => person.ready) &&
    !!(note.trim() || material.trim()));

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; if (saving.current) onPending(false); };
  }, [onPending]);
  useEffect(() => {
    let current = true;
    setPeople(undefined); setDirectoryError("");
    void loadRecipients().then(rows => { if (current) setPeople(rows.filter(row => row.id !== actorId)); })
      .catch(e => { if (current) setDirectoryError(describeError(e)); });
    return () => { current = false; };
  }, [loadRecipients, actorId, retry]);

  async function send(navigating = false) {
    if (!canSend || saving.current) return false;
    // Keep the exact payload and request ID until that recipient's receipt is confirmed.
    const deliveries: Delivery[] = retryBatch ?? recipients.map(person => ({
      name: person.name, requestId: crypto.randomUUID(), outcome: "waiting",
      command: { op: "request", caseId, stepKey, recipientId: person.id,
        ...(selectedDot ? { dotKey: selectedDot.key, expectedDot: { title: selectedDot.title, position: position + 1 } } : {}),
        note: note.trim() || material.trim(), ...(material.trim() ? { material: material.trim() } : {}),
        ...(person.sharedFileIds.length ? { sharedFileIds: person.sharedFileIds } : {}) },
    }));
    saving.current = true;
    setSending(true);
    setBatch(deliveries);
    setError("");
    onPending(true);
    const completed: Delivery[] = [];
    let refreshRequests = false;
    try {
      for (const delivery of deliveries) {
        if (!mounted.current) return false;
        if (delivery.outcome === "sent") {
          completed.push(delivery);
          continue;
        }
        try {
          await api.command(delivery.command, delivery.requestId);
          completed.push({ ...delivery, outcome: "sent", message: undefined });
          refreshRequests = true;
        } catch (e) {
          const rejected = e instanceof SharedDutyError && e.code !== "unavailable";
          if (!rejected) refreshRequests = true;
          completed.push({ ...delivery, outcome: rejected ? "rejected" : "unconfirmed", message: describeError(e) });
        }
      }
      if (!mounted.current) return false;
      if (completed.every(delivery => delivery.outcome === "sent")) {
        onSent(completed.length === 1 ? completed[0].name + " 님에게 요청을 보냈습니다." :
          `담당자 ${completed.length}명에게 요청을 보냈습니다.`, navigating);
        return true;
      }
      if (completed.length === 1 && completed[0].outcome === "rejected") {
        setBatch(undefined);
        setError(completed[0].message ?? "");
      } else {
        setBatch(completed);
      }
      return false;
    } finally {
      if (refreshRequests) window.dispatchEvent(new Event(stageHelpChanged));
      saving.current = false;
      if (mounted.current) {
        setSending(false);
        onPending(false);
      }
    }
  }
  const signature = JSON.stringify([recipientIds, target, note, material]);
  const initialSignature = useRef(signature);
  useCalendarDrawerDraft({dirty: signature !== initialSignature.current || !!retryBatch, busy: sending,
    label: retryBatch ? "자료·도움 요청 다시 보내기" : "자료·도움 요청 보내기",
    canSave: canSend, save: () => send(true)});
  return <form className="workflow-help-compose" onSubmit={event => { event.preventDefault(); void send(); }}>
    <fieldset disabled={locked || sending || !!retryBatch}>
      <label>요청 대상<select required value={target} onChange={e => {
        const next = e.currentTarget.value;
        if (initial.dotKey && target === "dot:" + initial.dotKey && next !== target) {
          if (note === initial.note) setNote("");
          if (material === initial.material) setMaterial("");
        }
        setIncluded({}); setTarget(next); setError("");
      }}>
        {dots.length > 0 && <option value="" disabled>요청 대상 선택</option>}
        <option value="stage">단계 전체</option>
        {target.startsWith("dot:") && !selectedDot && <option value={target} disabled>변경된 점 업무 · 다시 선택하세요</option>}
        {dots.map((dot, index) => <option key={dot.key} value={"dot:" + dot.key}>{index + 1}번 점 업무 · {dot.title}</option>)}
      </select></label>
      <fieldset className="workflow-help-recipients">
        <legend>받는 담당자 (자료 제공)</legend>
        {people?.length ? <>
          <div className="workflow-help-recipient-list">
            {people.map(person => <label className="workflow-help-check" key={person.id}>
              <input type="checkbox" name="help-recipients" value={person.id} checked={recipientIds.includes(person.id)} onChange={event => {
                if (event.currentTarget.checked) {
                  setRecipientIds(previous => [...previous, person.id]);
                } else {
                  setRecipientIds(previous => previous.filter(id => id !== person.id));
                  setIncluded(previous => {
                    const next = { ...previous };
                    delete next[person.id];
                    return next;
                  });
                }
                setError("");
              }} />
              <span>{person.name}{person.team && <> <small>{person.team}</small></>}</span>
            </label>)}
          </div>
          <small aria-live="polite">{recipientIds.length ? `${recipientIds.length}명 선택` : "여러 명을 선택할 수 있습니다."}</small>
        </> : directoryError ? <p role="alert">{directoryError} <button type="button" onClick={() => setRetry(n => n + 1)}>담당자 다시 조회</button></p>
          : <p role="status">{people ? "같은 기관에서 요청을 받을 담당자가 없습니다." : "담당자 조회 중…"}</p>}
      </fieldset>
      <label>요청할 자료<input maxLength={160} value={material} placeholder="예: 거래명세서" onChange={e => setMaterial(e.currentTarget.value)} /></label>
      <label>요청 내용<textarea required={!material.trim()} maxLength={2000} rows={3} value={note}
        placeholder="필요한 자료나 도움을 적어 주세요." onChange={e => setNote(e.currentTarget.value)} /></label>
      <section className="workflow-help-scope" aria-label="수신자 접근 범위">
        <strong>수신자 접근 범위</strong>
        <p>수신자는 알림에서 이 요청을 열어 자료를 확인하고 파일과 답변을 제출할 수 있습니다.</p>
        {!hasTarget || !recipients.length ? <p>요청 대상과 받는 담당자를 선택하면 제공할 자료를 확인할 수 있습니다.</p>
          : snapshot === null ? <p>기존 자료를 선택하지 않았습니다.
            {filesReady && <button type="button" onClick={() => setSnapshot(captureIds())}>공유할 파일 조회</button>}</p>
          : <>
            {access.checking && <p role="status">담당자의 자료 열람 범위를 확인하고 있습니다.</p>}
            {access.failed && <p role="alert">일부 자료의 공개 범위를 확인하지 못했습니다. <button type="button" onClick={access.retry}>다시 확인</button></p>}
            {recipients.map(person => <fieldset className="workflow-help-exclusions" key={person.id}>
              <legend>{recipients.length === 1 ? "이 요청에 제공할 자료" : `${person.name} 님에게 제공할 자료`}</legend>
              {person.originals.map(file => <label className="workflow-help-check workflow-help-file" key={file.id}>
                <input type="checkbox" checked={person.selected.includes(file.id)} onChange={e => {
                  const checked = e.currentTarget.checked;
                  setIncluded(previous => ({ ...previous, [person.id]: checked ? [...person.selected, file.id] : person.selected.filter(id => id !== file.id) }));
                }} />{file.name}
                {target === "stage" && <small>{file.dotKey ? dots.find(dot => dot.key === file.dotKey)?.title || "점 업무" : "단계 공통"}</small>}
              </label>)}
              <small aria-live="polite">선택한 자료 {person.sharedFileIds.length}개</small>
              {!person.ready && (access.checking || !filesReady ? <small role="status">선택한 원본의 공개 범위를 확인 중입니다.</small> :
                <p role="alert">선택한 원본의 열람 범위가 바뀌었습니다. <button type="button" onClick={() => setIncluded(previous => ({ ...previous, [person.id]: person.sharedFileIds }))}>현재 허용된 원본으로 갱신</button></p>)}
            </fieldset>)}
            {!!targetFiles.length && <small>다른 원본을 제공하려면 자료함에서 해당 담당자에게 공개 범위를 지정하세요.</small>}
          </>}
        {targetFiles.some(file => file.stageHelpShareable === false) && <p>점 협조 전용 자료는 해당 협조 요청에서만 공유할 수 있습니다.</p>}
      </section>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    {sending ? <p role="status">요청을 보내고 있습니다.</p> : batch &&
      <div className="workflow-help-deliveries" role="status">
        <strong>담당자별 발송 결과</strong>
        <ul>{batch.map(delivery => <li key={delivery.command.recipientId}>
          <span>{delivery.name}</span><strong>{deliveryLabels[delivery.outcome]}</strong>
          {delivery.message && <small>{delivery.message}</small>}
        </li>)}</ul>
        <small>{retryBatch ? "발송이 확인되지 않은 담당자에게만 다시 보냅니다." : "입력 내용을 수정한 후 요청을 보낼 수 있습니다."}</small>
      </div>}
    <button type="submit" className="workflow-primary" disabled={!canSend}>{retryBatch && !sending ? "요청 다시 보내기" : "요청 보내기"}</button>
  </form>;
}
