import { workflowIdLabel } from "./workflow-id-label";
import { useState, type Ref } from "react";
import { createDutySearch } from "./shared-duty-search";
import { EvidenceAccessControl } from "./staff-evidence-access-control";
import { DotFileRename } from "./workflow-dot-files";
import { staffWorkflowOriginalKey, type createStaffWorkflowFilesApi, type StaffWorkflowFile } from "./staff-workflow-files-api";
import type { StageMaterial } from "./workflow-stage-materials";
import "./workflow-stage-material-shelf.css";

type FilesApi = ReturnType<typeof createStaffWorkflowFilesApi>;
const fileTime = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" });

export function CaseFiles({ fileApi, files, busy, download, unlink, unlinkLocked, rename, location, heading, selection, focusTarget }: {
  selection?: { keys: ReadonlySet<string>; toggle: (file: StaffWorkflowFile) => void; disabled: boolean };
  fileApi: FilesApi;
  location?: (file: StaffWorkflowFile) => string;
  heading?: string;
  files: StaffWorkflowFile[];
  busy: boolean;
  download?: (file: StaffWorkflowFile) => void;
  unlink?: (file: StaffWorkflowFile) => void;
  unlinkLocked?: boolean;
  rename?: (file: StaffWorkflowFile, name: string) => Promise<boolean>;
  focusTarget?: { id: string; ref: Ref<HTMLButtonElement> };
}) {
  if (!files.length) return null;
  const list = <ul className="workflow-files">
    {files.map(file => {
      const origin = location?.(file);
      return <li key={file.id} data-can-unlink={!!(unlink && file.originalFileId) || undefined}>
      <div>{selection ? <label className="workflow-shelf-file-choice">
        <input type="checkbox" aria-label={file.name + " 선택"} checked={selection.keys.has(staffWorkflowOriginalKey(file))}
          disabled={busy || selection.disabled} onChange={() => selection.toggle(file)} /><strong>{file.name}</strong>
      </label> : <strong>{file.name}</strong>}
        {origin && <small>{origin}</small>}
        {file.ancestry && <small className="workflow-file-origin">수정 {file.ancestry.edition}판 · 이전 파일 {file.ancestry.parentName}
          {" · "}{workflowIdLabel(file.ancestry.parentCaseId)}/{workflowIdLabel(file.ancestry.parentFileId)} · {file.ancestry.reason}</small>}
        {file.isResponseOriginal && <small>요청 답변 자료</small>}
        {file.originalFileId && <small className="workflow-file-origin">연결 자료{file.originalCaseTitle && " · " + file.originalCaseTitle}</small>}
        <span>{file.uploaderName} · <time dateTime={file.uploadedAt}>{fileTime.format(new Date(file.uploadedAt))}</time></span>
      </div>
      <div className="workflow-file-actions">
        {rename && file.canRename === true && file.kind === "material" && file.dotKey && !file.originalFileId &&
          <DotFileRename key={file.name} file={file} busy={busy} locked={busy || !!unlinkLocked} onRename={rename} />}
        <EvidenceAccessControl api={fileApi.access} source="workflow" parentId={file.originalCaseId ?? file.caseId}
          fileId={file.originalFileId ?? file.id} fileName={file.name} file={file} disabled={busy} />
        <button ref={focusTarget?.id === file.id ? focusTarget.ref : undefined} type="button" disabled={busy || !download}
          aria-label={file.name + " 다운로드"} onClick={() => download?.(file)}>다운로드</button>
        {file.originalFileId && unlink && <button type="button" disabled={busy || unlinkLocked}
          aria-label={file.name + " 이 DOT에서 연결 해제"} onClick={() => unlink(file)}>연결 해제</button>}
      </div>
    </li>; })}
  </ul>;
  return heading ? <section className="workflow-stage-files" aria-label={heading}>
    <strong>{heading} · {files.length}건</strong>{list}
  </section> : list;
}

