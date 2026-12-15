import { useEffect, useRef, useState } from "react";
import {
  staffWorkflowOriginalKey, workflowMaterialPageSize, type createStaffWorkflowFilesApi, type StaffWorkflowFile,
  type WorkflowMaterialItem, type WorkflowMaterialQuery,
} from "./staff-workflow-files-api";
import { SharedDutyError } from "./shared-staff-duty-api";
import { saveWorkflowFile } from "./staff-workflow-save-file";
import "./staff-workflow-material-library.css";

type FileApi = Pick<ReturnType<typeof createStaffWorkflowFilesApi>, "searchMaterials" | "download">;
type Props = {
  fileApi: FileApi;
  sections?: readonly string[];
  initialQuery?: string;
  dotTitle?: string;
  dotKey?: string;
  linkedFileKeys?: ReadonlySet<string>;
  onLink?: (file: StaffWorkflowFile) => Promise<void | boolean>;
  onOpenOriginal?: (file: StaffWorkflowFile, opener: HTMLButtonElement) => void;
  disabled?: boolean;
  reloadToken?: number;
  review?: {
    picked: ReadonlySet<string>;
    accessLost: () => void;
    pick: (item: WorkflowMaterialItem) => void;
  };
};
type SearchResult = { api: FileApi; key: string; reloadToken: number; items: WorkflowMaterialItem[]; hasMore: boolean; sections: string[] };
const dateFormat = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeZone: "Asia/Seoul" });

