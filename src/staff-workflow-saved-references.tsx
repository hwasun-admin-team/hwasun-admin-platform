import { Suspense, useEffect, useRef, useState } from "react";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { SharedDutyError } from "./shared-staff-duty-api";
import type { WorkflowDetails, WorkflowStep } from "./staff-workflow-model";
import { staffWorkflowOriginalKey, type StageReference } from "./staff-workflow-files-api";
import { ReceivedPreview, ReceivedStagePicker } from "./staff-workflow-received-picker";
import { runStageAction, type StageAction, type ReceivedServices } from "./staff-workflow-received-plan";
import { stageHelpChanged } from "./staff-workflow-help-address";

type ReferenceState = Awaited<ReturnType<ReceivedServices["files"]["stageReferences"]>>;
export function useSavedStageReferences(
  files: ReceivedServices["files"],
  caseId: string,
  revision: number,
  active: boolean,
) {
  const [data, setData] = useState<ReferenceState>();
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let live = true;
    setData(undefined);
    setError("");
    if (!active) return;
    void files
      .stageReferences(caseId)
      .then((next) => {
        if (live) setData(next);
      })
      .catch((error) => {
        if (live) setError(error instanceof Error ? error.message : "연결 자료를 불러오지 못했습니다.");
      });
    const unsubscribe = files.access.subscribe(() => setRefresh((value) => value + 1));
    return () => {
      live = false;
      unsubscribe();
    };
  }, [files, caseId, revision, refresh, active]);
  return { data, error, reload: () => setRefresh((value) => value + 1), setData };
}

