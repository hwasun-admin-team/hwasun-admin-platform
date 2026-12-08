import { useCallback, useId, useRef, useState } from "react";
import { SharedDutyError } from "./shared-staff-duty-api";
import { useRead } from "./staff-workflow-flow-panel";
import { staffWorkflowOriginalKey, type createStaffWorkflowFilesApi, type WorkflowFileReference } from "./staff-workflow-files-api";
import type { WorkflowMapCase } from "./staff-workflow-map";
import { WorkflowReferenceFiles } from "./workflow-reference-files";

type Props = {
  dutyId: string; fileApi: ReturnType<typeof createStaffWorkflowFilesApi>; sources: readonly Pick<WorkflowMapCase, "id" | "title" | "section" | "dueOn" | "assigneeName">[];
  initiallyOpen?: boolean; canAdd: boolean; locked: boolean; refresh: number; active: () => boolean;
  onChanged: () => void; onPending: (busy: boolean) => void;
};

export function DutySavedReferenceFiles(props: Props) {
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(0);
  const opener = useRef<HTMLButtonElement>(null);
  const editorId = useId();
  return <>
    <WorkflowReferenceFiles key={saved} mode="saved" dutyId={props.dutyId} fileApi={props.fileApi}
      refresh={props.refresh} disabled={props.locked} initiallyOpen={props.initiallyOpen || saved > 0} />
    {props.canAdd && <div className="shared-duty-add-references">
      <button type="button" ref={opener} aria-expanded={editing} aria-controls={editing ? editorId : undefined}
        disabled={props.locked} onClick={() => setEditing(open => !open)}>기존 자료 연결</button>
      {editing && <div id={editorId}><ReferencePicker {...props} onSaved={() => {
        setEditing(false);
        setSaved(count => count + 1);
        props.onChanged();
        requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
      }} /></div>}
    </div>}
  </>;
}

function ReferencePicker({ dutyId, fileApi, sources, locked, refresh, active, onPending, onSaved }: Props & { onSaved: () => void }) {
  const [sourceId, setSourceId] = useState("");
  const [selection, setSelection] = useState<WorkflowFileReference[]>([]);
  const [retry, setRetry] = useState(0);
  const [selecting, setSelecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const writing = useRef(false);
  const readExisting = useCallback(async () => new Set((await fileApi.listReferenceFiles(dutyId))
    .map(row => staffWorkflowOriginalKey(row.file))), [dutyId, fileApi]);
  const existing = useRead(readExisting, refresh + retry);
  const candidates = sources.filter(item => item.id !== dutyId);
  const source = candidates.find(item => item.id === sourceId);
  const sourceIds = new Set(candidates.map(item => item.id));
  const pending = selection.filter(ref => sourceIds.has(ref.sourceCaseId) && !existing?.value?.has(ref.sourceCaseId + "/" + ref.fileId));
  async function save() {
    if (writing.current || locked || selecting || !existing?.value || !pending.length || !active()) return;
    writing.current = true;
    setSaving(true); setError(""); onPending(true);
    try {
      await fileApi.addReferenceFiles(dutyId, pending);
      if (active()) onSaved();
    } catch (reason) {
      if (!active()) return;
      if (reason instanceof SharedDutyError && (reason.code === "access" || reason.reason === "referenceFiles")) {
        setSelection([]);
        setRetry(n => n + 1);
      }
      setError(reason instanceof Error ? reason.message : "기존 자료를 연결하지 못했습니다.");
    } finally {
      writing.current = false;
      setSaving(false); onPending(false);
    }
  }
  if (!existing?.value) return existing?.error
    ? <p role="alert">{existing.error} <button type="button" onClick={() => setRetry(n => n + 1)}>다시 조회</button></p>
    : <p role="status">연결된 자료를 확인하고 있습니다.</p>;
  if (!candidates.length) return <p>원본을 선택할 다른 업무가 없습니다.</p>;
  return <div className="shared-duty-reference-picker">
    <label>원본 업무<select value={source?.id ?? ""} disabled={locked || saving || selecting} onChange={event => setSourceId(event.target.value)}>
      <option value="">업무 선택</option>
      {candidates.map(item => <option key={item.id} value={item.id}>{[item.title, item.section, item.dueOn, item.assigneeName].filter(Boolean).join(" · ")}</option>)}
    </select></label>
    {source && <WorkflowReferenceFiles mode="picker" inline context={{ caseId: source.id, originalsOnly: true }} fileApi={fileApi}
      refresh={refresh + retry} alreadyLinked={existing.value} selection={pending} onSelect={setSelection} disabled={locked || saving}
      beginSelection={() => { setSelecting(true); return () => setSelecting(false); }} />}
    {error && <p role="alert">{error}</p>}
    {source && <button type="button" disabled={locked || saving || selecting || !pending.length} onClick={() => void save()}>
      {saving ? "연결 중" : pending.length ? `선택한 자료 ${pending.length}개 연결` : "선택한 자료 연결"}
    </button>}
  </div>;
}
