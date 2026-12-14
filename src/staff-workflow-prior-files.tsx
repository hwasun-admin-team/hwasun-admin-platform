import { useEffect, useRef, useState, type ReactNode } from "react";
import { SharedDutyError } from "./shared-staff-duty-api";
import { staffWorkflowOriginalKey, type createStaffWorkflowFilesApi, type StaffWorkflowFile, type WorkflowFileReference } from "./staff-workflow-files-api";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import type { WorkflowDetails } from "./staff-workflow-model";
import { saveWorkflowFile } from "./staff-workflow-save-file";

type FilesApi = ReturnType<typeof createStaffWorkflowFilesApi>;
type Flow = ReturnType<typeof createStaffWorkflowApi>["flow"];
type Source = WorkflowDetails["case"];
type PriorFile = { file: StaffWorkflowFile; paths: string[]; reference: boolean };
export function referenceId(ref: WorkflowFileReference) { return ref.sourceCaseId + "/" + ref.fileId; }

// Collect only this case's materials, linked work and explicit references. A category
// query can include unrelated cases with the same step titles.
async function collectPriorFiles(source: Source, api: FilesApi, flow: Flow) {
  const [files, links, references, stageReferences] = await Promise.all([
    api.list(source.id), flow(source.id), api.listReferenceFiles(source.dutyId),
    api.stageReferences(source.id).catch(problem => {
      if (problem instanceof SharedDutyError && problem.code === "access") throw problem;
      return undefined;
    }),
  ]);
  const rows = new Map<string, PriorFile>();
  function add(file: StaffWorkflowFile, path: string, reference = false) {
    const key = staffWorkflowOriginalKey(file);
    const row = rows.get(key) ?? { file, paths: [], reference };
    if (!row.paths.includes(path)) row.paths.push(path);
    rows.set(key, row);
  }
  for (const file of files) {
    const step = source.steps.find(row => row.key === file.stepKey);
    const dot = step?.subtasks?.find(row => row.key === file.dotKey);
    add(file, [step?.title, dot?.title, file.originalCaseTitle].filter(Boolean).join(" › ") ||
      (file.kind === "final" ? "최종 증빙" : "업무 자료"));
  }
  for (const link of links.links) {
    if (link.caseId !== source.id) continue;
    for (const file of link.files) {
      if (file.caseId === link.sourceCaseId && file.kind === "material") add(file, link.stepTitle + " › " + link.title);
    }
  }
  for (const row of references) add(row.file, "참고 자료 · " + row.sourceTitle, true);
  for (const row of stageReferences?.items ?? []) {
    const stage = source.steps.find(step => step.key === row.stepKey);
    if (stage) add(row.file, stage.title + " › 참고 자료 · " + row.sourceTitle);
  }
  return { items: [...rows.values()], partial: !stageReferences };
}

