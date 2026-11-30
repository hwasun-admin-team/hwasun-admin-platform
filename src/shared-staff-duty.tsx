import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { seoulToday } from "./directory-presentation";
import { dutyDateAdd, dutyWeekRange } from "./staff-duty-progress";
import {
  createSharedDutyApi, SharedDutyError, type SharedDuty, type SharedDutyCommand,
  type SharedDutyList, type SharedDutyScope, type SharedDutyView,
} from "./shared-staff-duty-api";
import { reserveSharedDutyRequest } from "./shared-duty-request-key";
import "./shared-staff-duty.css";

type Props = {
  client: SupabaseClient;
  scope: SharedDutyScope;
  view: SharedDutyView;
  active: () => boolean;
  onPendingChange?: (pending: boolean) => void;
};
type Submission = { command: SharedDutyCommand; title: string };
type Attempt = Submission & Awaited<ReturnType<typeof reserveSharedDutyRequest>>;
type Draft = { title: string; assigneeId: string; dueOn: string; shared: boolean };
const emptyDraft: Draft = { title: "", assigneeId: "", dueOn: "", shared: false };
const headings = ["오늘", "이번 주", "기한 지남·누락", "마감 미정", "이후 마감", "완료한 업무"] as const;
const seoulTimestamp = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function buckets(tasks: SharedDuty[], today: string) {
  const weekEnd = dutyWeekRange(today).to;
  const groups = headings.map(() => [] as SharedDuty[]);
  for (const task of tasks) {
    if (task.completedAt) groups[5].push(task);
    else if (!task.dueOn) groups[3].push(task);
    else if (task.dueOn === today) groups[0].push(task);
    else if (task.dueOn < today) groups[2].push(task);
    else if (task.dueOn <= weekEnd) groups[1].push(task);
    else groups[4].push(task);
  }
  for (const group of groups.slice(0, 5)) {
    group.sort((a,b) => (a.dueOn ?? "").localeCompare(b.dueOn ?? "") || Date.parse(b.assignedAt) - Date.parse(a.assignedAt));
  }
  groups[5].sort((a,b) => Date.parse(b.completedAt!) - Date.parse(a.completedAt!));
  return groups;
}

function useSeoulDay() {
  const [day, setDay] = useState(seoulToday);
  useEffect(() => {
    let timer: number;
    const syncDay = () => {
      window.clearTimeout(timer);
      const today = seoulToday();
      setDay(today);
      const midnight = Date.parse(dutyDateAdd(today, 1) + "T00:00:00+09:00");
      timer = window.setTimeout(syncDay, Math.max(1000, midnight - Date.now() + 50));
    };
    syncDay();
    document.addEventListener("visibilitychange", syncDay);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", syncDay);
    };
  }, []);
  return day;
}

function TaskList({ tasks, actorId, blocked, complete }: {
  tasks: SharedDuty[]; actorId: string; blocked: boolean; complete: (task: SharedDuty) => void;
}) {
  if (tasks.length === 0) return <p className="shared-duty-empty">업무 없음</p>;
  return <ul className="shared-duty-list">{tasks.map(task => <li key={task.id} className="shared-duty-task">
    <div className="shared-duty-task-line">
      <strong className="shared-duty-task-title">{task.title}
        {task.visibility === "team" && <span className="shared-duty-sharing">팀 공유</span>}
      </strong>
      <span className="shared-duty-assignee">{task.assigneeName}</span>
      {task.dueOn ? <time className="shared-duty-deadline" dateTime={task.dueOn}>{task.dueOn}</time> : <span className="shared-duty-deadline">마감 미정</span>}
      {!task.completedAt && task.assigneeId === actorId &&
        <button type="button" className="shared-duty-complete" aria-label={`완료 · ${task.title}`}
          disabled={blocked} onClick={() => complete(task)}>완료</button>}
      {task.completedAt && <span className="shared-duty-completed">완료</span>}
    </div>
    <details className="shared-duty-audit">
      <summary aria-label={`${task.completedAt ? "완료 기록" : "배정 기록"} · ${task.title}`}>
        {task.completedAt ? "완료 기록" : "배정 기록"}
      </summary>
      <dl>
        <dt>배정</dt><dd>{task.assignedByName} · <time dateTime={task.assignedAt}>{seoulTimestamp.format(new Date(task.assignedAt))}</time></dd>
        {task.completedAt && <>
          <dt>완료</dt><dd>{task.completedByName} · <time dateTime={task.completedAt}>{seoulTimestamp.format(new Date(task.completedAt))}</time></dd>
        </>}
      </dl>
    </details>
  </li>)}</ul>;
}