export function SavedStageReferences({
  services,
  record,
  step,
  refs,
  locked,
  onChanged,
}: {
  services: ReceivedServices;
  record: WorkflowDetails["case"];
  step: WorkflowStep;
  refs: ReturnType<typeof useSavedStageReferences>;
  locked: boolean;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<StageReference>();
  const [actions, setActions] = useState<StageAction[]>([]);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState("");
  const alive = useRef(true);
  const writing = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const dirty = !!actions.length || editing;
  const asks = actions.filter((a) => a.kind === "ask");
  const saved = refs.data?.items.filter((r) => r.stepKey === step.key) ?? [];
  const editable = refs.data?.canEdit && step.status !== "skipped" && step.status !== "not_applicable";
  const blocked = busy || locked;
  const discard = () => {
    setActions([]);
    setError("");
    setOpen(false);
    setConfirm(false);
    setEditing(false);
  };
  useCalendarDrawerDraft({ dirty, busy, canSave: false, label: "단계 자료 적용", discard });
  function fail(reason: unknown) {
    if (!alive.current) return;
    if (reason instanceof SharedDutyError && reason.code === "access") refs.reload();
    setError(reason instanceof Error ? reason.message : "업무 자료를 처리하지 못했습니다.");
  }
  async function unlink(row: StageReference) {
    if (writing.current || blocked) return;
    writing.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const data = await services.files.stageReferences(record.id, {
        op: "unlink",
        files: [
          {
            stepKey: row.stepKey,
            sourceCaseId: row.file.caseId,
            fileId: row.file.id,
          },
        ],
      });
      if (!alive.current) return;
      refs.setData(data);
      setMessage("이 단계에서 연결을 해제했습니다. 원본은 유지됩니다.");
    } catch (reason) {
      fail(reason);
    } finally {
      writing.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function save() {
    if (writing.current || blocked || editing || !actions.length) return;
    if (asks.length && !confirm) {
      setConfirm(true);
      return;
    }
    writing.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    setConfirm(false);
    let changed = false;
    try {
      for (const action of [...actions.filter((a) => a.kind !== "ask"), ...asks]) {
        const response = await runStageAction(services, record.id, action);
        if (!alive.current) return;
        if ("items" in response) refs.setData(response);
        if (action.kind === "ask") window.dispatchEvent(new Event(stageHelpChanged));
        changed = true;
        setActions((previous) => previous.filter((row) => row.requestId !== action.requestId));
      }
      setOpen(false);
      setMessage(asks.length ? "자료를 반영하고 최신본을 요청했습니다." : "이 단계에 자료를 반영했습니다.");
    } catch (reason) {
      fail(reason);
    } finally {
      writing.current = false;
      if (alive.current) {
        setBusy(false);
        if (changed) onChanged();
      }
    }
  }
  if (!refs.data && !refs.error && !actions.length) return null;
  if (!editable && !saved.length && !refs.error && !open && !message) return null;
  return (
    <section className="swr-saved" aria-label={step.title + " 단계 참고 자료"}>
      <div className="swr-line">
        <strong>참고 자료 {saved.length ? saved.length + "건" : ""}</strong>
        {editable && !open && (
          <button
            type="button"
            disabled={blocked}
            onClick={() => {
              setMessage("");
              setOpen(true);
            }}
          >
            받은 자료 찾기
          </button>
        )}
        {refs.error && (
          <button type="button" disabled={blocked} onClick={refs.reload}>
            연결 자료 다시 조회
          </button>
        )}
      </div>
      {refs.error && <small role="status">{refs.error}</small>}
      {saved.map((row) => (
        <div key={staffWorkflowOriginalKey(row.file)} className="swr-line">
          <span>
            {row.file.name}
            <small>
              {row.sourceTitle} · {row.file.uploaderName}
            </small>
          </span>
          <button type="button" disabled={blocked} onClick={() => setPreview(row)}>
            원본 보기
          </button>
          {refs.data?.canEdit && (
            <button
              type="button"
              disabled={blocked}
              aria-label={row.file.name + " 단계 연결 해제"}
              onClick={() => void unlink(row)}
            >
              연결 해제
            </button>
          )}
        </div>
      ))}
      {preview && (
        <Suspense fallback={<small>원본 준비 중</small>}>
          <ReceivedPreview
            file={preview.file}
            disabled={blocked}
            readOnly={!editable}
            load={async () =>
              new Uint8Array(await (await services.files.download(preview.file.caseId, preview.file)).arrayBuffer())
            }
            onAccessLost={() => {
              setPreview(undefined);
              refs.reload();
            }}
            onRevision={(revision) => {
              const file = preview.file;
              setActions((previous) => [
                ...previous.filter((a) => a.kind !== "revision" || a.file.id !== file.id),
                {
                  requestId: crypto.randomUUID(),
                  stepKey: step.key,
                  file,
                  provider: file.uploaderName,
                  sourceTitle: preview.sourceTitle,
                  kind: "revision",
                  revision,
                },
              ]);
              setPreview(undefined);
              setOpen(true);
            }}
            onClose={() => setPreview(undefined)}
          />
        </Suspense>
      )}
      {open && (
        <>
          {!confirm && (
            <ReceivedStagePicker
              services={services}
              steps={[step]}
              title={record.title}
              category={record.category}
              target={step.key}
              existing={new Set(saved.map((row) => staffWorkflowOriginalKey(row.file)))}
              select={() => {}}
              onEditing={setEditing}
              disabled={blocked || !editable}
              actions={actions}
              change={setActions}
            />
          )}
          {confirm && (
            <div className="swr-request">
              <strong>최신본 요청 내용을 확인하세요</strong>
              {asks.map((row) => (
                <div key={row.requestId}>
                  <strong>
                    {row.provider} 님 · {row.material}
                  </strong>
                  <p>{row.note}</p>
                </div>
              ))}
              <small>기존 자료와 수정본은 전달하지 않습니다.</small>
            </div>
          )}
          <div className="swr-tools">
            <button type="button" disabled={blocked} onClick={() => (confirm ? setConfirm(false) : discard())}>
              {confirm ? "돌아가기" : dirty ? "변경 취소" : "닫기"}
            </button>
            <button
              type="button"
              disabled={blocked || editing || !editable || !actions.length}
              className="swr-main"
              onClick={() => void save()}
            >
              {confirm ? "적용하고 요청 보내기" : asks.length ? "요청 확인" : "단계에 적용"}
            </button>
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
