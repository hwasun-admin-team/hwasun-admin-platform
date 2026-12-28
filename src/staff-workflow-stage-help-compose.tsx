import { shareDirectory } from "./share-directory-search";
import { HelpTerms, helpTermsError } from "./staff-workflow-help-terms";
import { useRecipientRequestEvidence } from "./use-request-evidence";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { SharedDutyError } from "./shared-staff-duty-api";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowFlow } from "./staff-workflow-flow";
import { stageHelpChanged, type HelpDraft } from "./staff-workflow-help-address";
import type { StaffStageHelpApi, StageHelpCommand, StageHelpRequest } from "./staff-workflow-stage-help-api";
import { planHelpRequests, requestTargets, type HelpSelection } from "./staff-workflow-help-deliveries";
import "./staff-workflow-help-compose.css";

type Recipient = WorkflowFlow["recipients"][number];
type Delivery = {
  name: string;
  target: string;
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
  stepTitle: string;
  actorId: string;
  initial: HelpDraft;
  suggestedRecipientId?: string;
  existingRequests?: readonly StageHelpRequest[];
  onTargetsChange?: (keys: string[]) => void;
  locked: boolean;
  loadRecipients: () => Promise<Recipient[]>;
  onPending: (value: boolean) => void;
  shareDialog?: { onCancel: () => void; onDirtyChange: (value: boolean) => void };
  onSent: (message: string, navigating: boolean) => void;
};
const describeError = (error: unknown) => error instanceof Error ? error.message : "요청을 처리하지 못했습니다. 다시 시도해 주세요.";

