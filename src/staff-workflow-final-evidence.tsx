import { useMemo, useState } from "react";
import { WorkflowEvidenceBundleDownload } from "./staff-workflow-evidence-bundle-download";
import { staffWorkflowOriginalKey, type StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowFlowLink } from "./staff-workflow-flow";
import type { WorkflowCaseSummary, WorkflowDetails } from "./staff-workflow-model";

const time = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" });

export function WorkflowExpenditure({ entry, editable, disabled, onChange }: {
  entry: WorkflowCaseSummary; editable: boolean; disabled: boolean; onChange: (value: boolean | null) => void;
}) {
  const value = entry.expenditure == null ? "" : String(entry.expenditure);
  return <div className="workflow-expenditure">
    <label>최종업무 지출 여부
      {editable && !entry.purchaseLinked ? <select value={value} disabled={disabled} onChange={event => {
        const selected = event.currentTarget.value;
        onChange(selected === "" ? null : selected === "true");
      }}>
        <option value="">미지정</option><option value="true">지출 있음</option><option value="false">지출 없음</option>
      </select> : <strong>{value === "" ? "미지정" : value === "true" ? "지출 있음" : "지출 없음"}</strong>}
    </label>
    {entry.purchaseLinked && <small>구매 집행 연결됨</small>}
  </div>;
}

type EvidenceRow = { file: StaffWorkflowFile; origins: string[]; materialHint?: string };
export type EvidenceRequestDraft = { dotKey: string; note: string; material?: string };
type EvidenceGap = { dotKey: string; title: string; hint: string };

export function collectFinalEvidence(details: WorkflowDetails, files: readonly StaffWorkflowFile[] | null,
  links: readonly WorkflowFlowLink[]) {
  const entry = details.case;
  const originals = new Map<string, StaffWorkflowFile>();
  function addFile(rows: Map<string, EvidenceRow>, file: StaffWorkflowFile, origin: string, materialHint?: string) {
    const id = staffWorkflowOriginalKey(file);
    const row = rows.get(id);
    if (!row) rows.set(id, { file, origins: [origin], materialHint });
    else if (!row.origins.includes(origin)) row.origins.push(origin);
    if (!originals.has(id)) originals.set(id, file);
  }
  const own = (files ?? []).filter(file => file.caseId === entry.id);
  const completions = new Map<string, WorkflowDetails["history"][number]>();
  for (const event of details.history) {
    for (const key of event.completedDots ?? []) completions.set(event.stepKey + "/" + key, event);
    if (event.dotMove) {
      const { stepKey, dotKey, toStepKey, toDotKey } = event.dotMove;
      const previous = stepKey + "/" + dotKey;
      const next = toStepKey + "/" + toDotKey;
      const completed = completions.get(previous);
      completions.delete(previous);
      if (completed) completions.set(next, completed);
    }
  }
  const stages = entry.steps.map(step => {
    const rows = new Map<string, EvidenceRow>();
    const dots = step.subtasks ?? [];
    const ownStage = own.filter(file => file.stepKey === step.key);
    for (const file of ownStage) {
      const dot = dots.find(item => item.key === file.dotKey);
      addFile(rows, file, dot ? dot.title : "단계 자료", dot?.evidenceHint);
    }
    const stageLinks = links.filter(link => link.caseId === entry.id && link.stepKey === step.key);
    for (const link of stageLinks) {
      for (const file of link.files) {
        if (file.caseId === link.sourceCaseId && file.kind === "material") addFile(rows, file, link.title);
      }
    }
    const gaps: EvidenceGap[] = [];
    if (files !== null && step.status !== "skipped" && step.status !== "not_applicable") {
      for (const dot of dots) {
        const hint = dot.evidenceHint?.trim();
        if (hint && !ownStage.some(file => file.kind === "material" && file.dotKey === dot.key)) {
          gaps.push({ dotKey: dot.key, title: dot.title, hint });
        }
      }
    }
    const completed = dots.filter(dot => dot.done).flatMap(dot => {
      const event = completions.get(step.key + "/" + dot.key);
      return event ? [{ key: dot.key, title: dot.title, actor: event.actorName, at: event.recordedAt }] : [];
    });
    for (const link of stageLinks) {
      if (link.completedAt) completed.push({ key: "linked:" + link.id, title: link.title,
        actor: link.completedByName ?? "", at: link.completedAt });
    }
    const stageCompletion = step.status === "done" ? details.history.filter(event =>
      event.stepKey === step.key && event.resultingStatus === "done").at(-1) : undefined;
    return { key: step.key, title: step.title, rows: [...rows.values()], gaps, completed, stageCompletion };
  });
  const unassigned = new Map<string, EvidenceRow>();
  for (const file of own.filter(item => item.stepKey === null)) {
    addFile(unassigned, file, file.kind === "final" ? "확정 결과" : "회차 자료");
  }
  if (unassigned.size) stages.push({ key: "", title: "회차 공통 자료", rows: [...unassigned.values()], gaps: [], completed: [], stageCompletion: undefined });
  return { stages, originals: [...originals.values()], gapCount: stages.reduce((sum, stage) => sum + stage.gaps.length, 0) };
}