export function PriorWorkflowFiles({ source, api, flow, selected, existing, change, children }: {
  source: Source; api: FilesApi; flow: Flow; selected: WorkflowFileReference[]; existing: WorkflowFileReference[];
  change: (next: WorkflowFileReference[]) => void; children: ReactNode;
}) {
  const [rows, setRows] = useState<PriorFile[]>();
  const [error, setError] = useState("");
  const [removed, setRemoved] = useState(false);
  const [partial, setPartial] = useState(false);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const update = useRef(change);
  update.current = change;
  function fail(problem: unknown) {
    if (problem instanceof SharedDutyError && problem.code === "access") {
      setRows(undefined);
      update.current([]);
    }
    setError(problem instanceof Error ? problem.message : "이전 업무의 자료를 확인하지 못했습니다.");
  }
  useEffect(() => {
    const seq = ++generation.current;
    setError(""); setRows(undefined); setBusy(false); setRemoved(false);
    setPartial(false);
    void collectPriorFiles(source, api, flow).then(({ items, partial }) => {
      if (generation.current !== seq) return;
      setPartial(partial);
      setRows(items);
    }).catch(problem => { if (generation.current === seq) fail(problem); });
    return () => { generation.current++; };
  }, [source, api, flow, retry]);
  async function download({ file, reference }: PriorFile) {
    const seq = generation.current;
    setBusy(true); setError("");
    try {
      const bytes = reference ? await api.downloadReference(source.dutyId, file) : await api.download(file.caseId, file);
      if (generation.current === seq) saveWorkflowFile(bytes, file.name);
    } catch (problem) { if (generation.current === seq) fail(problem); }
    finally { if (generation.current === seq) setBusy(false); }
  }
  const chosen = new Set(selected.map(referenceId));
  const manual = new Set(existing.map(referenceId));
  const count = new Set([...chosen, ...manual]).size;
  const options = rows?.filter(row => !manual.has(staffWorkflowOriginalKey(row.file))) ?? [];
  const all = options.map(({ file }) => ({ sourceCaseId: file.originalCaseId ?? file.caseId, fileId: file.originalFileId ?? file.id }));
  useEffect(() => {
    if (!rows || partial || !selected.length) return;
    const available = new Set(rows.map(row => staffWorkflowOriginalKey(row.file)));
    const retained = selected.filter(ref => available.has(referenceId(ref)));
    if (retained.length !== selected.length) {
      update.current(retained);
      setRemoved(true);
    }
  }, [rows, selected, partial]);
  return <section className="sw-prior-files" aria-label="이전 자료 연결">
    <div className="sw-composer-heading"><h4>참고 자료 연결</h4>
      <span role="status">{rows ? rows.length + "개 중 " : ""}{selected.length}개 선택</span></div>
    {!rows && !error && <p role="status">연결할 수 있는 자료를 확인하고 있습니다.</p>}
    {rows?.length === 0 && !partial && <p>이 업무에서 연결할 수 있는 자료가 없습니다.</p>}
    {partial && <p role="status">단계에 연결된 자료를 불러오지 못했습니다. <button type="button"
      onClick={() => setRetry(n => n + 1)}>단계 자료 다시 조회</button></p>}
    {!!rows?.length && <p>선택한 원본만 참고 자료로 연결합니다. 열람 권한은 그대로 유지됩니다.</p>}
    {error && <p role="alert">{error} <button type="button" onClick={() => setRetry(n => n + 1)}>다시 조회</button></p>}
    {removed && <p role="alert">이전 업무에서 더 이상 확인되지 않는 자료를 선택에서 제외했습니다.</p>}
    {!!rows?.length && <ul>{rows.map(row => {
      const file = row.file, id = staffWorkflowOriginalKey(file);
      const checked = chosen.has(id), linked = manual.has(id);
      return <li key={id}>
        <label><input type="checkbox" checked={checked || linked} disabled={linked || !checked && count >= 100}
          onChange={() => change(checked ? selected.filter(ref => referenceId(ref) !== id)
            : [...selected, { sourceCaseId: file.originalCaseId ?? file.caseId, fileId: file.originalFileId ?? file.id }])} />
          <span>{file.name}<small>{row.paths.join(" · ")}{linked && " · 메모·첨부에서 선택"}</small></span></label>
        <button type="button" disabled={busy} aria-label={file.name + " 원본 받기"} onClick={() => void download(row)}>원본 받기</button>
      </li>;
    })}</ul>}
    {(options.length > 1 || !!selected.length) && <div className="sw-composer-actions">
      {options.length > 1 && <button type="button" disabled={all.length + manual.size > 100} onClick={() => change(all)}>모두 연결</button>}
      {!!selected.length && <button type="button" onClick={() => change([])}>선택 해제</button>}
    </div>}
    {(count >= 100 || options.length + manual.size > 100) && <p role="status">참고 자료는 합계 100개까지 선택할 수 있습니다.</p>}
    {children}
  </section>;
}
