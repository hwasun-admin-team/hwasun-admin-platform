import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { staffWorkflowOriginalKey, type StaffWorkflowFile } from "./staff-workflow-files-api";
import { MaterialBox, MaterialDiagram } from "./staff-workflow-material-diagram";
import { collectReceivedMaterials, rankReceivedMaterials, type ReceivedCandidate } from "./staff-workflow-received";
import {
  actionName,
  loadReceivedOriginal,
  stageChoice,
  type ReceivedServices,
  type StageAction,
} from "./staff-workflow-received-plan";
import type { WorkflowStepDefinition } from "./staff-workflow-model";
import "./staff-workflow-received.css";

export const ReceivedPreview = lazy(() =>
  import("./staff-workflow-received-preview").then((m) => ({ default: m.ReceivedMaterialPreview })),
);
type Props = {
  services: ReceivedServices;
  steps: WorkflowStepDefinition[];
  title: string;
  category: string;
  actions: StageAction[];
  change: (actions: StageAction[]) => void;
  target: string;
  select: (key: string) => void;
  existing?: ReadonlySet<string>;
  directLink?: (file: StaffWorkflowFile, stepKey: string) => void;
  disabled?: boolean;
  onEditing?: (editing: boolean) => void;
};
type Matches = Awaited<ReturnType<typeof collectReceivedMaterials>>;
type RequestDraft = { item: ReceivedCandidate; stepKey: string; note: string; material: string };
const day = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeZone: "Asia/Seoul" });

