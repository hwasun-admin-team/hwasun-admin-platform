import { workflowIdLabel } from "./workflow-id-label";
import { useEffect, useRef, useState } from "react";
import {
  staffWorkflowOriginalKey, workflowMaterialPageSize, type createStaffWorkflowFilesApi, type StaffWorkflowFile,
  type WorkflowMaterialItem, type WorkflowMaterialQuery,
} from "./staff-workflow-files-api";
import { WorkflowFilePicker } from "./staff-workflow-file-picker";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { SharedDutyError } from "./shared-staff-duty-api";
import { saveWorkflowFile } from "./staff-workflow-save-file";
import "./staff-workflow-material-library.css";

type FileApi = Pick<ReturnType<typeof createStaffWorkflowFilesApi>, "searchMaterials" | "download">;
export type MaterialRevisionAction = (source: StaffWorkflowFile, file: File, reason: string, requestId: string) => Promise<boolean>;
type Props = {
  onRevise?: MaterialRevisionAction;
  fileApi: FileApi;
  sections?: readonly string[];
  initialQuery?: string;
  sourceSearch?: {query: string; choose: (item: WorkflowMaterialItem) => void};
  dotTitle?: string;
  dotKey?: string;
  linkedFileKeys?: ReadonlySet<string>;
  onLink?: (file: StaffWorkflowFile) => Promise<void | boolean>;
  onOpenOriginal?: (file: StaffWorkflowFile, opener: HTMLButtonElement) => void;
  disabled?: boolean;
  reloadToken?: number;
};
type SearchResult = { api: FileApi; key: string; items: WorkflowMaterialItem[]; hasMore: boolean; sections: string[] };
const dateFormat = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeZone: "Asia/Seoul" });