export function StageHelpCompose({ api, caseId, stepKey, stepTitle, actorId, initial, suggestedRecipientId, stageFiles, filesReady, dots, locked,
  loadRecipients, onPending, shareDialog, onSent, existingRequests, onTargetsChange }: Props) {
  const [recipientIds, setRecipientIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [terms, setTerms] = useState({format: "", dueOn: ""});
  const termsError = helpTermsError(terms);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const peopleButton = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const [selection, setSelection] = useState<HelpSelection>(() => ({
    stage: !initial.dotKey && !dots.length, keys: initial.dotKey ? [initial.dotKey] : [],
  }));
  const targets = requestTargets(selection, dots);
  const staleTargets = !selection.stage && selection.keys.length !== targets.length;
  const hasTarget = !staleTargets && targets.length > 0;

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
  const captureIds = () => new Map(eligible().map(file => [file.id, file.dotKey ?? null] as const));
  const [snapshot, setSnapshot] = useState(() => filesReady ? captureIds() : null);
  const targetFiles = filesReady && snapshot ? eligible().filter(file => snapshot.get(file.id) === (file.dotKey ?? null) &&
    (selection.stage || file.dotKey && selection.keys.includes(file.dotKey))) : [];

  const access = useRecipientRequestEvidence(targetFiles, recipientIds, api.access);
  const recipients = (people ?? []).filter(person => recipientIds.includes(person.id)).map(person => {
    const originals = access.eligibleByRecipient.get(person.id) ?? [];
    const selected = included[person.id] ?? [];
    const sharedFileIds = originals.filter(file => selected.includes(file.id)).map(file => file.id);
    return { ...person, originals, selected, sharedFileIds, ready: selected.length === sharedFileIds.length };
  });

  const matches = shareDirectory(people ?? [], query);
  const plan = planHelpRequests({caseId, stepKey, actorId, material, note, ...terms, targets, recipients, existing: existingRequests});
  const pending = plan.filter(request => !request.duplicate);
  const duplicates = plan.length - pending.length;
  const retryBatch = batch?.some(delivery => delivery.outcome !== "rejected") ? batch : undefined;
  const canSend = !locked && !sending && (retryBatch ? retryBatch.some(delivery => delivery.outcome !== "sent") :
    !termsError && hasTarget && pending.length > 0 && recipients.length === recipientIds.length && recipients.every(person => person.ready) &&
    !!(note.trim() || material.trim()));

  function changeTargets(next: HelpSelection) {
    if (initial.dotKey && selection.keys.includes(initial.dotKey) && !next.keys.includes(initial.dotKey)) {
      if (note === initial.note) setNote("");
      if (material === initial.material) setMaterial("");
    }
    // Switching between stage and DOT changes the disclosure scope. Removing
    // one DOT drops just its files, even when it is subsequently reselected.
    if (selection.stage !== next.stage) setIncluded({});
    else if (next.keys.length < selection.keys.length) {
      const keep = new Set(targetFiles.filter(file => file.dotKey && next.keys.includes(file.dotKey)).map(file => file.id));
      setIncluded(previous => Object.fromEntries(Object.entries(previous).map(([id, files]) => [id,files.filter(file => keep.has(file))])));
    }
    setSelection(next);
    setError("");
    setBatch(undefined);
    onTargetsChange?.(next.keys);
  }
  function recipientChange(id: string, add: boolean) {
    setRecipientIds(previous => add ? [...new Set([...previous,id])] : previous.filter(value => value !== id));
    if (!add) setIncluded(previous => {
      const next = { ...previous };
      delete next[id];
      return next;
    });
    setError("");
    setBatch(undefined);
  }

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; if (saving.current) onPending(false); };
  }, [onPending]);
  useEffect(() => {
    let current = true;
    setPeople(undefined); setDirectoryError("");
    void loadRecipients().then(rows => {
      if (!current) return;
      const eligible = rows.filter(row => row.id !== actorId);
      setPeople(eligible);
      if (suggestedRecipientId) setRecipientIds(eligible.some(row => row.id === suggestedRecipientId) ? [suggestedRecipientId] : []);
    })
      .catch(e => { if (current) setDirectoryError(describeError(e)); });
    return () => { current = false; };
  }, [loadRecipients, actorId, retry, suggestedRecipientId]);

  async function send(navigating = false) {
    if (!canSend || saving.current) return false;
    // Keep the exact payload and request ID until that recipient's receipt is confirmed.
    const deliveries: Delivery[] = retryBatch ?? pending.map(({name,target,command}) => ({
      name, target, command, requestId: crypto.randomUUID(), outcome: "waiting",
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
        if (mounted.current && deliveries.length > 1) setBatch([...completed,...deliveries.slice(completed.length)]);
      }
      if (!mounted.current) return false;
      if (completed.every(delivery => delivery.outcome === "sent")) {
        const count = new Set(completed.map(delivery => delivery.command.recipientId)).size;
        onSent(targets.length > 1 ? `담당자 ${count}명에게 요청 ${completed.length}건을 보냈습니다.` :
          completed.length === 1 ? completed[0].name + " 님에게 요청을 보냈습니다." :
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
  const signature = JSON.stringify([recipientIds, selection, note, material]);
  const initialFields = useRef([selection, note, material]);
  const defaultRecipients = suggestedRecipientId && people?.some(person => person.id === suggestedRecipientId)
    ? [suggestedRecipientId] : [];
  const dirty = !!terms.format || !!terms.dueOn || signature !== JSON.stringify([defaultRecipients, ...initialFields.current]) ||
    Object.values(included).some(files => files.length > 0) || !!retryBatch;
  const onDirtyChange = shareDialog?.onDirtyChange;
  useLayoutEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  const saveHint = !hasTarget ? "요청 대상을 선택해 주세요." : !recipientIds.length ? "받는 담당자를 선택해 주세요."
    : termsError ? termsError : !material.trim() && !note.trim() ? "자료명이나 요청 내용을 적어 주세요."
    : pending.length === 0 && duplicates ? "같은 내용으로 보낸 요청이 있습니다." : undefined;
  useCalendarDrawerDraft({dirty, busy: sending, saveHint: !retryBatch ? saveHint : undefined,
    label: (shareDialog ? "답변·자료 요청" : "자료·도움 요청") + (retryBatch ? " 다시 보내기" : " 보내기"),
    canSave: canSend, save: () => send(true)});
  const submit = <button type="submit" className="workflow-primary" disabled={!canSend}>{retryBatch && !sending ? "요청 다시 보내기" : "요청 보내기"}</button>;
  return <form className="workflow-help-compose" onSubmit={event => { event.preventDefault(); void send(); }}>
    <fieldset disabled={locked || sending || !!retryBatch}>
      <fieldset className="workflow-help-targets">
        <legend>요청 대상</legend>
        <div className="help-target-heading">
          <label className="workflow-help-check">
            <input type="checkbox" checked={selection.stage} disabled={!dots.length && selection.stage}
              onChange={e => changeTargets({stage:e.currentTarget.checked,keys:[]})} />단계 전체
          </label>
          {!!dots.length && <small aria-live="polite">{selection.stage ? "단계 전체에 한 번만 요청" : `점 업무 ${targets.length} / ${dots.length}개 선택`}</small>}
        </div>
        {!!dots.length && <div className="help-dot-choices">
          {dots.map((dot, index) => <label key={dot.key} className="workflow-help-check">
            <input type="checkbox" name="help-dots" value={dot.key} checked={selection.keys.includes(dot.key)}
              onChange={e => {
                const keys = new Set(selection.keys);
                if (e.currentTarget.checked) keys.add(dot.key); else keys.delete(dot.key);
                changeTargets({stage:false,keys:dots.filter(item => keys.has(item.key)).map(item => item.key)});
              }} />
            <span>{index + 1}번 점 업무 · {dot.title}</span>
          </label>)}
        </div>}
        {staleTargets && <p role="alert">점 업무가 바뀌었습니다. 요청 대상을 다시 선택해 주세요.</p>}
      </fieldset>
      <fieldset className="workflow-help-recipients">
        <legend>{shareDialog ? "요청받을 직원" : "받는 담당자 (자료 제공)"}</legend>
        {suggestedRecipientId && people && !people.some(person => person.id === suggestedRecipientId) &&
          <p role="status">이전 담당자는 현재 선택할 수 없습니다. 다른 담당자를 선택하세요.</p>}
        {people?.length ? <>
          <div className="help-recipient-heading">
            <button type="button" aria-expanded={peopleOpen} aria-controls={peopleOpen ? listId : undefined}
              ref={peopleButton} onClick={() => setPeopleOpen(value => !value)}>
              {peopleOpen ? "목록 접기" : "담당자 추가"}</button>
            <small aria-live="polite">{recipientIds.length ? `${recipientIds.length}명 선택` : "여러 명 선택 가능"}</small>
          </div>
          {!!recipients.length && <div className="help-recipient-chips">
            {recipients.map(person => <button type="button" key={person.id} aria-label={person.name + " 제외"}
              onClick={() => {recipientChange(person.id,false);peopleButton.current?.focus({preventScroll:true});}}>
              {person.name} <span aria-hidden="true">×</span>
            </button>)}
          </div>}
          {peopleOpen && people.length > 6 && <label>담당자 검색
            <input type="search" value={query} placeholder="이름 또는 팀 · 초성 가능"
              onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault(); }}
              onChange={event => setQuery(event.currentTarget.value)} />
            <small role="status">검색 결과 {matches.length}명</small>
            {query && <button type="button" onClick={()=>setQuery("")}>검색어 지우기</button>}
          </label>}
          {peopleOpen && <div id={listId} className="workflow-help-recipient-list">
            {matches.map(person => <label className="workflow-help-check" key={person.id}>
              <input type="checkbox" name="help-recipients" value={person.id} checked={recipientIds.includes(person.id)}
                onChange={event => recipientChange(person.id,event.currentTarget.checked)} />
              <span>{person.name}{person.team && <> <small>{person.team}</small></>}</span>
            </label>)}
          </div>}
        </> : directoryError ? <p role="alert">{directoryError} <button type="button" onClick={() => setRetry(n => n + 1)}>담당자 다시 조회</button></p>
          : <p role="status">{people ? "같은 기관에서 요청을 받을 담당자가 없습니다." : "담당자 조회 중…"}</p>}
      </fieldset>
      <label>요청할 자료<input maxLength={160} value={material} placeholder="예: 거래명세서" onChange={e => setMaterial(e.currentTarget.value)} /></label>
      <HelpTerms value={terms} change={setTerms} />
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
                {(selection.stage || targets.length > 1) && <small>{file.dotKey ? dots.find(dot => dot.key === file.dotKey)?.title || "점 업무" : "단계 공통"}</small>}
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
    {!retryBatch && hasTarget && recipients.length > 0 && <p className="help-delivery-count" aria-live="polite">
      <strong>보내기 전 확인 · 회차 {caseId.slice(-8)} · {stepTitle}</strong>
      <span>요청 대상 · {targets.map(target => target.label).join(", ")}</span>
      <span>{material.trim() || "답변 요청"} · {terms.format.trim() || "형식 자유"} · {terms.dueOn || "기한 미지정"}</span>
      {recipients.map(person => <span key={person.id}>{[person.team,person.name].filter(Boolean).join(" · ")} · 자료 제공 · 첨부 {person.sharedFileIds.length}개</span>)}
      <span>받는 직원별로 선택한 자료만 제공합니다. 담당자와 팀 공개 설정은 유지됩니다.</span>
      {selection.stage ? "단계 전체" : `점 업무 ${targets.length}개`} × 담당자 {recipients.length}명 · 총 {pending.length}건
      {duplicates > 0 && <small>같은 내용으로 보낸 요청 {duplicates}건은 제외했습니다.</small>}
    </p>}
    {sending ? <p role="status">요청을 보내고 있습니다. {batch?.filter(delivery => delivery.outcome === "sent").length} / {batch?.length}건</p> : batch &&
      <div className="workflow-help-deliveries" role="status" data-status-toast="inline">
        <strong>요청별 발송 결과</strong>
        <ul>{batch.map(delivery => <li key={delivery.requestId}>
          <span>{delivery.name} · {delivery.target}</span><strong>{deliveryLabels[delivery.outcome]}</strong>
          {delivery.message && <small>{delivery.message}</small>}
        </li>)}</ul>
        <small>{retryBatch ? "이미 보낸 요청은 제외하고 실패하거나 확인되지 않은 건만 다시 보냅니다." : "입력 내용을 수정한 후 요청을 보낼 수 있습니다."}</small>
      </div>}
    {shareDialog ? <div className="duty-share-actions">
      <span role="status">{retryBatch ? "미확인 요청만 다시 보내기" : saveHint ?? pending.length + "건 요청"}</span>
      <button type="button" disabled={locked || sending} onClick={shareDialog.onCancel}>취소</button>
      {submit}
    </div> : submit}
  </form>;
}
