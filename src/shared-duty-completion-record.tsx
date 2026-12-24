import { useEffect, useState } from "react";
import { seoulToday } from "./directory-presentation";
import { dutyAssigneeLabel } from "./shared-duty-assignees";
import { dutyOwnerLabel } from "./shared-duty-calendar-colors";
import { dutyDatePlan } from "./shared-duty-calendar-layout";
import { dutyStageSnapshot } from "./shared-duty-detail-overview";
import type { SharedDuty } from "./shared-staff-duty-api";
import type { WorkflowCaseSummary, WorkflowDetails } from "./staff-workflow-model";

type RecordRow = { task: SharedDuty; childIndex?: number; completedAt: string; completedBy: string | null };
type ReadCase = (id: string) => Promise<WorkflowDetails>;
export const dutyRecordTime = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function completedDutyRecords(tasks: readonly SharedDuty[]): RecordRow[] {
  const records: RecordRow[] = [];
  for (const task of tasks) {
    if (task.completedAt) {
      records.push({task, completedAt: task.completedAt, completedBy: task.completedByName});
      continue;
    }
    for (const child of task.completedSubtasks ?? []) {
      if (task.structure?.checklist[child.index]) records.push({
        task, childIndex: child.index, completedAt: child.completedAt, completedBy: child.completedByName,
      });
    }
  }
  return records.sort((a,b) => Date.parse(b.completedAt) - Date.parse(a.completedAt));
}

function CaseResult({entry, read, recurring}: {entry: WorkflowCaseSummary; read: ReadCase; recurring: boolean}) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<WorkflowDetails["case"] | "error">();
  useEffect(() => {
    let current = true;
    setResult(undefined);
    void read(entry.id).then(({case: row}) => {
      if (current) setResult(row.id === entry.id && row.dutyId === entry.dutyId ? row : "error");
    }).catch(() => { if (current) setResult("error"); });
    return () => { current = false; };
  }, [entry.id, entry.dutyId, read, attempt]);
  if (!result) return <p role="status">단계와 결과를 확인하는 중입니다.</p>;
  if (result === "error") return <p role="status">단계와 결과를 불러오지 못했습니다. <button type="button" onClick={() => setAttempt(n => n + 1)}>다시 조회</button></p>;
  const stage = dutyStageSnapshot(result);
  if (stage.state !== "ready") return null;
  return <dl>
    <dt>진행 단계</dt><dd>{stage.stepCount}개 · 필수 {stage.done}/{stage.total}개 완료</dd>
    <dt>점 업무(DOT)</dt><dd>{recurring ? `계획 ${stage.dotCount}개` : `${stage.doneDots}/${stage.dotCount}개 완료`}</dd>
    <dt>마무리 내용</dt><dd className="shared-duty-record-outcome">{result.outcome.trim() || "기록 없음"}</dd>
  </dl>;
}

type Props = {
  record: RecordRow; entry?: WorkflowCaseSummary; section?: string; blocked: boolean; loading: boolean; loadError: string;
  read: ReadCase; openDetail: (taskId: string, childIndex: number | undefined, opener: HTMLElement) => void;
  openWorkflow: (caseId: string) => void;
};

export function CompletedDutyRecord({record, entry, section, blocked, loading, loadError, read, openDetail, openWorkflow}: Props) {
  const [open, setOpen] = useState(false);
  const { task, childIndex, completedAt, completedBy } = record;
  const child = childIndex === undefined ? undefined : task.structure?.checklist[childIndex];
  const title = child?.title ?? task.title;
  const owner = dutyOwnerLabel(task);
  const schedule = dutyDatePlan(task, childIndex);
  const from = schedule.startOn, until = schedule.dueOn;
  const checklist = task.structure?.checklist;
  const completedChildren = new Map(task.completedSubtasks?.map(item => [item.index,item]));
  return <li className="shared-duty-task"><details className="shared-duty-audit shared-duty-record" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary aria-label={`완료 기록 · ${title}`} aria-description={`${dutyAssigneeLabel(task)} · ${seoulToday(new Date(completedAt))} 완료`}>
      <span className="shared-duty-record-heading">
        <span>
          <span className="duty-log-meta">
            <span className="duty-log-kind" data-child={child ? "" : undefined}>{child ? "체크 항목" : "업무 완료"}</span>
            {child ? task.title : section}
          </span>
          <strong>{title}</strong>
        </span>
        <span>{dutyAssigneeLabel(task)}</span>
        <time dateTime={completedAt}>{seoulToday(new Date(completedAt))} 완료</time>
      </span>
    </summary>
    {open && <div>
      <dl>
        {child && <><dt>등록 업무</dt><dd>{task.title}</dd></>}
        <dt>분류</dt><dd>{child?.section || section || "미지정"}</dd>
        {owner && <><dt>주관</dt><dd>{owner}</dd></>}
        <dt>담당자</dt><dd>{dutyAssigneeLabel(task)}</dd>
        <dt>일정</dt><dd>{from && until && from !== until ? `${from} – ${until}` : until || from || "미정"}</dd>
        <dt>배정</dt><dd>{task.assignedByName} · <time dateTime={task.assignedAt}>{dutyRecordTime.format(new Date(task.assignedAt))}</time></dd>
        <dt>완료</dt><dd>{completedBy ?? "완료자 미기록"} · <time dateTime={completedAt}>{dutyRecordTime.format(new Date(completedAt))}</time></dd>
      </dl>
      {!child && !!checklist?.length && <ul className="shared-duty-checklist" aria-label={`${title} 체크 항목`}>
        {checklist.map((item,index) => {
          const done = completedChildren.get(index);
          return <li key={index}><button type="button" className="shared-duty-list-detail" disabled={blocked}
            data-duty-list-record={task.id + "/" + index} aria-label={"업무 상세 보기 · " + item.title}
            onClick={event => openDetail(task.id, index, event.currentTarget)}>{item.title}</button>
            <small>{done ? done.completedByName + " · " + seoulToday(new Date(done.completedAt)) : "개별 완료 기록 없음"}</small></li>;
        })}
      </ul>}
      {!child && (entry ? <CaseResult key={entry.id + "/" + entry.revision} entry={entry} read={read} recurring={schedule.recurring} /> :
        <p role="status">{loading ? "연결된 진행 기록을 확인하는 중입니다." : loadError ? "연결된 진행 기록을 확인할 수 없습니다." : "연결된 진행 기록 없음"}</p>)}
      <div className="shared-duty-record-actions">
        <button type="button" disabled={blocked} data-duty-list-record={child ? task.id + "/" + childIndex : task.id}
          onClick={event => openDetail(task.id, childIndex, event.currentTarget)}>업무 열기</button>
        {entry && <button type="button" disabled={blocked} aria-label={`업무 보관함 · ${task.title}`}
          onClick={() => openWorkflow(entry.id)}>{child ? "등록 업무 보관함" : "업무 보관함"}</button>}
      </div>
    </div>}
  </details></li>;
}
