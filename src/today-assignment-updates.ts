import { useEffect, useRef, useState } from "react";
import type { SharedDuty } from "./shared-staff-duty-api";
import { isDutyAssignedTo } from "./shared-duty-assignees";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import type { StageHelpRequest } from "./staff-workflow-stage-help-api";
import type { ReceivedHelpRow } from "./received-help";
import type { StaffReminder } from "./staff-request-reminders";
import { statusToastDuration } from "./status-toast";

export type TodayInbox = { rows: StageHelpRequest[]; failed: boolean; revision: number };

export function useTodayInbox(load: () => Promise<StageHelpRequest[]>, revision: number) {
  const [data, setData] = useState<TodayInbox>();
  useEffect(() => {
    let current = true;
    void load().then(rows => {
      if (current) setData({rows, revision, failed:false});
    }, () => {
      if (current) setData({rows:[], revision, failed:true});
    });
    return () => { current = false; };
  }, [load,revision]);
  return data;
}

type Assignment = { title:string; label:string; signature:string; done:boolean };
type Snapshot = Map<string, Assignment>;
type Update = { key:string; text:string; title:string };
type Sources = {
  tasks: readonly SharedDuty[]; sharedTasks: readonly SharedDuty[]; plans: readonly WorkflowDotPlan[];
  actorId:string; today:string;
};

// Only compare details that affect the recipient. An unrelated notification,
// reading a request and reordering an API result must not look like an edit.
export function assignmentSnapshot({tasks,sharedTasks,plans,actorId}: Sources,
  help: ReceivedHelpRow[], priority: readonly StaffReminder[]) {
  const items: Snapshot = new Map();
  const teamIds = new Set(sharedTasks.map(task=>task.id));
  const reminders = new Map(priority.map(row => [row.source+":"+row.id,row.remindedAt]));
  for (const task of [...sharedTasks, ...tasks]) {
    const assigned = task.assignmentRole !== "viewer" && isDutyAssignedTo(task, actorId);
    if (!assigned && !(task.visibility === "team" && teamIds.has(task.id))) continue;
    const label = !assigned ? "팀 공유" : task.assigneeId !== actorId ? "공동 담당" : "업무 배정";
    const done = !!(task.completedAt || task.personalCompletedAt);
    items.set("duty:"+task.id,{ title:task.title,label,done,signature: JSON.stringify([
      task.title, task.assigneeId, label, task.visibility, task.dueOn, task.calendar?.startOn,
      task.calendar?.startTime,task.calendar?.endTime, done,
    ]) });
  }
  for (const plan of plans) {
    if (plan.assigneeId !== actorId || plan.requesterId === actorId) continue;
    const key = "dot:"+plan.id;
    items.set(key,{title:plan.dotTitle, label:"점 업무 배정", done:plan.done, signature:JSON.stringify([
      plan.caseTitle,plan.dotTitle,plan.startOn,plan.dueOn,plan.done,plan.requesterId,plan.note,reminders.get(key),
    ])});
  }
  for (const item of help) {
    const row = item.request;
    items.set(item.key,{ title:item.title, label:row.senderId===actorId?"협조 답변":"자료 요청", done:item.done, signature:JSON.stringify([
      item.title,item.context,row.state,row.replyRevision,row.lastRecalledAt,reminders.get(item.key),
    ])});
  }
  return items;
}

export function assignmentChanges(previous:Snapshot, next:Snapshot) {
  const result:Update[] = [];
  for (const [key,item] of next) {
    const prior = previous.get(key);
    if ((!prior && item.done) || prior?.signature === item.signature) continue;
    const text = !prior ? "새 " + item.label : item.done && !prior.done ? "완료" :
      prior.done && !item.done ? "다시 진행" : item.label + " 변경";
    result.push({key,text,title:item.title});
  }
  return result;
}

export function useTodayUpdates(sources: Sources, help:ReceivedHelpRow[], priority:StaffReminder[], ready:boolean) {
  const baseline = useRef<{day:string; items:Snapshot} | undefined>(undefined);
  const [marks,setMarks] = useState<Map<string, string>>(new Map());
  const [notice,setNotice] = useState("");
  const clearNotice = useRef<number | undefined>(undefined);
  const clearMarks = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    window.clearTimeout(clearNotice.current);
    window.clearTimeout(clearMarks.current);
  }, []);
  useEffect(() => {
    if (!ready) return;
    const previous = baseline.current;
    const items = assignmentSnapshot(sources,help,priority);
    baseline.current = {day:sources.today,items};
    if (!previous || previous.day !== sources.today) {
      if (previous) { setMarks(new Map()); setNotice(""); }
      return;
    }
    const updates = assignmentChanges(previous.items, items);
    const removed = [...previous.items].filter(([key,item])=>!item.done && !items.has(key)).length;
    if (!updates.length && !removed) return;
    const first = updates[0];
    const more = updates.length - 1 + removed;
    setNotice(first ? first.text+" · "+first.title+(more ? " 외 "+more+"건" : "") : "업무 목록에서 "+removed+"건 제외");
    setMarks(old => {
      const next = new Map([...old].filter(([key])=>items.has(key)));
      updates.forEach(item => next.set(item.key,item.text));
      return next;
    });
    window.clearTimeout(clearNotice.current);
    window.clearTimeout(clearMarks.current);
    clearNotice.current = window.setTimeout(()=>setNotice(""),statusToastDuration);
    clearMarks.current = window.setTimeout(()=>setMarks(new Map()), 60_000);
  }, [ready, sources.tasks, sources.sharedTasks, sources.actorId, sources.plans, sources.today, help, priority]);
  return {marks,notice};
}
