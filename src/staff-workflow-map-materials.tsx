import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { SharedDutyError } from "./shared-staff-duty-api";
import { staffWorkflowOriginalKey, type StaffWorkflowFile, type StageReference } from "./staff-workflow-files-api";
import type { WorkflowMapCase, WorkflowMapStage } from "./staff-workflow-map";
import { MaterialDiagram } from "./staff-workflow-material-diagram";
import { workflowStatusLabels } from "./staff-workflow-model";
import { ReceivedPreview, ReceivedStagePicker } from "./staff-workflow-received-picker";
import type { ReceivedServices } from "./staff-workflow-received-plan";
import { useSavedStageReferences } from "./staff-workflow-saved-references";

type Props = {
  services: ReceivedServices; record: WorkflowMapCase; stepKey?: string; category: string; reloadToken: number;
  active: () => boolean; locked: boolean; onPending: (pending: boolean) => void;
};
const canLink = (stage: WorkflowMapStage) => stage.status !== "skipped" && stage.status !== "not_applicable";

export function WorkMapMaterials({ services, record, stepKey, category, reloadToken, active, locked, onPending }: Props) {
  const refs = useSavedStageReferences(services.files, record.id, reloadToken, true);
  const [selected, select] = useState(stepKey);
  const [preview, setPreview] = useState<{ row: StageReference; opener: HTMLButtonElement }>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const writing = useRef(false);
  const live = useRef(true);
  const stages = useMemo(() => [...record.stages].sort((a,b) => a.position - b.position), [record.stages]);
  const destinations = useMemo(() => stages.filter(canLink).map(({key,title,dots}) => ({
    key, title, subtasks:dots, requirement:"optional" as const,
  })), [stages]);
  const target = stages.find(stage => stage.key === selected) ?? destinations[0];
  const editable = refs.data?.canEdit && record.canEdit && record.status === "open" && !record.workCompletedAt;
  const items = refs.data?.items ?? [];
  const existing = new Set(items.filter(row => row.stepKey === target?.key).map(row => staffWorkflowOriginalKey(row.file)));

  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  useEffect(() => {
    if (!refs.data) setPreview(undefined);
  }, [refs.data]);

  async function change(op: "link" | "unlink", file: StaffWorkflowFile, key: string) {
    if (!active() || locked || writing.current || !editable) return;
    const stage = stages.find(row => row.key === key);
    if (!stage) return;
    setMessage("");
    setError("");
    if (op === "link" && !canLink(stage)) {
      setError("건너뛴 단계에는 새 자료를 연결할 수 없습니다.");
      return;
    }
    const linked = items.some(row => row.stepKey === key && staffWorkflowOriginalKey(row.file) === staffWorkflowOriginalKey(file));
    if (linked === (op === "link")) {
      setMessage(linked ? "이미 이 단계에 연결한 자료입니다." : "이미 연결을 해제한 자료입니다.");
      return;
    }
    writing.current = true;
    onPending(true);
    try {
      const data = await services.files.stageReferences(record.id, {
        op, files: [{ stepKey:key, sourceCaseId:file.caseId, fileId:file.id }],
      });
      if (!live.current || !active()) return;
      // Never replace a newer permission refresh with an older write response.
      refs.setData(current => current === refs.data ? data : current);
      if (op === "link") select(key);
      setMessage(op === "link" ? stage.title + " 단계에 연결했습니다." : "연결을 해제했습니다. 원본은 유지됩니다.");
    } catch (reason) {
      if (!live.current || !active()) return;
      if (reason instanceof SharedDutyError && reason.code === "access") refs.reload();
      setError(reason instanceof Error ? reason.message : "자료 연결을 변경하지 못했습니다.");
    } finally {
      writing.current = false;
      onPending(false);
    }
  }

  function link(file: StaffWorkflowFile, key: string) {
    void change("link", file, key);
  }
  if (!refs.data && !refs.error) return null;
  if (!editable && !items.length && !refs.error && !error) return null;
  return <section className="swr-saved work-map-materials" aria-label="단계 참고 자료">
    <div className="swr-line">
      <strong>단계 참고 자료 {items.length}건</strong>
      {!editable && !refs.error && <small>읽기 전용</small>}
    </div>
    {refs.error && <div role="alert" className="swr-line">
      <span>{refs.error}</span>
      <button type="button" disabled={locked} onClick={refs.reload}>연결 자료 다시 조회</button>
    </div>}
    {editable && <div role="group" aria-label="자료를 연결할 단계" className="work-map-material-stages">
      {stages.map((stage, index) => <button key={stage.key} type="button" data-stage-target={stage.key}
        aria-pressed={stage.key === target?.key} disabled={locked || !canLink(stage)}
        onClick={() => { select(stage.key); setMessage(""); setError(""); }}>
        {index + 1}. {stage.title}{!canLink(stage) && " · " + workflowStatusLabels[stage.status]}
      </button>)}
    </div>}
    <MaterialDiagram rows={items} stages={stages} disabled={locked}
      open={(row, opener) => setPreview({row, opener})}
      remove={editable ? row => void change("unlink", row.file, row.stepKey) : undefined}
      connect={editable && destinations.length ? (row, key) => link(row.file, key) : undefined} />
    {error && <small role="alert">{error}</small>}
    {message && <small role="status" data-status-toast="">{message}</small>}
    {editable && target && destinations.some(step => step.key === target.key) &&
      <ReceivedStagePicker services={services} steps={destinations} target={target.key} select={select}
        title={record.title} category={category} existing={existing} disabled={locked}
        directLink={link} actions={[]} change={() => {}} />}
    {preview && refs.data && <Suspense fallback={<small role="status">원본 준비 중</small>}>
      <ReceivedPreview file={preview.row.file} readOnly disabled={locked}
        load={async () => new Uint8Array(await (await services.files.download(preview.row.file.caseId, preview.row.file)).arrayBuffer())}
        onAccessLost={() => {
          setPreview(undefined);
          setMessage("");
          setError("자료 열람 권한이 변경되었습니다.");
          refs.reload();
        }}
        onClose={() => {
          setPreview(undefined);
          requestAnimationFrame(() => preview.opener.focus({preventScroll:true}));
        }} />
    </Suspense>}
  </section>;
}