export function StageMaterialShelf({ fileApi, materials, busy, keepDraft, linksKnown, download }: {
  fileApi: FilesApi; materials: StageMaterial[]; busy: boolean; keepDraft: boolean; linksKnown: boolean;
  download: (files: StaffWorkflowFile[], source: string, progress?: (count: number) => void) => Promise<void>;
}) {
  const [source, setSource] = useState("");
  const [query, setQuery] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [keys, setKeys] = useState(new Set<string>());
  const [completed, setCompleted] = useState<number | null>(null);
  const sources = new Map(materials.flatMap(row => row.sources.map(item => [item.key, item.label] as const)));

  const search = createDutySearch(query);
  const groups = new Map<string, StageMaterial[]>();
  const visible: StaffWorkflowFile[] = [];
  const totals = { stage: 0, dot: 0, link: 0 };
  const labels = { stage: "단계 공통", dot: "점 업무", link: "연결 업무" } as const;
  const types = ["stage", "dot", "link"] as const;
  for (const row of materials) {
    for (const type of types) {
      if (row.sources.some(item => item.key === type || item.key.startsWith(type + ":"))) totals[type]++;
    }
    const location = source ? row.sources.find(item => item.key === source) : row.sources[0];
    if (!location || search && !search(location.file.name, ...row.sources.map(item => item.label))) continue;
    const group = groups.get(location.key) ?? [];
    group.push({ ...row, file: location.file });
    groups.set(location.key, group);
    visible.push(location.file);
  }
  const picked = visible.filter(file => keys.has(staffWorkflowOriginalKey(file)));
  function toggle(file: StaffWorkflowFile) {
    const key = staffWorkflowOriginalKey(file);
    setKeys(previous => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }
  async function receive() {
    setCompleted(0);
    try { await download(picked, source, setCompleted); }
    finally { setCompleted(null); }
  }
  const controlsLocked = busy || keepDraft;
  return <>
    <div className="workflow-shelf-overview">
      <strong>{materials.length ? `원본 ${materials.length}개` : linksKnown ? "등록된 자료가 없습니다." : "단계 자료 확인 중"}</strong>
      <span>{types.filter(type => totals[type]).map(type => labels[type] + " " + totals[type]).join(" · ")}</span>
    </div>
    {!linksKnown && <small role="status">연결 업무 자료를 아직 확인하지 못했습니다.</small>}
    {materials.length > 0 && <>
      <div className="workflow-shelf-filters">
        <input type="search" aria-label="자료명 또는 업무명 검색" placeholder="자료명 또는 업무명 검색" value={query} disabled={controlsLocked}
          onChange={event => { setQuery(event.target.value); setKeys(new Set()); }} />
        {(sources.size > 1 || source) && <label className="workflow-stage-material-filter">자료 위치
          <select value={source} disabled={controlsLocked} onChange={event => { setSource(event.target.value); setKeys(new Set()); }}>
            <option value="">전체</option>
            {source && !sources.has(source) && <option value={source} disabled>조회할 수 없는 위치</option>}
            {[...sources].map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>}
      </div>
      <div className="workflow-shelf-selection">
        <button type="button" aria-pressed={choosing} disabled={controlsLocked} onClick={() => { setChoosing(!choosing); setKeys(new Set()); }}>
          {choosing ? "선택 종료" : "자료 선택"}</button>
        {choosing && <>
          <button type="button" disabled={controlsLocked || !visible.length}
            onClick={() => setKeys(picked.length === visible.length ? new Set() : new Set(visible.map(staffWorkflowOriginalKey)))}>
            {picked.length === visible.length && visible.length > 0 ? "선택 해제" : "결과 전체 선택"}</button>
          <button type="button" disabled={controlsLocked || !picked.length} onClick={() => void receive()}>
            선택 {picked.length}개 {picked.length > 1 ? "ZIP 받기" : "받기"}</button>
        </>}
        {completed !== null && <small role="status">자료 확인 중 · {completed}/{picked.length}</small>}
      </div>
      {!visible.length && <p role="status">일치하는 자료가 없습니다.</p>}
    </>}
    {[...groups].map(([key, rows]) => <CaseFiles fileApi={fileApi} key={key} heading={sources.get(key)} files={rows.map(row => row.file)}
      busy={busy} download={keepDraft ? undefined : file => void download([file], source)}
      selection={choosing ? { keys, toggle, disabled: controlsLocked } : undefined}
      location={file => rows.find(row => row.file === file)?.sources.filter(item => item.key !== key).map(item => item.label).join(" · ") ?? ""} />)}
  </>;
}