export function SharedStaffDuty({ client, scope, view, active, onPendingChange }: Props) {
  const { userId, projectId } = scope;
  const api = useMemo(() => createSharedDutyApi(client, { userId, projectId }, active), [client, userId, projectId, active]);
  const institution = view === "institution";
  const today = useSeoulDay();
  const [snapshot, setSnapshot] = useState<SharedDutyList | null>(null);
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState("");
  const [writeError, setWriteError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [revision, setRevision] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [saving, setSaving] = useState(false);
  const mounted = useRef(false);
  const writing = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const result = useRef<HTMLParagraphElement>(null);
  const completedPanel = useRef<HTMLDetailsElement>(null);
  const staff = institution ? snapshot?.assignees.find(a => a.id === draft.assigneeId) : null;
  const team = institution ? staff?.team : snapshot?.actorTeam;
  const refresh = () => setRevision(n => n + 1);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => () => onPendingChange?.(false), [onPendingChange]);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setReadError("");
    void api.list(view).then(data => {
      if (!current) return;
      if (view === "institution" && !data.canManage) {
        throw new SharedDutyError("access", "기관 업무를 확인하려면 관리자 권한이 필요합니다.");
      }
      setSnapshot(data);
    }).catch(error => {
      if (!current) return;
      setSnapshot(null);
      setReadError(error instanceof Error ? error.message : "업무를 불러오지 못했습니다. 다시 조회해 주세요.");
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [api, view, revision]);
  useEffect(() => {
    if (formOpen) nameInput.current?.focus();
  }, [formOpen]);

  function dismissForm() {
    setFormOpen(false);
    setDraft(emptyDraft);
    setWriteError("");
    openButton.current?.focus();
  }

  async function send(submission: Submission, previous?: Attempt) {
    if (writing.current || !active()) return;
    writing.current = true;
    onPendingChange?.(true);
    setSaving(true);
    setWriteError("");
    setFeedback("");
    let request = previous;
    try {
      request ??= { ...submission, ...await reserveSharedDutyRequest(scope, submission.command) };
      if (!mounted.current || !active()) return;
      setAttempt(request);
      await api.command(request.command, request.id);
      if (!mounted.current || !active()) return;
      request.release();
      setAttempt(null);
      if (request.command.op === "create") dismissForm();
      setFeedback(request.command.op === "complete" ? `‘${request.title}’ 업무를 완료했습니다.` :
        `‘${request.title}’ 업무를 ${institution ? "배정" : "등록"}했습니다.`);
      refresh();
      requestAnimationFrame(() => result.current?.focus());
    } catch (error) {
      if (!mounted.current || !active()) return;
      if (error instanceof SharedDutyError && error.code !== "unavailable") {
        if (error.code === "access") setSnapshot(null);
        else request?.release();
        setAttempt(null);
        setWriteError(error.message);
        refresh();
      } else {
        setWriteError(request
          ? "저장 결과를 확인하지 못했습니다. 같은 요청을 다시 보내면 중복 저장 없이 확인할 수 있습니다."
          : "저장 요청을 준비하지 못했습니다. 다시 시도해 주세요.");
      }
    } finally {
      writing.current = false;
      if (mounted.current && active()) {
        onPendingChange?.(false);
        setSaving(false);
      }
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot || loading || saving || attempt || !draft.title.trim() || (institution && !staff)) return;
    const title = draft.title.trim();
    void send({ title, command: {
      op: "create", title, assigneeId: staff?.id ?? userId, dueOn: draft.dueOn || null,
      visibility: draft.shared && team ? "team" : "private",
    } });
  }

  function complete(task: SharedDuty) {
    if (!attempt && !loading && !saving) void send({ title: task.title, command: { op: "complete", id: task.id } });
  }

  function showCompleted() {
    const panel = completedPanel.current;
    if (!panel) return;
    panel.open = true;
    panel.querySelector("summary")?.focus();
  }
  const grouped = snapshot && buckets(snapshot.tasks, today);
  return <section className="shared-duty-workspace" aria-label={institution ? "기관 업무 배정" : "나의 업무"}>
    <header className="shared-duty-heading">
      <h2>{institution ? "기관 업무 배정" : "나의 업무"}</h2>
      <div className="shared-duty-actions">
        {institution && !!grouped?.[5].length && <button type="button" onClick={showCompleted}>완료 기록 {grouped[5].length}건</button>}
        <button type="button" disabled={loading || saving || !!attempt} onClick={refresh}>새로고침</button>
        <button type="button" ref={openButton} className="shared-duty-primary" aria-expanded={formOpen}
          disabled={!snapshot || loading || saving || !!attempt || (institution && !snapshot.assignees.length)}
          onClick={() => { if (formOpen) dismissForm(); else { setFeedback(""); setFormOpen(true); } }}>
          {institution ? "업무 배정" : "내 업무 등록"}
        </button>
      </div>
    </header>
    <p role="status" tabIndex={-1} ref={result} className="shared-duty-feedback">{feedback}</p>
    {(readError || writeError) && <p role="alert" className="shared-duty-error">{writeError || readError}</p>}
    {attempt && !saving && <button type="button" onClick={() => void send(attempt, attempt)}>같은 요청 다시 보내기</button>}
    {formOpen && snapshot && <form className="shared-duty-form" onSubmit={submit}>
      <fieldset disabled={loading || saving || !!attempt}>
        <legend>{institution ? "새 업무 배정" : "새 업무 등록"}</legend>
        <label className="shared-duty-form-title">업무명<input ref={nameInput} required maxLength={200}
          value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
        {institution && <label>담당자<select required value={draft.assigneeId}
          onChange={e => setDraft({ ...draft, assigneeId: e.target.value, shared: false })}>
          <option value="">담당자 선택</option>
          {snapshot.assignees.map(person => <option key={person.id} value={person.id}>{person.name}{person.team ? ` · ${person.team}` : ""}</option>)}
        </select></label>}
        <label>마감일<input type="date" value={draft.dueOn} min="1900-01-01" max="2200-12-31"
          onChange={e => setDraft({ ...draft, dueOn: e.target.value })} /></label>
        {team && <label className="shared-duty-share"><input type="checkbox" checked={draft.shared}
          onChange={e => setDraft({ ...draft, shared: e.target.checked })} />같은 팀에 공유 <span aria-hidden="true">({team})</span></label>}
        <div className="shared-duty-actions">
          <button type="button" onClick={dismissForm}>취소</button>
          <button type="submit" className="shared-duty-primary" disabled={!draft.title.trim() || (institution && !staff)}>
            {institution ? "배정 저장" : "등록 저장"}
          </button>
        </div>
      </fieldset>
    </form>}
    {saving && <p role="status" className="shared-duty-empty">저장 중…</p>}
    {loading && !snapshot && <p role="status" className="shared-duty-empty">업무를 불러오는 중입니다.</p>}
    {grouped && <div className="shared-duty-groups" aria-busy={loading}>
      {headings.slice(0, 4).map((heading, index) => <section key={heading} className="shared-duty-group" aria-label={heading}>
        <header><h3>{heading}</h3><span aria-label={`${grouped[index].length}건`}>{grouped[index].length}</span></header>
        <TaskList tasks={grouped[index]} actorId={userId} blocked={!!attempt || loading || saving} complete={complete} />
      </section>)}
      {[4,5].filter(index => index === 5 || grouped[index].length > 0).map(index => <details key={index}
        ref={index === 5 ? completedPanel : undefined} className="shared-duty-group shared-duty-extra">
        <summary>{headings[index]}<span aria-hidden="true">{grouped[index].length}</span></summary>
        <TaskList tasks={grouped[index]} actorId={userId} blocked={!!attempt || loading || saving} complete={complete} />
      </details>)}
    </div>}
  </section>;
}