export function ReceivedStagePicker({
  services,
  steps,
  title,
  category,
  actions,
  change,
  target,
  select,
  existing,
  directLink,
  disabled,
  onEditing,
}: Props) {
  const [result, setResult] = useState<Matches>();
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(2);
  const [showAll, setShowAll] = useState(false);
  const [preview, setPreview] = useState<ReceivedCandidate>();
  const [linkedPreview, setLinkedPreview] = useState<StageAction>();
  const [browsing, setBrowsing] = useState(!!existing && !directLink);
  const [request, setRequest] = useState<RequestDraft>();
  const [notice, setNotice] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [providerBusy, setProviderBusy] = useState(false);
  const [unavailable, setUnavailable] = useState<Set<string>>(new Set());
  const generation = useRef(0);
  const opener = useRef<HTMLElement | null>(null);
  const { workflow, files, actorId } = services;
  const step = steps.find((s) => s.key === target) ?? steps[0];
  const key = step?.key;
  useEffect(() => {
    if (!browsing) return;
    let live = true;
    generation.current++;
    setLoadingMore(false);
    setProviderBusy(false);
    setResult(undefined);
    void collectReceivedMaterials(workflow.help, files, {
      workflow,
      actorId,
      onReplies: (data) => {
        if (live) setResult(data);
      },
    })
      .then((data) => {
        if (live) setResult(data);
      })
      .catch(() => {
        if (live) setResult({ items: [], warning: "받은 자료를 불러오지 못했습니다." });
      });
    return () => {
      live = false;
      generation.current++;
    };
  }, [workflow, files, actorId, retry, browsing]);
  useEffect(() => {
    setLimit(2);
    setNotice("");
    setRequest(undefined);
    setPreview(undefined);
    setProviderBusy(false);
  }, [key]);
  const matches = useMemo(
    () =>
      step && result
        ? rankReceivedMaterials(
            result.items.filter((item) => !unavailable.has(staffWorkflowOriginalKey(item.file))),
            { title, category, step, query },
          )
        : [],
    [step, title, category, query, result, unavailable],
  );
  const recommended = matches.filter((match) => match.reasons.length > 0);
  const rows = showAll || query.trim() ? matches : recommended;
  async function loadMore() {
    if (!result?.more || loadingMore) return;
    const seq = generation.current;
    setLoadingMore(true);
    try {
      const next = await result.more();
      if (generation.current === seq) {
        setResult(next);
        setLimit((n) => n + 5);
      }
    } catch {
      if (generation.current === seq) setNotice("이전 자료를 다시 조회해 주세요.");
    } finally {
      if (generation.current === seq) setLoadingMore(false);
    }
  }
  function closePreview() {
    setPreview(undefined);
    setLinkedPreview(undefined);
    requestAnimationFrame(() => opener.current?.isConnected && opener.current.focus({ preventScroll: true }));
  }
  function update(action: StageAction) {
    const others = actions.filter(
      (row) =>
        row.kind !== action.kind ||
        row.stepKey !== action.stepKey ||
        staffWorkflowOriginalKey(row.file) !== staffWorkflowOriginalKey(action.file),
    );
    change([...others, action]);
    setNotice(
      "‘" +
        (steps.find(s => s.key === action.stepKey)?.title || "새 단계") +
        "’ 단계에 담았습니다. " +
        (existing ? "단계에 적용하면 저장됩니다." : "업무를 저장하면 반영됩니다."),
    );
  }
  function loseAccess(item: ReceivedCandidate) {
    const id = staffWorkflowOriginalKey(item.file);
    setUnavailable((old) => new Set([...old, id]));
    change(actions.filter((row) => staffWorkflowOriginalKey(row.file) !== id));
    closePreview();
    setRequest(undefined);
    setResult(
      (previous) =>
        previous && { ...previous, items: previous.items.filter((row) => staffWorkflowOriginalKey(row.file) !== id) },
    );
    setNotice("원본을 열람할 수 없어 추천과 선택에서 제외했습니다.");
  }
  async function startRequest(item: ReceivedCandidate) {
    if (!item.providerId) {
      const seq = generation.current;
      setProviderBusy(true);
      try {
        const provider = await files.stageProvider(item.file);
        if (seq !== generation.current) return;
        if (!provider) {
          setNotice("이 자료의 원래 제공자를 확인할 수 없어 요청을 보내지 않았습니다.");
          return;
        }
        item = { ...item, providerId: provider.id, providerName: provider.name };
      } catch (error) {
        if (seq === generation.current)
          setNotice(error instanceof Error ? error.message : "자료 제공자를 확인하지 못했습니다.");
        return;
      } finally {
        if (seq === generation.current) setProviderBusy(false);
      }
    }
    const saved = actions.find((a) => a.kind === "ask" && a.stepKey === key && a.file.id === item.file.id);
    const material = (item.help?.material || item.file.name.replace(/\.[^.]+$/, "")).slice(0, 160);
    setRequest(
      saved?.kind === "ask"
        ? { item, stepKey: key, note: saved.note, material: saved.material }
        : {
            item,
            stepKey: key,
            material,
            note:
              (title.trim() ? "‘" + title.trim() + "’ " : "") +
              (step.title || "이번") +
              " 단계에서 사용할 " +
              material +
              " 최신본을 부탁드립니다.",
          },
    );
  }
  const selected = actions.filter((a) => a.stepKey === key);
  const previewLinked =
    preview &&
    (existing?.has(staffWorkflowOriginalKey(preview.file)) ||
      selected.some(
        (a) => a.kind === "link" && staffWorkflowOriginalKey(a.file) === staffWorkflowOriginalKey(preview.file),
      ));
  const generating = (!!request && request.stepKey === key) || providerBusy;
  const busy = disabled || generating;
  function connect(choice: StageAction, destination: string) {
    if (busy || !steps.some(s => s.key === destination)) return;
    const id = staffWorkflowOriginalKey(choice.file);
    if ((destination === key && existing?.has(id)) || actions.some(a =>
      a.stepKey === destination && a.kind === "link" && staffWorkflowOriginalKey(a.file) === id)) {
      setNotice("이 단계에 이미 연결된 자료입니다.");
      return;
    }
    if (directLink) { directLink(choice.file, destination); return; }
    update({ ...choice, stepKey: destination, kind: "link", requestId: crypto.randomUUID() });
  }
  function exclude(action: StageAction) {
    if (busy) return;
    change(actions.filter(row => row !== action));
    setNotice(action.kind === "link" ? "자료 연결을 해제했습니다. 원본은 유지됩니다." : "이번 업무에서 제외했습니다.");
  }
  useEffect(() => {
    onEditing?.(generating);
    return () => onEditing?.(false);
  }, [generating, onEditing]);
  if (!step) return null;
  return (
    <section className="swr-panel" aria-label="받은 자료 추천">
      {!!actions.length && (
        <div className="swr-selected">
          <strong>이번 업무에 담은 자료 {actions.length}건</strong>
          <MaterialDiagram rows={actions.filter(a => a.kind === "link")} stages={steps} disabled={busy}
            open={(action, button) => { opener.current = button; setLinkedPreview(action); }}
            remove={exclude} connect={steps.length > 1 ? connect : undefined} />
          {actions.filter(a => a.kind !== "link").map((a) => (
            <div key={a.requestId} className="swr-line">
              <span>
                <small>
                  {steps.find((s) => s.key === a.stepKey)?.title} · {actionName[a.kind]}
                </small>
                {a.kind === "revision"
                  ? a.revision.name
                  : a.provider + " 님에게 " + a.material}
              </span>
              <button
                type="button"
                disabled={busy}
                aria-label={a.file.name + " " + actionName[a.kind] + " 제외"}
                onClick={() => exclude(a)}
              >
                제외
              </button>
            </div>
          ))}
          {actions.some((a) => a.kind === "ask") && (
            <small>최신본 요청은 {existing ? "단계에 적용" : "업무 저장"} 시 내용을 확인한 뒤 전송합니다.</small>
          )}
        </div>
      )}
      <details className="swr-browser" open={!!existing && !directLink}
        onToggle={event => { if (event.currentTarget.open) setBrowsing(true); }}>
        <summary onClick={event => { if (generating) event.preventDefault(); }}>
          <strong>{directLink ? "자료 찾아 연결" : "받은 자료 찾기"}</strong>
          <span>{step.title || "새 단계"}</span>
        </summary>
        <div className="swr-head">
          {steps.length > 1 && !directLink ? <label>연결할 단계
            <select aria-label="자료를 연결할 단계" value={key} disabled={busy} onChange={e => select(e.currentTarget.value)}>
              {steps.map((s, i) => <option key={s.key} value={s.key}>{i+1}. {s.title || "새 단계"}</option>)}
            </select>
          </label> : !directLink && <span className="swr-target" data-stage-target={key}>{step.title}</span>}
          <small>파일을 누르면 열리고, 단계에 끌어 놓으면 연결됩니다.</small>
        </div>
      {result?.warning && (
        <div className="swr-line">
          <small>{result.warning}</small>
          <button type="button" disabled={disabled || generating} onClick={() => setRetry((n) => n + 1)}>
            추천 다시 조회
          </button>
        </div>
      )}
      {!result ? (
        <small role="status">받은 자료를 찾는 중입니다.</small>
      ) : (
        <>
          {!!result.items.length && (
            <div className="swr-line">
              <input
                type="search"
                aria-label="받은 자료 검색"
                placeholder="자료명·업무명·제공자"
                maxLength={160}
                disabled={disabled || generating}
                value={query}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.preventDefault();
                }}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setLimit(4);
                }}
              />
              {!query && (
                <button
                  type="button"
                  disabled={disabled || generating}
                  aria-pressed={showAll}
                  onClick={() => {
                    setShowAll(!showAll);
                    setLimit(4);
                  }}
                >
                  {showAll ? "추천만" : "전체 자료"}
                </button>
              )}
            </div>
          )}
          {!result.items.length && !result.warning && <small>아직 열람할 수 있는 자료가 없습니다.</small>}
          {result.items.length > 0 && !rows.length && (
            <small>
              {query ? "검색 결과가 없습니다." : "이 단계와 일치하는 자료가 없습니다. 전체 자료에서 선택할 수 있습니다."}
            </small>
          )}
          <div className="swr-results">
          {rows.slice(0, limit).map(({ item, reasons }) => {
            const { file } = item,
              id = staffWorkflowOriginalKey(file);
            const choices = selected.filter((a) => staffWorkflowOriginalKey(a.file) === id);
            const linked = !!existing?.has(id) || choices.some((a) => a.kind === "link");
            const revision = choices.find((a) => a.kind === "revision");
            const queued = choices.some((a) => a.kind === "ask");
            return (
              <article key={id} aria-label={file.name + " · " + item.caseTitle} className="swr-file">
                <div className="swr-file-actions">
                  <MaterialBox label={directLink ? "원본 보기 · " + file.name : revision ? "수정본 확인" : "원본 보기·수정"}
                    title={[file.name, item.caseTitle, item.stepTitle, item.dotTitle].filter(Boolean).join(" › ")}
                    disabled={busy} onOpen={button => { opener.current = button; setPreview(item); }}
                    link={destination => connect({ ...stageChoice(item,destination), kind:"link" }, destination)}>
                    <strong>{file.name}</strong>
                    <small>{item.providerName} · {day.format(new Date(item.receivedAt))}</small>
                  </MaterialBox>
                  <button
                    type="button"
                    disabled={disabled || linked || generating}
                    className="swr-main"
                    aria-label={linked ? "연결됨" : "이 단계에 연결"}
                    onClick={() => connect({ ...stageChoice(item, key), kind: "link" }, key)}
                  >
                    {linked ? "연결됨" : "연결"}
                  </button>
                </div>
                <div className="swr-meta">
                  <details>
                    <summary>{item.received ? "받은 자료" : "자료함"} · {item.caseTitle}</summary>
                    <small>{[item.stepTitle, item.dotTitle, ...reasons.slice(0, 2)].filter(Boolean).join(" · ")}</small>
                  </details>
                  {!directLink && item.received && item.providerId !== actorId && (
                    <button type="button" disabled={disabled || generating} onClick={() => void startRequest(item)}>
                      {queued ? "요청 수정" : "최신본 요청"}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
          </div>
          {rows.length > limit && (
            <button
              type="button"
              className="swr-show"
              disabled={generating || disabled}
              onClick={() => setLimit((n) => n + 5)}
            >
              자료 더 보기 · {rows.length - limit}건
            </button>
          )}
          {result.more && (query || rows.length <= limit) && (
            <button type="button" disabled={disabled || loadingMore || generating} onClick={() => void loadMore()}>
              {loadingMore ? "조회 중" : "이전 자료 더 찾기"}
            </button>
          )}
        </>
      )}
      {request && generating && (
        <div
          className="swr-request"
          data-editor-pending
          role="group"
          aria-label="최신본 요청 작성"
          ref={(node) => {
            if (node && !node.contains(document.activeElement)) node.querySelector("textarea")?.focus();
          }}
        >
          <strong>{request.item.providerName} 님에게 최신본 요청</strong>
          <small>받았던 파일 · {request.item.file.name}</small>
          <label>
            요청할 자료
            <input
              maxLength={160}
              value={request.material}
              onChange={(e) => setRequest({ ...request, material: e.target.value })}
            />
          </label>
          <label>
            요청 내용
            <textarea
              rows={3}
              maxLength={2000}
              value={request.note}
              onChange={(e) => setRequest({ ...request, note: e.target.value })}
            />
          </label>
          <small>이전 파일은 전달하지 않습니다. ‘요청 담기’ 후 {existing ? "적용" : "저장"}할 때 발송을 확인합니다.</small>
          <div className="swr-tools">
            <button type="button" onClick={() => setRequest(undefined)}>
              작성 취소
            </button>
            <button
              type="button"
              className="swr-main"
              disabled={disabled || !request.note.trim() || !request.material.trim()}
              onClick={() => {
                const { item, note, material } = request;
                if (item.providerId)
                  update({
                    ...stageChoice(item, key),
                    kind: "ask",
                    providerId: item.providerId,
                    note: note.trim(),
                    material: material.trim(),
                  });
                setRequest(undefined);
              }}
            >
              요청 담기
            </button>
          </div>
        </div>
      )}
      </details>
      <small role="status">{providerBusy ? "원래 제공자를 확인하고 있습니다." : notice}</small>
      {linkedPreview && <Suspense fallback={<small>원본 준비 중</small>}>
        <ReceivedPreview file={linkedPreview.file} disabled={!!disabled} readOnly
          load={async () => {
            const {file, helpId} = linkedPreview;
            const data = helpId ? await workflow.help.download(await workflow.help.get(helpId), file)
              : await files.download(file.caseId, file);
            return new Uint8Array(await data.arrayBuffer());
          }}
          onAccessLost={() => {
            closePreview();
            exclude(linkedPreview);
            setNotice("더 이상 원본을 열 수 없어 연결을 제외했습니다.");
          }}
          onClose={closePreview} />
      </Suspense>}
      {preview && (
        <Suspense fallback={<p role="status">미리보기 준비 중</p>}>
          <ReceivedPreview
            file={preview.file}
            readOnly={!!directLink}
            load={() => loadReceivedOriginal(services, preview)}
            linkTo={
              previewLinked
                ? undefined
                : {
                    title: step.title || "새 단계",
                    onLink: () => {
                      update({ ...stageChoice(preview, key), kind: "link" });
                      closePreview();
                    },
                  }
            }
            initialRevision={
              selected.find(
                (a): a is Extract<StageAction, { kind: "revision" }> =>
                  a.file.id === preview.file.id && a.kind === "revision",
              )?.revision
            }
            onRevision={(revision) => {
              update({ ...stageChoice(preview, key), kind: "revision", revision });
              closePreview();
            }}
            onClose={closePreview}
            onAccessLost={() => loseAccess(preview)}
            disabled={!!disabled}
          />
        </Suspense>
      )}
    </section>
  );
}
