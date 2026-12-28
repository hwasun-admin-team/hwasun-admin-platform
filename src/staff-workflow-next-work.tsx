import { useState } from "react";
import { atDot, usePendingRows, type PendingRows } from "./dot-material-status";
import { materialHint, materialPerDay, needsNewMaterial } from "./duty-material-reminder";
import { useResultNotice } from "./status-toast-view";
import "./staff-workflow-next-work.css";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowFlowLink } from "./staff-workflow-flow";
import type { WorkflowDetails } from "./staff-workflow-model";

type Entry = WorkflowDetails["case"];
type MaterialCount = {total: number; direct: boolean};
type DraftAction = { stepKey: string; dotKey: string | null; type: "perform_dot" | "review_material" | "review_stage" };

type DraftDot = {
  source: "timeline" | "calendar";
  dotKey: string;
  important: boolean | null;
  done: boolean;
  hasMaterialGuidance: boolean | null;
  materialPending?: boolean;
  linkedMaterialCount: number | null;
  title?: string;
  materialGuidance?: string;
  linkId?: string;
  dutyId?: string;
  childIndex?: number | null;
  occurrenceOn?: string | null;
};

export function buildNextWorkDraft(entry: Entry, files: readonly StaffWorkflowFile[] | null, includeLabels: boolean,
  links: readonly WorkflowFlowLink[] = [], pending?: PendingRows) {
  const counts = new Map<string, Map<string, MaterialCount>>();
  for (const file of files ?? []) {
    if (file.caseId !== entry.id || file.kind !== "material" || !file.stepKey || !file.dotKey) continue;
    const stage = counts.get(file.stepKey) ?? new Map<string, MaterialCount>();
    const prev = stage.get(file.dotKey);
    stage.set(file.dotKey, {total:(prev?.total ?? 0) + 1, direct: !!prev?.direct || !file.originalFileId});
    counts.set(file.stepKey, stage);
  }
  const linkedDots = new Map<string, DraftDot[]>();
  for (const link of links) {
    if (link.caseId !== entry.id) continue;
    const dots = linkedDots.get(link.stepKey) ?? [];
    dots.push({ source: "calendar", dotKey: "record:" + link.id, linkId: link.id,
      dutyId: link.dutyId, childIndex: link.childIndex, occurrenceOn: link.occurrenceOn,
      important: null, done: link.completedAt !== null, hasMaterialGuidance: null, linkedMaterialCount: link.files.length,
      ...(includeLabels ? { title: link.title } : {}),
    });
    linkedDots.set(link.stepKey, dots);
  }
  const stages = entry.steps.map(step => ({
    stepKey: step.key, status: step.status, requirement: step.requirement,
    ...(includeLabels ? { title: step.title } : {}),
    dots: [...(step.subtasks ?? []).map((dot): DraftDot => ({
      source: "timeline", dotKey: dot.key, important: dot.important, done: dot.done, hasMaterialGuidance: !!dot.evidenceHint?.trim(),
      linkedMaterialCount: files === null ? null : counts.get(step.key)?.get(dot.key)?.total ?? 0,
      ...(files && needsNewMaterial(dot.evidenceHint) && {
        materialPending: !!atDot(pending, entry.id, step.key, dot.key)?.some(row=>!row.status) ||
          !(pending && materialPerDay(dot.evidenceHint)) && !counts.get(step.key)?.get(dot.key)?.direct
      }),
      ...(includeLabels ? { title: dot.title, materialGuidance: materialHint(dot.evidenceHint) } : {}),
    })), ...(linkedDots.get(step.key) ?? [])],
  }));
  const inScope = stages.filter(step => step.status !== "skipped" && step.status !== "not_applicable");
  const gaps = inScope.flatMap(step => step.dots
    .filter(dot => dot.materialPending ?? (dot.hasMaterialGuidance && dot.linkedMaterialCount === 0))
    .map(dot => ({ stepKey: step.stepKey, dotKey: dot.dotKey })));
  let next: DraftAction | null = null;
  if (entry.status === "open") {
    const ongoing = inScope.filter(step => step.status === "active" || step.status === "waiting");
    const stage = ongoing[0] ?? inScope.find(step => step.status === "pending");
    if (stage) {
      const todo = stage.dots.filter(dot => !dot.done);
      const dot = todo.find(item => item.important) ?? todo[0];
      const gap = gaps.find(item => item.stepKey === stage.stepKey);
      if (dot) next = { type: "perform_dot", stepKey: stage.stepKey, dotKey: dot.dotKey };
      else if (gap) next = { type: "review_material", ...gap };
      else next = { type: "review_stage", stepKey: stage.stepKey, dotKey: null };
    } else if (gaps[0]) next = { type: "review_material", ...gaps[0] };
    else {
      const unchecked = inScope.find(step => step.dots.some(dot => !dot.done));
      if (unchecked) next = { type: "review_stage", stepKey: unchecked.stepKey, dotKey: null };
    }
  }
  return {
    format: "hwasun.workflow-next-work.v1", caseId: entry.id, dutyId: entry.dutyId,
    revision: entry.revision, caseStatus: entry.status, basisVersion: entry.basisVersion,
    ...(includeLabels ? { title: entry.title } : {}),
    next, materialCountsAvailable: files !== null, materialReview: gaps, stages,
  };
}

