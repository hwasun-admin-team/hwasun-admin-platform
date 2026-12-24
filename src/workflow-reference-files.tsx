import { useEffect, useRef, useState } from "react";
import { SharedDutyError } from "./shared-staff-duty-api";
import { evidenceScopes } from "./staff-evidence-access";
import {
  staffWorkflowOriginalKey, workflowMaterialPageSize, type createStaffWorkflowFilesApi, type MapFileContext,
  type MapFileItem, type StaffWorkflowFile, type WorkflowFileReference,
} from "./staff-workflow-files-api";
import { saveWorkflowFile } from "./staff-workflow-save-file";
import evidenceGuideUrl from "./assets/evidence-review.html?url";
import "./shared-duty-disclosure.css";
import "./workflow-reference-files.css";

type FileApi = ReturnType<typeof createStaffWorkflowFilesApi>;
type FilePanel = { mode: "archive"; context: MapFileContext; onPending: (busy: boolean) => void }
  | { mode: "picker"; context: MapFileContext; selection: WorkflowFileReference[]; onSelect: (files: WorkflowFileReference[]) => void;
      beginSelection: () => () => void; inline?: boolean; alreadyLinked?: ReadonlySet<string>; reservedCount?: number }
  | { mode: "saved"; dutyId: string; initiallyOpen?: boolean };
type Props = { fileApi: FileApi; disabled?: boolean; refresh?: number } & FilePanel;
const date = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeZone: "Asia/Seoul" });
const referenceLimit = 100;
const original = (file: StaffWorkflowFile): WorkflowFileReference => ({
  sourceCaseId: file.originalCaseId ?? file.caseId, fileId: file.originalFileId ?? file.id,
});
const referenceKey = (ref: WorkflowFileReference) => ref.sourceCaseId + "/" + ref.fileId;

export function WorkflowReferenceFiles(props: Props) {
  const [open, setOpen] = useState(props.mode === "saved" && !!props.initiallyOpen);
  const title = props.mode === "saved" ? "연결된 참고 자료"
    : props.mode === "picker" ? "가져올 참고 자료" : "파일 보관함";
  const identity = props.mode === "saved" ? props.dutyId : JSON.stringify(props.context);
  const picked = props.mode === "picker" ? props.selection.length : 0;
  const disclosure = props.mode === "archive" ? "" : picked ? " duty-disclosure duty-disclosure-count" : " duty-disclosure";
  const list = <FileRows {...props} key={JSON.stringify([props.mode, identity, props.refresh])} />;
  if (props.mode === "picker" && props.inline) return list;
  return <details className={"workflow-reference-files" + disclosure} open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><span>{title}</span>{picked > 0 && <> <small>{picked}개 선택</small></>}</summary>
    {open && <>
      {list}
      {props.mode === "saved" && <a className="workflow-reference-guide"
        href={evidenceGuideUrl} target="_blank" rel="noopener">증빙 처리 흐름 보기</a>}
    </>}
  </details>;
}

