import { useEffect, useRef, useState } from "react";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowFlow } from "./staff-workflow-flow";
import { stageHelpChanged } from "./staff-workflow-help-address";
import type { StaffStageHelpApi } from "./staff-workflow-stage-help-api";

type Recipient = WorkflowFlow["recipients"][number];
export type HelpDraft = { note?: string; material?: string; dotKey?: string };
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
  onSent: (message: string) => void;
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
  const [restrict, setRestrict] = useState(false);
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState("");
  const saving = useRef(false);
  const mounted = useRef(false);
  const eligible = () => stageFiles.filter(file => file.caseId === caseId && file.stepKey === stepKey &&
    file.kind === "material" && !file.originalFileId);
  // A live refresh must not silently add newly uploaded files to an open request.
  const [snapshot, setSnapshot] = useState<StaffWorkflowFile[] | null>(() => filesReady ? eligible() : null);
  const targetFiles = snapshot?.filter(file => target === "stage" || selectedDot && file.dotKey === selectedDot.key);
  const originals = targetFiles?.filter(file => file.stageHelpShareable !== false) ?? null;
  const groups = new Map<string | null, StaffWorkflowFile[]>();
  for (const file of originals ?? []) {
    const key = file.dotKey ?? null;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(file);
  }
  const sharedFileIds = (originals ?? []).filter(file => !restrict || !excluded.has(file.id)).map(file => file.id);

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

  async function send() {
    const person = people?.find(row => row.id === recipient);
    if (!hasTarget || !person || saving.current || locked || (!material.trim() && !note.trim())) return;
    saving.current = true; onPending(true); setError("");
    try {
      await api.command({ op: "request", caseId, stepKey, recipientId: person.id,
        ...(selectedDot ? { dotKey: selectedDot.key, expectedDot: { title: selectedDot.title, position: position + 1 } } : {}), note: note.trim() || material.trim(),
        ...(material.trim() ? {material: material.trim()} : {}), ...(sharedFileIds.length ? {sharedFileIds} : {}) });
      window.dispatchEvent(new Event(stageHelpChanged));
      if (mounted.current) onSent(person.name + " 님에게 요청을 보냈습니다.");
    } catch (e) { if (mounted.current) setError(describeError(e)); }
    finally { saving.current = false; if (mounted.current) onPending(false); }
  }
  function exclude(files: StaffWorkflowFile[], checked: boolean) {
    setExcluded(current => {
      const next = new Set(current);
      for (const file of files) { if (checked) next.add(file.id); else next.delete(file.id); }
      return next;
    });
  }
  return <form className="workflow-help-compose" onSubmit={event => { event.preventDefault(); void send(); }}>
    <fieldset disabled={locked}>
      <label>요청 대상<select required value={target} onChange={e => {
        const next = e.currentTarget.value;
        if (initial.dotKey && target === "dot:" + initial.dotKey && next !== target) {
          if (note === initial.note) setNote("");
          if (material === initial.material) setMaterial("");
        }
        setTarget(next); setError("");
      }}>
        {dots.length > 0 && <option value="" disabled>요청 대상 선택</option>}
        <option value="stage">단계 전체</option>
        {target.startsWith("dot:") && !selectedDot && <option value={target} disabled>변경된 점 업무 · 다시 선택하세요</option>}
        {dots.map((dot, index) => <option key={dot.key} value={"dot:" + dot.key}>{index + 1}번 점 업무 · {dot.title}</option>)}
      </select></label>
      <label>받는 담당자 (자료 제공)<select required value={recipient} onChange={event => setRecipient(event.currentTarget.value)}>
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
        {!hasTarget ? <p>요청 대상을 선택하면 공유할 자료를 확인할 수 있습니다.</p> : originals === null ? <p>확인된 파일이 없어 기존 자료는 공유하지 않습니다.
          {filesReady && <button type="button" onClick={() => setSnapshot(eligible())}>공유할 파일 조회</button>}</p>
          : originals.length > 0 ? <>
            <p aria-live="polite">현재 {selectedDot ? "점업무" : "단계"}의 제출 자료 {originals.length}개 중 {sharedFileIds.length}개를 공유합니다.</p>
            <label className="workflow-help-check"><input type="checkbox" checked={restrict}
              onChange={e => setRestrict(e.currentTarget.checked)} />정보 접근 범위 제한</label>
            {restrict && <fieldset className="workflow-help-exclusions"><legend>이 요청에서 제외할 자료</legend>
              <p>이미 업무 열람 권한이 있는 담당자는 기존 권한으로 자료를 확인할 수 있습니다.</p>
              {Array.from(groups, ([key, files]) => {
                const index = dots.findIndex(dot => dot.key === key);
                const title = dots[index]?.title ?? "제출 자료";
                const duplicate = dots.filter(dot => dot.title === title).length > 1;
                const label = key ? "점업무 · " + (duplicate ? (index + 1) + "번 " : "") + title : "단계 제출 자료";
                const count = files.filter(file => excluded.has(file.id)).length;
                return <div className="workflow-help-file-group" key={key ?? ""}>
                  <label className="workflow-help-check"><input type="checkbox" checked={count === files.length}
                    ref={node => { if (node) node.indeterminate = count > 0 && count < files.length; }}
                    onChange={e => exclude(files, e.currentTarget.checked)} />{label} 전체 제외</label>
                  {files.map(file => <label className="workflow-help-check workflow-help-file" key={file.id}>
                    <input type="checkbox" checked={excluded.has(file.id)} onChange={e => exclude([file], e.currentTarget.checked)} />{file.name}
                  </label>)}
                </div>;
              })}
            </fieldset>}
          </> : <p>공유할 기존 제출 자료가 없습니다.</p>}
        {targetFiles?.some(file => file.stageHelpShareable === false) && <p>점 협조 전용 자료는 해당 협조 요청에서만 공유할 수 있습니다.</p>}
      </section>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="workflow-primary" disabled={!hasTarget || !recipient || (!note.trim() && !material.trim()) || !people?.length}>요청 보내기</button>
    </fieldset>
  </form>;
}