type Draft = ReturnType<typeof buildNextWorkDraft>;

function draftSummary(draft: Draft) {
  if (!draft.next) return draft.caseStatus === "closed" ? "증빙 정리를 마친 회차입니다." : "남은 단계가 없습니다. 회차 마무리를 확인하세요.";
  const action = draft.next;
  const stage = draft.stages.find(item => item.stepKey === action.stepKey)!;
  const dot = stage.dots.find(item => item.dotKey === action.dotKey);
  const stageName = stage.title || stage.stepKey;
  const dotName = dot?.title || dot?.dotKey;
  if (action.type === "review_stage") return stageName + " · 단계 진행 상태 확인";
  return stageName + " · " + dotName + (action.type === "review_material" ? " · 연결할 자료 확인" : " · 점 업무 진행");
}

function nextWorkText(draft: Draft) {
  const lines = ["다음 작업 초안", draft.title ?? "업무 " + draft.caseId, "회차 " + draft.caseId + " · " + draft.revision + "판", draftSummary(draft)];
  for (const step of draft.stages) {
    const relevantDots = step.dots.filter(dot => draft.next?.stepKey === step.stepKey && draft.next.dotKey === dot.dotKey ||
      draft.materialReview.some(gap => gap.stepKey === step.stepKey && gap.dotKey === dot.dotKey));
    for (const dot of relevantDots) {
      const evidence = dot.linkedMaterialCount === null ? "자료 조회 전" : "연결 자료 " + dot.linkedMaterialCount + "건";
      lines.push([step.title || step.stepKey, dot.title || dot.dotKey, evidence, dot.materialPending && "자료 등록 필요",
        dot.materialGuidance || (dot.hasMaterialGuidance && !dot.materialPending ? "자료 안내 있음" : "")].filter(Boolean).join(" · "));
    }
  }
  return lines.join("\n");
}

export function StaffWorkflowNextWork({ entry, links, files, active, disabled = false, onOpenStep }: {
  entry: Entry; links: readonly WorkflowFlowLink[]; files: readonly StaffWorkflowFile[] | null; active: () => boolean;
  disabled?: boolean; onOpenStep?: (key: string, dotKey?: string) => void;
}) {
  const [includeLabels, setIncludeLabels] = useState(false);
  const [message, setMessage, toastMode] = useResultNotice();
  const pending = usePendingRows();
  const draft = buildNextWorkDraft(entry, files, true, links, pending);
  const next = draft.next;
  const nextStage = entry.steps.find(step => step.key === next?.stepKey);
  const nextDot = nextStage?.subtasks?.find(dot => dot.key === next?.dotKey);
  const actionLabel = nextDot ? (next?.type === "review_material" ? "자료를 확인할 점 업무로 이동" : "다음 점 업무로 이동") : "해당 단계 보기";
  const preview = includeLabels ? draft : buildNextWorkDraft(entry, files, false, links, pending);
  const available = () => !disabled && active();
  async function copyDraft() {
    if (!available()) return;
    try {
      await navigator.clipboard.writeText(nextWorkText(preview));
      if (available()) setMessage("다음 작업 초안을 복사했습니다.", true);
    } catch {
      if (available()) setMessage("클립보드를 사용할 수 없습니다. JSON 파일로 받을 수 있습니다.");
    }
  }
  function downloadDraft() {
    if (!available()) return;
    const blob = new Blob([JSON.stringify(preview, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "다음-작업-초안.json";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage("다음 작업 초안을 JSON으로 내보냈습니다.", true);
  }
  return <details className="workflow-next-work">
    <summary>다음 작업 초안</summary>
    <p><strong>{draftSummary(draft)}</strong></p>
    {materialHint(nextDot?.evidenceHint) && <p>자료 안내 · {materialHint(nextDot?.evidenceHint)}</p>}
    {files === null && <p>연결 자료를 아직 확인할 수 없습니다.</p>}
    {draft.materialReview.length > 0 && <p>파일 연결을 확인할 점 업무 {draft.materialReview.length}건</p>}
    {onOpenStep && next && <button type="button" className="workflow-primary" disabled={disabled}
      onClick={() => { if (available()) onOpenStep(next.stepKey, nextDot?.key); }}>{actionLabel}</button>}
    <details className="workflow-next-export">
      <summary>초안 내보내기</summary>
      <fieldset aria-label="초안 내보내기 설정" disabled={disabled}>
        <label><input type="checkbox" checked={includeLabels} onChange={event => { setIncludeLabels(event.currentTarget.checked); setMessage(""); }} />업무명·단계명·점 업무명·자료 안내 포함</label>
        <div className="workflow-controls">
          <button type="button" onClick={() => void copyDraft()}>다음 작업 복사</button>
          <button type="button" onClick={downloadDraft}>JSON 받기</button>
        </div>
      </fieldset>
    </details>
    {message && <p role="status" data-status-toast={toastMode}>{message}</p>}
  </details>;
}