function FileRows(props: Props) {
  const { fileApi, disabled } = props;
  const [rows, setRows] = useState<MapFileItem[]>([]);
  const [offset, setOffset] = useState(0);
  const [more, setMore] = useState(false);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const mounted = useRef(false);
  const action = useRef(false);
  // A new node, category, or duty remounts the list. Selecting a file leaves its query unchanged.
  const [source] = useState(() => props.mode === "saved" ? { dutyId: props.dutyId } : { context: props.context });
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    let current = true;
    setLoading(true); setError("");
    if (!offset) { setRows([]); setMore(false); }
    const read = source.context
      ? fileApi.listMapFiles(source.context, offset)
      : fileApi.listReferenceFiles(source.dutyId!).then(items => ({ items, hasMore: false }));
    void read.then(page => {
      if (!current) return;
      setRows(previous => [...new Map([...(offset ? previous : []), ...page.items]
        .map(row => [staffWorkflowOriginalKey(row.file), row])).values()]);
      setMore(page.hasMore);
    }).catch((err: unknown) => {
      if (!current) return;
      if (err instanceof SharedDutyError && err.code === "access") {
        setRows([]); setMore(false);
        if (props.mode === "picker") props.onSelect([]);
      }
      setError(err instanceof Error ? err.message : "파일 목록을 불러오지 못했습니다.");
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [source, fileApi, offset, reload]);

  async function run(operation: () => Promise<void>, modifying = false) {
    if (action.current || disabled || loading) return;
    action.current = true; setBusy(true); setError(""); setNotice("");
    if (modifying && props.mode === "archive") props.onPending(true);
    try { await operation(); }
    catch (err) {
      if (mounted.current) {
        if (err instanceof SharedDutyError && err.code === "access") {
          setRows([]); setMore(false);
          if (props.mode === "picker") props.onSelect([]);
        }
        setError(err instanceof Error ? err.message : "파일을 처리하지 못했습니다. 다시 시도해 주세요.");
      }
    } finally {
      if (modifying && props.mode === "archive") props.onPending(false);
      action.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  function download(file: StaffWorkflowFile) {
    void run(async () => {
      const blob = props.mode === "saved"
        ? await fileApi.downloadReference(props.dutyId, file)
        : await fileApi.downloadMapFile(props.context, file);
      if (mounted.current) saveWorkflowFile(blob, file.name);
    });
  }
  function toggleDefault(row: MapFileItem) {
    if (props.mode !== "archive") return;
    void run(async () => {
      await fileApi.setMapFileDefault(props.context, row.file, !row.isDefault);
      if (mounted.current) {
        setNotice(row.file.name + (row.isDefault ? " 기본 양식 지정을 해제했습니다." : " 파일을 기본 양식으로 지정했습니다."));
        setOffset(0); setReload(n => n + 1);
      }
    }, true);
  }
  function selectBatch(defaultsOnly: boolean) {
    if (props.mode !== "picker") return;
    void run(async () => {
      const finish = props.beginSelection();
      try {
        const sourceCaseId = "caseId" in props.context && props.context.originalsOnly ? props.context.caseId : undefined;
        const otherSources = sourceCaseId ? props.selection.filter(ref => ref.sourceCaseId !== sourceCaseId) : [];
        const files = new Map(otherSources.map(ref => [referenceKey(ref), ref]));
        let next = 0;
        let firstPage: { items: MapFileItem[]; hasMore: boolean } | undefined;
        do {
          const page = await fileApi.listMapFiles(props.context, next);
          if (!mounted.current) return;
          firstPage ??= page;
          for (const item of page.items) {
            const key = staffWorkflowOriginalKey(item.file);
            if ((!defaultsOnly || item.isDefault) && !props.alreadyLinked?.has(key)) files.set(key, original(item.file));
          }
          if (files.size + (props.reservedCount ?? 0) > referenceLimit) throw new Error("한 번에 100개까지 가져올 수 있습니다. 필요한 파일을 직접 선택해 주세요.");
          if (!page.hasMore || !page.items.length || (defaultsOnly && page.items.some(item => !item.isDefault))) break;
          next += workflowMaterialPageSize;
        } while (mounted.current);
        if (firstPage) {
          setOffset(0); setRows(firstPage.items); setMore(firstPage.hasMore);
        }
        props.onSelect([...files.values()]);
      } finally { finish(); }
    });
  }
  const selected = new Set(props.mode === "picker" ? props.selection.map(referenceKey) : []);
  const atLimit = props.mode === "picker" && selected.size + (props.reservedCount ?? 0) >= referenceLimit;
  const locked = disabled || loading || busy;
  return <div className="workflow-reference-content">
    {props.mode === "picker" && <p>이번 업무에서 참고할 원본을 선택하세요.</p>}
    {props.mode === "archive" && <p>같은 중분류에서 사용한 파일과 최근 사용 위치입니다.</p>}
    {props.mode === "picker" && (rows.length > 0 || selected.size > 0) && <div className="workflow-reference-actions">
      <button type="button" disabled={locked} onClick={() => selectBatch(true)}>기본 양식만 선택</button>
      <button type="button" disabled={locked} onClick={() => selectBatch(false)}>전체 선택</button>
      <button type="button" disabled={disabled || busy || !selected.size} onClick={() => props.onSelect([])}>선택 해제</button>
    </div>}
    {error && <p role="alert">{error} <button type="button" disabled={locked} onClick={() => {setOffset(0); setReload(n => n + 1);}}>다시 조회</button></p>}
    {(loading || busy && props.mode === "picker") && <p role="status">파일을 확인하는 중입니다.</p>}
    {!rows.length && !loading && !error && <p>{props.mode === "saved" ? "연결된 참고 자료가 없습니다."
      : "이 범위에서 열람할 수 있는 파일이 없습니다."}</p>}
    {!!rows.length && <ul>{rows.map(row => {
      const key = staffWorkflowOriginalKey(row.file);
      const path = [row.caseTitle, row.stepTitle, row.dotTitle].filter(Boolean).join(" › ");
      return <li key={key}>
        {props.mode === "picker" ? <label className="workflow-reference-choice">
          <input type="checkbox" checked={selected.has(key) || !!props.alreadyLinked?.has(key)}
            disabled={locked || props.alreadyLinked?.has(key) || !selected.has(key) && atLimit}
            onChange={event => props.onSelect(event.currentTarget.checked
              ? [...props.selection, original(row.file)] : props.selection.filter(ref => referenceKey(ref) !== key))} />
          <strong>{row.file.name}</strong>{props.alreadyLinked?.has(key) && <small>연결됨</small>}
        </label> : <strong>{row.file.name}</strong>}
        <span>{path}</span>
        {row.sourceTitle !== row.caseTitle && <span>원본 업무 · {row.sourceTitle}</span>}
        <small>{props.mode === "saved" && row.file.visibilityMode && `${evidenceScopes[row.file.visibilityMode]} · `}
          {row.isDefault && "기본 양식 · "}사용일 <time dateTime={row.usedAt}>{date.format(new Date(row.usedAt))}</time></small>
        <div className="workflow-reference-actions">
          <button type="button" disabled={locked} aria-label={row.file.name + " 원본 받기"} onClick={() => download(row.file)}>원본 받기</button>
          {props.mode === "archive" && row.canSetDefault && <button type="button" aria-pressed={row.isDefault} disabled={locked}
            onClick={() => toggleDefault(row)}>{row.isDefault ? "기본 양식 해제" : "기본 양식으로 지정"}</button>}
        </div>
      </li>;
    })}</ul>}
    {more && !error && <button type="button" disabled={locked} onClick={() => setOffset(n => n + workflowMaterialPageSize)}>파일 더 보기</button>}
    {atLimit && <p role="status">참고 자료는 100개까지 선택할 수 있습니다.</p>}
    {notice && <p role="status" data-status-toast="">{notice}</p>}
  </div>;
}