export function WorkflowFinalEvidence({ details, files, links, editable, disabled, active, download, openStage }: {
  details: WorkflowDetails; files: readonly StaffWorkflowFile[] | null; links: readonly WorkflowFlowLink[] | null;
  editable: boolean; disabled: boolean; active: () => boolean; download: (file: StaffWorkflowFile) => Promise<Blob>;
  openStage: (stepKey: string, request?: EvidenceRequestDraft) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const evidence = useMemo(() => collectFinalEvidence(details, files, links ?? []), [details, files, links]);
  const loaded = files !== null && links !== null;
  return <details className="workflow-final-evidence" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>최종업무 증빙 {loaded && <small>원본 {evidence.originals.length}건 · DOT 미첨부 {evidence.gapCount}건</small>}</summary>
    {expanded && <>
      {!loaded && <p role="status">파일과 연결 DOT의 조회가 끝나면 전체 제출 현황을 확인할 수 있습니다.</p>}
      <ol>{evidence.stages.map(stage => <li key={stage.key}>
        <div className="workflow-flow-line"><strong>{stage.title}</strong>{stage.key && <button type="button" disabled={disabled}
          aria-label={stage.title + " 단계 보기"} onClick={() => openStage(stage.key)}>단계 보기</button>}</div>
        {stage.stageCompletion && <small>단계 완료 · {stage.stageCompletion.actorName} · <time dateTime={stage.stageCompletion.recordedAt}>{time.format(new Date(stage.stageCompletion.recordedAt))}</time></small>}
        {stage.completed.map(dot => <small key={dot.key}>{dot.title} 완료{dot.actor && " · " + dot.actor} · <time dateTime={dot.at}>{time.format(new Date(dot.at))}</time></small>)}
        {stage.rows.map(({ file, origins, materialHint }) => <div key={staffWorkflowOriginalKey(file)} className="workflow-evidence-original">
          <span>{file.name}</span>{materialHint && <small>요청 자료 · {materialHint}</small>}<small>{origins.join(" · ")} · {file.uploaderName} · <time dateTime={file.uploadedAt}>{time.format(new Date(file.uploadedAt))}</time></small>
          {file.originalCaseTitle && <small>원본 업무 · {file.originalCaseTitle}</small>}
        </div>)}
        {stage.gaps.map(gap => <div key={gap.dotKey} className="workflow-evidence-gap">
          <strong>{gap.title} · 자료 미첨부</strong><span>{gap.hint}</span>
          {editable && <button type="button" disabled={disabled} aria-label={gap.title + " 자료 요청"}
            onClick={() => openStage(stage.key, { dotKey: gap.dotKey, material: gap.hint, note: gap.title + " · " + gap.hint })}>자료 요청</button>}
        </div>)}
        {loaded && !stage.rows.length && !stage.gaps.length && <small>연결된 원본이 없습니다.</small>}
      </li>)}</ol>
      {loaded && <WorkflowEvidenceBundleDownload title={details.case.title} files={evidence.originals}
        loadFile={download} active={active} />}
    </>}
  </details>;
}