export function WorkflowMaterialLibrary({ fileApi, sections = [], initialQuery, dotTitle, dotKey, linkedFileKeys, onLink, onOpenOriginal,
  disabled = false, reloadToken = 0, review }: Props) {
  const [query, setQuery] = useState(initialQuery ?? "");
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
  const action = useRef(false);
  const mounted = useRef(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const title = sameDotOnly ? dotTitle : undefined;
  const key = JSON.stringify([query.trim(), section, title, title && dotKey, reloadToken]);
  const offset = cursor?.key === key ? cursor.offset : 0;
  const current = result?.key === key && result.api === fileApi ? result : undefined;
  const searchError = problem?.key === key ? problem.message : "";
  const accessLost = review?.accessLost;
  const visibleSections = [...new Set(review ? (result?.api === fileApi && result.reloadToken === reloadToken ? result.sections : []) :
    [...sections, ...(result?.api === fileApi ? result.sections : []), section].filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "ko"));

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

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
          return { api: fileApi, key, reloadToken, items: [...unique.values()], sections: page.sections,
            hasMore: page.hasMore && matching.length === page.items.length };
        });
      }).catch((error: unknown) => {
        if (live) {
          const denied = error instanceof SharedDutyError && error.code === "access";
          if (!offset || denied) setResult(undefined);
          if (denied) accessLost?.();
          setProblem({ key, message: error instanceof Error ? error.message : "자료 목록을 불러올 수 없습니다." });
        }
      }).finally(() => { if (live) setWaiting(false); });
    }, query ? 200 : 0);
    return () => { live = false; window.clearTimeout(timer); };
  }, [fileApi, query, section, title, dotKey, offset, key, retry, reloadToken, accessLost]);

  async function act(file: StaffWorkflowFile, link: boolean) {
    if (action.current || disabled) return;
    action.current = true;
    setOperation(staffWorkflowOriginalKey(file));
    setNotice("");
    setFailed(false);
    try {
      if (link) {
        if (onLink && await onLink(file) !== false && mounted.current) setNotice(file.name + " 파일을 이 DOT에 연결했습니다.");
      } else {
        const original = await fileApi.download(file.caseId, file);
        if (mounted.current) saveWorkflowFile(original, file.name);
      }
    } catch (error) {
      if (mounted.current) {
        setFailed(true);
        setNotice(error instanceof Error ? error.message : "자료를 처리할 수 없습니다. 다시 시도해 주세요.");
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
    setQuery("");
    setSection("");
    setCursor(undefined);
    searchInput.current?.focus();
  }

  return <section className="workflow-material-library" aria-label={dotTitle ? "지난 제출 자료 찾기" : "분류별 제출 자료"}>
    {dotTitle && <div className="workflow-tabs" role="group" aria-label="자료 범위">
      {[true, false].map(same => <button key={String(same)} type="button" aria-pressed={sameDotOnly === same}
        onClick={() => { setSameDotOnly(same); setCursor(undefined); }}>{same ? "같은 DOT" : "전체 자료"}</button>)}
    </div>}
    <div className="workflow-material-filters">
      <label>업무 분류<select value={section} onChange={event => { setSection(event.currentTarget.value); setCursor(undefined); }}>
        <option value="">모든 분류</option>
        {visibleSections.map(label => <option key={label} value={label}>{label}</option>)}
      </select></label>
      <label>자료 검색<input ref={searchInput} autoFocus={initialQuery !== undefined} type="search" value={query} placeholder="파일명·업무명·단계·점 업무" maxLength={200}
        onChange={event => { setQuery(event.currentTarget.value); setCursor(undefined); }} /></label>
    </div>
    <div className="workflow-material-results">
      {!waiting && !searchError && !!current?.items.length && <p role="status">
        {current.hasMore ? "현재 표시 " : "제출 자료 "}{current.items.length}건
      </p>}
      {(!!query || !!section) && <button type="button" disabled={disabled || !!operation} onClick={clearFilters}>검색 조건 초기화</button>}
    </div>
    {searchError && <div><p role="alert">{searchError}</p><button type="button"
      onClick={() => setRetry(count => count + 1)}>다시 조회</button></div>}
    {waiting && <p role="status">제출 자료를 찾는 중입니다.</p>}
    {!waiting && !searchError && current && !current.items.length && <p role="status">{query || section
      ? "조건에 맞는 제출 자료가 없습니다." : title ? "이 DOT에서 사용한 자료가 없습니다. 전체 자료에서 찾을 수 있습니다."
        : "열람할 수 있는 제출 자료가 없습니다."}</p>}
    {[...groups].map(([group, items]) => <div className="workflow-material-section" key={group}>
      <h4>{group}</h4>
      <ul>{items.map(({ file, caseTitle, originalCaseTitle, stepTitle, dotTitle: matchedDot }, index) =>
        <li key={staffWorkflowOriginalKey(file)}>
          <div className="workflow-material-info">
            <strong>{file.name}</strong>
            <span>{[caseTitle, stepTitle, matchedDot].filter(Boolean).join(" › ")}</span>
            {originalCaseTitle !== caseTitle && <span>최초 제출 업무 · {originalCaseTitle}</span>}
            <small>{!review && file.uploaderName + " · "}<time dateTime={file.uploadedAt}>{dateFormat.format(new Date(file.uploadedAt))}</time></small>
          </div>
          <div className="workflow-material-actions">
            <button type="button" disabled={disabled || !!operation} aria-label={file.name + " 원본 받기"}
              onClick={() => void act(file, false)}>원본 받기</button>
            {review && <button type="button" className="workflow-primary"
              disabled={disabled || !!operation || review.picked.has(staffWorkflowOriginalKey(file))}
              aria-label={file.name + (review.picked.has(staffWorkflowOriginalKey(file)) ? " 검토표에 담음" : " 검토표에 담기")}
              onClick={() => review.pick(items[index])}>{review.picked.has(staffWorkflowOriginalKey(file)) ? "담음" : "검토표에 담기"}</button>}
            {onOpenOriginal && <button type="button" disabled={disabled || !!operation}
              aria-label={file.name + " 원본 위치 열기 · " + originalCaseTitle}
              onClick={event => onOpenOriginal(file, event.currentTarget)}>원본 위치 열기</button>}
            {onLink && <button type="button" className="workflow-primary" disabled={disabled || !!operation || linkedFileKeys?.has(staffWorkflowOriginalKey(file))}
              aria-label={file.name + (linkedFileKeys?.has(staffWorkflowOriginalKey(file)) ? " 이미 연결됨" : " 연결")}
              onClick={() => void act(file, true)}>{linkedFileKeys?.has(staffWorkflowOriginalKey(file)) ? "이미 연결됨" : "이 DOT에 연결"}</button>}
          </div>
        </li>)}</ul>
    </div>)}
    {!searchError && current?.hasMore && <button type="button" className="workflow-material-more" disabled={waiting || !!operation}
      onClick={() => setCursor({ key, offset: offset + workflowMaterialPageSize })}>자료 더 보기</button>}
    {notice && <p role={failed ? "alert" : "status"}>{notice}</p>}
  </section>;
}
