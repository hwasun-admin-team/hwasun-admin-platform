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
  const result = loaded?.api === api && loaded.row.id === row.id ? loaded : undefined;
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
        <p>이 요청과 관련된 과거 교환 기록이 없습니다.</p>
      ) : (
        <ul>
          {result.matches.map(({ request, reasons }) => (
            <li key={request.id}>
              <details>
                <summary>
                  <strong>
                    {request.material || request.dotTitle || request.caseTitle}
                  </strong>
                  <span>{reasons.join(" · ")}</span>
                </summary>
                <p>
                  {request.caseTitle} · {request.stepTitle}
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
                  <strong>이전 요청</strong> {request.note}
                </p>
                {request.response && (
                  <div>
                    <p>
                      <strong>이전 답변</strong> {request.response}
                    </p>
                    {row.canAnswer && (
                      <button
                        type="button"
                        disabled={locked}
                        onClick={() => useAnswer(request)}
                      >
                        이전 답변 사용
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
                          aria-label={file.name + " 이 파일 제출"}
                          onClick={() => submitFile(request, file)}
                        >
                          {submitted ? "제출됨" : "이 파일 제출"}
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
