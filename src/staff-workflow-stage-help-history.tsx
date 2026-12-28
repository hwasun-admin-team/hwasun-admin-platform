import { stageHelpTargetLabel } from "./staff-workflow-help-address";
import { useEffect, useId, useState } from "react";
import { WorkflowHelpExamples, type WorkflowHelpExampleApi } from "./staff-workflow-help-examples";
export type { WorkflowHelpExampleApi } from "./staff-workflow-help-examples";
import { rankHelpHistory } from "./staff-workflow-help-ranking";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";
import type {
  StaffStageHelpApi,
  StageHelpRequest,
} from "./staff-workflow-stage-help-api";

const date = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  dateStyle: "medium",
});

type ExchangeProps = {
  api: StaffStageHelpApi;
  row: StageHelpRequest;
  locked: boolean;
  useAnswer: (source: StageHelpRequest) => void;
  download: (request: StageHelpRequest, file: StaffWorkflowFile) => void;
  submitFile: (request: StageHelpRequest, file: StaffWorkflowFile) => void;
};

export function StageHelpHistory({ workflow, ...props }: ExchangeProps & { workflow: WorkflowHelpExampleApi }) {
  const [view, setView] = useState<"exchange" | "examples" | null>(null);
  const id = useId();
  const supplier = props.api.isSupplier(props.row);
  if (!supplier && !props.api.isRequester(props.row)) return null;
  return <section className="workflow-help-references" aria-label="이전 기록">
    <div className="workflow-help-reference-controls">
      {supplier && <button type="button" aria-controls={id} aria-expanded={view === "exchange"}
        onClick={() => setView(view === "exchange" ? null : "exchange")}>관련 교환 자료</button>}
      <button type="button" aria-controls={id} aria-expanded={view === "examples"}
        onClick={() => setView(view === "examples" ? null : "examples")}>지난 업무 처리 사례</button>
    </div>
    <div id={id} hidden={!view}>
      {view === "exchange" && supplier && <PastExchanges {...props} />}
      {view === "examples" && <WorkflowHelpExamples workflow={workflow} row={props.row} />}
    </div>
  </section>;
}

function PastExchanges({ api, row, locked, useAnswer, download, submitFile }: ExchangeProps) {
  const [expanded, setExpanded] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{
    api: StaffStageHelpApi;
    row: StageHelpRequest;
    matches?: ReturnType<typeof rankHelpHistory>;
    error?: string;
  }>();
  useEffect(() => {
    let current = true;
    void api
      .history(row)
      .then((history) => {
        if (current)
          setLoaded({ api, row, matches: rankHelpHistory(row, history) });
      })
      .catch((error) => {
        if (current)
          setLoaded({
            api,
            row,
            error:
              error instanceof Error
                ? error.message
                : "이전 요청을 확인하지 못했습니다.",
          });
      });
    return () => {
      current = false;
    };
  }, [api, row, attempt]);
  const result = loaded?.api === api && loaded.row === row ? loaded : undefined;
  return (
    <section className="workflow-help-history" aria-label="과거 교환 자료 추천">
      {!result ? (
        <p role="status">내가 주고받은 이전 자료를 찾고 있습니다.</p>
      ) : result.error ? (
        <p role="alert">
          {result.error}{" "}
          <button
            type="button"
            onClick={() => {
              setLoaded(undefined);
              setAttempt((n) => n + 1);
            }}
          >
            다시 조회
          </button>
        </p>
      ) : !result.matches?.length ? (
        <p>이 요청과 관련된 과거 교환 기록이 없습니다. 확인할 근거가 부족해 추천을 보류합니다.</p>
      ) : (
        <ul>
          {result.matches.map(({ request, reasons }) => (
            <li key={request.id}>
              <details open={expanded === request.id}>
                <summary onClick={event => {
                  event.preventDefault();
                  setExpanded(current => current === request.id ? undefined : request.id);
                }}>
                  <strong>
                    {request.material || request.dotTitle || request.caseTitle}
                  </strong>
                  <span>{reasons.join(" · ")}</span>
                </summary>
                <p>
                  출처 · {request.caseTitle} · 회차 {request.caseId.slice(-8)} · {request.stepTitle}
                  {" · " + stageHelpTargetLabel(request)}
                </p>
                <p>
                  자료 제공 {request.recipientName} → 자료 수령{" "}
                  {request.senderName} ·{" "}
                  <time dateTime={request.answeredAt!}>
                    {date.format(new Date(request.answeredAt!))}
                  </time>
                </p>
                <p>
                  {request.caseId !== row.caseId ? "다른 회차입니다. " : "같은 회차의 이전 요청입니다. "}
                  {request.format !== row.format && "제출 형식이 다릅니다. "}
                  {!request.files.length && "열람 가능한 첨부가 없습니다. "}
                  이전 답변을 초안에 넣은 뒤 이번 기한과 자료를 확인해 주세요.
                </p>
                <p>
                  <strong>이전 요청</strong> {request.note}
                </p>
                {request.response && (
                  <div>
                    <p>
                      <strong>이전 답변</strong> {request.response}
                    </p>
                    {row.canAnswer && api.isSupplier(request) && (
                      <button
                        type="button"
                        disabled={locked}
                        onClick={() => useAnswer(request)}
                      >
                        이전 답변 사용 · 초안에 넣기
                      </button>
                    )}
                  </div>
                )}
                {request.files.map((file) => {
                  const submitted = row.files.some(
                    (f) => f.sha256 === file.sha256 && f.name === file.name,
                  );
                  return (
                    <div key={file.id} className="workflow-help-history-file">
                      <button
                        type="button"
                        disabled={locked}
                        aria-label={file.name + " 내려받기"}
                        onClick={() => download(request, file)}
                      >
                        {file.name}
                      </button>
                      {row.canAnswer && api.isSupplier(request) && (
                        <button
                          type="button"
                          disabled={locked || submitted}
                          aria-label={file.name + " 이 파일 제출 준비"}
                          onClick={() => submitFile(request, file)}
                        >
                          {submitted ? "첨부됨" : "이 파일 제출 준비"}
                        </button>
                      )}
                    </div>
                  );
                })}
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
