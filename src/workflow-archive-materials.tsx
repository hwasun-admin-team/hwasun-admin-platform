import { CaseFiles } from "./workflow-stage-material-shelf";
import type { createStaffWorkflowFilesApi, StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowStep } from "./staff-workflow-model";

type Dependencies = {
  fileApi: ReturnType<typeof createStaffWorkflowFilesApi>;
  download: (file: StaffWorkflowFile) => void;
  busy: boolean;
};

export function WorkflowArchiveMaterials({ files, steps, ...dependencies }: Dependencies & {
  files: StaffWorkflowFile[];
  steps: readonly WorkflowStep[];
}) {
  const byStage = new Map<string | null, StaffWorkflowFile[]>();
  for (const file of files) {
    const list = byStage.get(file.stepKey);
    if (list) list.push(file);
    else byStage.set(file.stepKey, [file]);
  }
  const byKey = new Map(steps.map(step => [step.key, step]));
  const keys = [null, ...byKey.keys(), ...Array.from(byStage.keys()).filter(key => key !== null && !byKey.has(key))];
  return <div className="workflow-archive-materials">
    {keys.map(key => {
      const entries = byStage.get(key);
      if (!entries?.length) return null;
      const step = key === null ? undefined : byKey.get(key);
      const heading = key === null ? "업무 공통 자료" : step?.title ?? "이전 단계 자료";
      const dots = entries.filter(file => file.dotKey).length;
      return <details key={key === null ? "duty" : "step:" + key} className="duty-disclosure">
        <summary><strong>{key !== null && "단계 자료 · "}{heading}</strong>
          <small>{entries.length}건{dots > 0 && ` · 점 업무 ${dots}건`}</small></summary>
        <CaseFiles {...dependencies} files={entries}
          location={file => file.dotKey
            ? "점 업무 · " + (step?.subtasks?.find(item => item.key === file.dotKey)?.title ?? "이전 점 업무")
            : key === null ? "" : "단계 공통 자료"} />
      </details>;
    })}
  </div>;
}