export function WorkflowMaterialLibrary({ fileApi, sections = [], initialQuery, sourceSearch, dotTitle, dotKey, linkedFileKeys, onLink, onOpenOriginal,
  disabled = false, reloadToken = 0, onRevise }: Props) {
  const [localQuery, setQuery] = useState(initialQuery ?? "");
  const query = sourceSearch?.query ?? localQuery;
  const [section, setSection] = useState("");
  const [sameDotOnly, setSameDotOnly] = useState(true);
  const [cursor, setCursor] = useState<{ key: string; offset: number }>();
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<SearchResult>();
  const [problem, setProblem] = useState<{ key: string; message: string }>();
  const [waiting, setWaiting] = useState(true);
  const [operation, setOperation] = useState("");
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<{ key:string; file?:File; reason:string; requestId:string; uncertain?:boolean }>();
  const action = useRef(false);
  const mounted = useRef(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const title = sameDotOnly ? dotTitle : undefined;
  const key = JSON.stringify([query.trim(), section, title, title && dotKey, reloadToken]);
  const offset = cursor?.key === key ? cursor.offset : 0;
  const current = result?.key === key && result.api === fileApi ? result : undefined;
  const parent = draft && current?.items.find(item => item.canRevise && staffWorkflowOriginalKey(item.file) === draft.key)?.file;
  const editing = !!draft && !!parent;
  useCalendarDrawerDraft({dirty:!!draft, busy:!!operation && !!draft, label:"수정본 등록",
    saveHint:"수정본을 확인하고 확정하거나 취소해 주세요.", discard:() => setDraft(undefined)});
  const searchError = problem?.key === key ? problem.message : "";
  const visibleSections = [...new Set([...sections, ...(current?.sections ?? []), section].filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "ko"));

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // A different window may revoke a source or change its visibility.
  // Rebuild the allowed list on return instead of merging stale pages.
  useEffect(() => {
    const check = () => {
      if (document.visibilityState !== "visible" || action.current) return;
      setResult(undefined);
      setCursor(undefined);
      setWaiting(true);
      setRetry(value=>value+1);
    };
    document.addEventListener("visibilitychange",check);
    return ()=>document.removeEventListener("visibilitychange",check);
  },[]);
  useEffect(() => {
    let live = true;
    setWaiting(true);
    setProblem(undefined);
    const timer = window.setTimeout(() => {
      const filters: WorkflowMaterialQuery = {
        query: query.trim() || undefined, section: section || undefined,
        dotTitle: title, dotKey: title ? dotKey : undefined, offset,
      };
      void fileApi.searchMaterials(filters).then(page => {
        if (!live) return;
        const matching = title ? page.items.filter(item => item.sameDot) : page.items;
        setResult(previous => {
          const earlier = offset && previous?.api === fileApi && previous.key === key ? previous.items : [];
          const unique = new Map([...earlier, ...matching].map(item => [staffWorkflowOriginalKey(item.file), item]));
          return { api: fileApi, key, items: [...unique.values()], sections: page.sections,
            hasMore: page.hasMore && matching.length === page.items.length };
        });
      }).catch((error: unknown) => {
        if (live) {
          if (!offset || (error instanceof SharedDutyError && error.code === "access")) setResult(undefined);
          if (error instanceof SharedDutyError && error.code === "access") { setDraft(undefined); setNotice(""); }
          setProblem({ key, message: error instanceof Error ? error.message : "자료 목록을 불러올 수 없습니다." });
        }
      }).finally(() => { if (live) setWaiting(false); });
    }, query ? 200 : 0);
    return () => { live = false; window.clearTimeout(timer); };
  }, [fileApi, query, section, title, dotKey, offset, key, retry]);

  async function act(file: StaffWorkflowFile, link: boolean) {
    if (action.current || disabled || draft) return;
    action.current = true;
    setOperation(staffWorkflowOriginalKey(file));
    setNotice("");
    setFailed(false);
    try {
      if (link) {
        if (onLink && await onLink(file) !== false && mounted.current) setNotice("원본을 이 점 업무에 참조로 연결했습니다. 파일과 열람 범위는 그대로입니다.");
      } else {
        const original = await fileApi.download(file.caseId, file);
        if (mounted.current) saveWorkflowFile(original, file.name);
      }
    } catch (error) {
      if (mounted.current) {
        if (error instanceof SharedDutyError && error.code === "access") {
          setResult(undefined);
          setCursor(undefined);
          setRetry(value=>value+1);
        }
        setFailed(true);
        setNotice(error instanceof Error ? error.message : "자료를 처리할 수 없습니다. 다시 시도해 주세요.");
      }
    } finally {
      action.current = false;
      if (mounted.current) setOperation("");
    }
  }

  async function confirmRevision() {
    if (!draft?.file || !parent || !draft.reason.trim() || action.current || !onRevise || waiting) return;
    action.current = true;
    setOperation(draft.key);
    setNotice("");
    setFailed(false);
    try {
      if (await onRevise(parent,draft.file,draft.reason.trim(),draft.requestId) && mounted.current) {
        setDraft(undefined);
        setNotice("이번 회차에 새 파일로 등록했습니다. 원본은 그대로 유지했습니다.");
      }
    } catch (error) {
      if (mounted.current) {
        const access = error instanceof SharedDutyError && error.code === "access";
        const uncertain = !(error instanceof SharedDutyError) || error.code === "unavailable";
        if (access) { setDraft(undefined); setResult(undefined); setCursor(undefined); setRetry(value=>value+1); }
        else if (uncertain) setDraft({...draft,uncertain:true});
        else setDraft({...draft,requestId:crypto.randomUUID(),uncertain:false});
        setFailed(true);
        setNotice(error instanceof Error ? error.message : "등록 결과를 다시 확인해 주세요.");
      }
    } finally {
      action.current = false;
      if (mounted.current) setOperation("");
    }
  }

  const groups = new Map<string, WorkflowMaterialItem[]>();
  for (const item of current?.items ?? []) {
    const rows = groups.get(item.section);
    if (rows) rows.push(item);
    else groups.set(item.section, [item]);
  }

  function clearFilters() {
    if (draft) return;
    setQuery("");
    setSection("");
    setCursor(undefined);
    searchInput.current?.focus();
  }

  return <section className="workflow-material-library" aria-label={dotTitle ? "지난 제출 자료 찾기" : "분류별 제출 자료"}>
    {onLink && <p>원본 참조는 열람 범위를 그대로 유지합니다. {onRevise && "권한이 있는 원본은 수정 후 이번 점 업무에 새 파일로 등록할 수 있습니다."}</p>}
    {dotTitle && <div className="workflow-tabs" role="group" aria-label="자료 범위">
      {[true, false].map(same => <button key={String(same)} type="button" disabled={!!draft} aria-pressed={sameDotOnly === same}
        onClick={() => { setSameDotOnly(same); setCursor(undefined); }}>{same ? "같은 DOT" : "전체 자료"}</button>)}
    </div>}
    <div className="workflow-material-filters">
      <label>업무 분류<select disabled={!!draft} value={section} onChange={event => { setSection(event.currentTarget.value); setCursor(undefined); }}>
        <option value="">모든 분류</option>
        {visibleSections.map(label => <option key={label} value={label}>{label}</option>)}
      </select></label>
      {!sourceSearch && <label>자료 검색<input ref={searchInput} disabled={!!draft} autoFocus={initialQuery !== undefined} type="search" value={query} placeholder="파일명·업무명·단계·점 업무" maxLength={200}
        onChange={event => { setQuery(event.currentTarget.value); setCursor(undefined); }} /></label>}
    </div>
    <div className="workflow-material-results">
      {!waiting && !searchError && !!current?.items.length && <p role="status">
        {current.hasMore ? "현재 표시 " : "제출 자료 "}{current.items.length}건
      </p>}
      {(!sourceSearch && !!query || !!section) && <button type="button" disabled={disabled || !!operation || !!draft} onClick={clearFilters}>{sourceSearch ? "분류 초기화" : "검색 조건 초기화"}</button>}
    </div>
    {searchError && <div><p role="alert">{searchError}</p><button type="button"
      onClick={() => setRetry(count => count + 1)}>다시 조회</button></div>}
    {waiting && <p role="status">제출 자료를 찾는 중입니다.</p>}
    {!waiting && !searchError && current && !current.items.length && <p role="status">{query || section
      ? "조건에 맞는 제출 자료가 없습니다." : title ? "이 DOT에서 사용한 자료가 없습니다. 전체 자료에서 찾을 수 있습니다."
        : "열람할 수 있는 제출 자료가 없습니다."}</p>}
    {draft && !editing && !waiting && !operation && <div><p role="alert">원본의 열람 범위 또는 자료 목록이 바뀌었습니다. 원본을 다시 선택해 주세요.</p>
      <button type="button" onClick={() => setDraft(undefined)}>수정본 선택 취소</button></div>}
    {[...groups].map(([group, items]) => <div className="workflow-material-section" key={group}>
      <h4>{group}</h4>
      <ul>{items.map(item => {
        const { file, caseTitle, originalCaseTitle, stepTitle, dotTitle: matchedDot, contextCaseId, locationCount, canRevise, hasNewer } = item;
        return <li key={staffWorkflowOriginalKey(file)}>
          <div className="workflow-material-info">
            <strong>{file.name}</strong>
            <span>{[caseTitle, stepTitle, matchedDot].filter(Boolean).join(" › ")}</span>
            {originalCaseTitle !== caseTitle && <span>최초 제출 업무 · {originalCaseTitle}</span>}
            <small>회차 {workflowIdLabel((contextCaseId ?? file.caseId))} · 원본 {workflowIdLabel(file.caseId)}/{workflowIdLabel(file.id)}
              {locationCount && " · 사용 위치 " + locationCount + "곳"}</small>
            <small>{file.visibilityMode === "project" ? "기관 공개" : file.visibilityMode === "selected" ? "선택 공개" :
              file.visibilityMode === "private" ? "비공개" : "권한별 열람"}
              {hasNewer && " · 후속 수정본 있음"}</small>
            {file.ancestry && <small>수정 {file.ancestry.edition}판 · 이전 파일 {file.ancestry.parentName}
              {" · "}{workflowIdLabel(file.ancestry.parentCaseId)}/{workflowIdLabel(file.ancestry.parentFileId)} · {file.ancestry.reason}</small>}
            <small>{file.uploaderName} · <time dateTime={file.uploadedAt}>{dateFormat.format(new Date(file.uploadedAt))}</time></small>
          </div>
          <div className="workflow-material-actions">
            <button type="button" disabled={disabled || !!operation || !!draft} aria-label={file.name + " 원본 받기"}
              onClick={() => void act(file, false)}>원본 받기</button>
            {sourceSearch && <button type="button" disabled={disabled || !!operation || !!draft}
              aria-label={file.name + " 자료 선택"} onClick={() => sourceSearch.choose(item)}>자료 선택</button>}
            {onOpenOriginal && <button type="button" disabled={disabled || !!operation || !!draft}
              aria-label={file.name + " 원본 위치 열기 · " + originalCaseTitle}
              onClick={event => onOpenOriginal(file, event.currentTarget)}>원본 위치 열기</button>}
            {onLink && <button type="button" className="workflow-primary" disabled={disabled || !!operation || !!draft || linkedFileKeys?.has(staffWorkflowOriginalKey(file))}
              aria-label={file.name + (linkedFileKeys?.has(staffWorkflowOriginalKey(file)) ? " 이미 연결됨" : " 연결")}
              onClick={() => void act(file, true)}>{linkedFileKeys?.has(staffWorkflowOriginalKey(file)) ? "이미 연결됨" : "원본 참조"}</button>}
            {canRevise && onRevise && !draft && <button type="button" disabled={disabled || !!operation}
              aria-label={file.name + " 수정본 사용"} onClick={() => {
                setNotice("");
                setDraft({key:staffWorkflowOriginalKey(file), reason:"", requestId:crypto.randomUUID()});
              }}>수정본 사용</button>}
          </div>
          {draft && editing && parent === file && <div className="workflow-version-draft">
            <strong>수정본 초안 · 아직 저장되지 않음</strong>
            <p>‘{dotTitle}’에 새 비공개 자료로 등록합니다. 확정해도 이전 회차와 최종 증빙은 바뀌지 않습니다.</p>
            <WorkflowFilePicker label="수정본 파일" selected={draft.file?.name ?? null} disabled={!!operation || !!draft.uncertain}
              onChange={next => setDraft({...draft, file:next ?? undefined, requestId:crypto.randomUUID()})} />
            <label>수정 이유<input autoFocus maxLength={300} disabled={!!operation || !!draft.uncertain} value={draft.reason}
              onChange={event => setDraft({...draft, reason:event.currentTarget.value, requestId:crypto.randomUUID()})} /></label>
            {notice && <p role={failed ? "alert" : "status"}>{notice}</p>}
            <div className="workflow-material-actions">
              <button type="button" disabled={!!operation} onClick={() => { setDraft(undefined); setNotice(""); }}>
                {draft.uncertain ? "닫고 저장 결과 확인" : "수정본 선택 취소"}</button>
              <button className="workflow-primary" type="button" disabled={!!operation || waiting || !draft.file || !draft.reason.trim()}
                onClick={() => void confirmRevision()}>{draft.uncertain ? "같은 수정본 다시 확인" : "이번 회차에 수정본 확정"}</button>
            </div>
          </div>}
        </li>;
      })}</ul>
    </div>)}
    {!searchError && current?.hasMore && <button type="button" className="workflow-material-more" disabled={waiting || !!operation || !!draft}
      onClick={() => setCursor({ key, offset: offset + workflowMaterialPageSize })}>자료 더 보기</button>}
    {notice && !editing && <p role={failed ? "alert" : "status"}>{notice}</p>}
  </section>;
}
