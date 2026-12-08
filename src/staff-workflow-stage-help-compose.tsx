import { useRequestEvidence } from "./use-request-evidence";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { useEffect, useRef, useState } from "react";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowFlow } from "./staff-workflow-flow";
import { stageHelpChanged, type HelpDraft } from "./staff-workflow-help-address";
import type { StaffStageHelpApi } from "./staff-workflow-stage-help-api";

type Recipient = WorkflowFlow["recipients"][number];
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
  const [recipient, setRecipient] = useState("");
  const [target, setTarget] = useState(() => initial.dotKey ? "dot:" + initial.dotKey : dots.length ? "" : "stage");
  const position = dots.findIndex(dot => target === "dot:" + dot.key);
  const selectedDot = dots[position];
  const hasTarget = target === "stage" || !!selectedDot;

  const [material, setMaterial] = useState(initial.material?.slice(0, 160) ?? "");
  const [note, setNote] = useState(initial.note?.slice(0, 2000) ?? "");
  const [people, setPeople] = useState<Recipient[]>();
  const [directoryError, setDirectoryError] = useState("");
  const [retry, setRetry] = useState(0);
  const [included, setIncluded] = useState<string[]>([]);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const mounted = useRef(false);
  const eligible = () => stageFiles.filter(file => file.caseId === caseId && file.stepKey === stepKey &&
    file.kind === "material" && !file.originalFileId);
  // A live refresh must not silently add newly uploaded files to an open request.
  const captureIds = () => new Set(eligible().map(file => file.id));
  const [snapshot, setSnapshot] = useState<Set<string> | null>(() => filesReady ? captureIds() : null);
  const targetFiles = filesReady && snapshot ? eligible().filter(file => snapshot.has(file.id) &&
    (target === "stage" || selectedDot && file.dotKey === selectedDot.key)) : [];

  const access = useRequestEvidence(targetFiles, recipient, api.access);
  const originals = access.eligible;
  const sharedFileIds = originals.filter(file => included.includes(file.id)).map(file => file.id);

  const selectionReady = included.length === sharedFileIds.length;
  const canSend = !locked && hasTarget && selectionReady && !!people?.some(person => person.id === recipient) && !!(note.trim() || material.trim());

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
    const person = people?.find(row => row.id === recipient);
    if (!canSend || !person || saving.current) return false;
    saving.current = true; onPending(true); setError("");
    try {
      await api.command({ op: "request", caseId, stepKey, recipientId: person.id,
        ...(selectedDot ? { dotKey: selectedDot.key, expectedDot: { title: selectedDot.title, position: position + 1 } } : {}), note: note.trim() || material.trim(),
        ...(material.trim() ? {material: material.trim()} : {}), ...(sharedFileIds.length ? {sharedFileIds} : {}) });
      window.dispatchEvent(new Event(stageHelpChanged));
      if (mounted.current) onSent(person.name + " 님에게 요청을 보냈습니다.", navigating);
      return true;
    } catch (e) { if (mounted.current) setError(describeError(e)); return false; }
    finally { saving.current = false; if (mounted.current) onPending(false); }
  }
  const signature = JSON.stringify([recipient, target, note, material, [...included].sort()]);
  const initialSignature = useRef(signature);
  useCalendarDrawerDraft({dirty: signature !== initialSignature.current, busy: saving.current, label: "자료·도움 요청 보내기",
    canSave: canSend, save: () => send(true)});
  return <form className="workflow-help-compose" onSubmit={event => { event.preventDefault(); void send(); }}>
    <fieldset disabled={locked}>
      <label>요청 대상<select required value={target} onChange={e => {
        const next = e.currentTarget.value;
        if (initial.dotKey && target === "dot:" + initial.dotKey && next !== target) {
          if (note === initial.note) setNote("");
          if (material === initial.material) setMaterial("");
        }
        setIncluded([]); setTarget(next); setError("");
      }}>
        {dots.length > 0 && <option value="" disabled>요청 대상 선택</option>}
        <option value="stage">단계 전체</option>
        {target.startsWith("dot:") && !selectedDot && <option value={target} disabled>변경된 점 업무 · 다시 선택하세요</option>}
        {dots.map((dot, index) => <option key={dot.key} value={"dot:" + dot.key}>{index + 1}번 점 업무 · {dot.title}</option>)}
      </select></label>
      <label>받는 담당자 (자료 제공)<select required value={recipient} onChange={event => { setRecipient(event.currentTarget.value); setIncluded([]); }}>
        <option value="">{people ? "담당자 선택" : "담당자 조회 중…"}</option>
        {people?.map(person => <option key={person.id} value={person.id}>{person.name}{person.team ? " · " + person.team : ""}</option>)}
      </select></label>
      {directoryError ? <p role="alert">{directoryError} <button type="button" onClick={() => setRetry(n => n + 1)}>담당자 다시 조회</button></p>
        : people && !people.length && <p>같은 기관에서 요청을 받을 담당자가 없습니다.</p>}
      <label>요청할 자료<input maxLength={160} value={material} placeholder="예: 거래명세서" onChange={e => setMaterial(e.currentTarget.value)} /></label>
      <label>요청 내용<textarea required={!material.trim()} maxLength={2000} rows={3} value={note}
        placeholder="필요한 자료나 도움을 적어 주세요." onChange={e => setNote(e.currentTarget.value)} /></label>
      <section className="workflow-help-scope" aria-label="수신자 접근 범위">
        <strong>수신자 접근 범위</strong>
        <p>수신자는 알림에서 이 요청을 열어 자료를 확인하고 파일과 답변을 제출할 수 있습니다.</p>
        {!hasTarget || !recipient ? <p>요청 대상과 받는 담당자를 선택하면 제공할 자료를 확인할 수 있습니다.</p>
          : snapshot === null ? <p>기존 자료를 선택하지 않았습니다.
            {filesReady && <button type="button" onClick={() => setSnapshot(captureIds())}>공유할 파일 조회</button>}</p>
          : <>
            {access.checking && <p role="status">담당자의 자료 열람 범위를 확인하고 있습니다.</p>}
            {access.failed && <p role="alert">일부 자료의 공개 범위를 확인하지 못했습니다. <button type="button" onClick={access.retry}>다시 확인</button></p>}
            <fieldset className="workflow-help-exclusions"><legend>이 요청에 제공할 자료</legend>
              {originals.map(file => <label className="workflow-help-check workflow-help-file" key={file.id}>
                <input type="checkbox" checked={included.includes(file.id)} onChange={e => {
                  const checked = e.currentTarget.checked;
                  setIncluded(previous => checked ? [...previous, file.id] : previous.filter(id => id !== file.id));
                }} />{file.name}
                {target === "stage" && <small>{file.dotKey ? dots.find(dot => dot.key === file.dotKey)?.title || "점 업무" : "단계 공통"}</small>}
              </label>)}
              <small aria-live="polite">선택한 자료 {sharedFileIds.length}개</small>
              {!selectionReady && (access.checking || !filesReady ? <small role="status">선택한 원본의 공개 범위를 확인 중입니다.</small> :
                <p role="alert">선택한 원본의 열람 범위가 바뀌었습니다. <button type="button" onClick={() => setIncluded(sharedFileIds)}>현재 허용된 원본으로 갱신</button></p>)}
              {!!targetFiles.length && <small>다른 원본을 제공하려면 자료함에서 이 직원에게 공개 범위를 지정하세요.</small>}
            </fieldset>
          </>}
        {targetFiles.some(file => file.stageHelpShareable === false) && <p>점 협조 전용 자료는 해당 협조 요청에서만 공유할 수 있습니다.</p>}
      </section>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="workflow-primary" disabled={!canSend}>요청 보내기</button>
    </fieldset>
  </form>;
}
