import { useId, useMemo, useState } from "react";
import { effectiveDutyWorkType, type DutyPlan, type DutyTask } from "./staff-duty-model";
import { dutyDefaultKey } from "./staff-duty-default-changes";
import { workflowSectionKey } from "./staff-workflow-model";
import "./shared-duty-board-readonly.css";

const workTypeLabel = { primary: "주업무", secondary: "부업무" } as const;
const unclassifiedKey = ":unclassified";

export function SharedDutyBoardReadonly({ plan, defaultChanges }: { plan: DutyPlan; defaultChanges?: ReadonlyMap<string, string[]> }) {
  const [search, setSearch] = useState("");
  const [domainId, setDomainId] = useState("");
  const tableId = useId();
  const query = workflowSectionKey(search);
  const byDomain = useMemo(() => {
    const grouped = new Map<string | null, Map<string | null, DutyTask[]>>();
    for (const task of plan.tasks) {
      if (query && ![task.title, ...task.checklist.map(item => item.title)].some(title => workflowSectionKey(title).includes(query))) continue;
      let roles = grouped.get(task.domainId);
      if (!roles) {
        roles = new Map();
        grouped.set(task.domainId, roles);
      }
      const tasks = roles.get(task.roleId);
      if (tasks) tasks.push(task);
      else roles.set(task.roleId, [task]);
    }
    return grouped;
  }, [plan.tasks, query]);
  const unclassified = { id: null, title: "기타" };
  const domains = [...plan.domains, ...(plan.tasks.some(task => !task.domainId) ? [unclassified] : [])];
  const visibleDomains = domains.filter(domain => (!domainId || (domain.id ?? unclassifiedKey) === domainId) &&
    (!query || byDomain.has(domain.id)));
  const roles = [...plan.roles, { id: null, title: "미배정" }];
  const defaultChange = (taskId: string, itemId: string | null) => {
    const changes = defaultChanges?.get(dutyDefaultKey(taskId, itemId));
    return changes?.length ? <details className="staff-duty-default-change">
      <summary>현장 기본값 변경</summary>
      <p>{changes.join("\n")}</p>
    </details> : null;
  };

  return <section className="shared-duty-published-board" aria-label="기관 업무분장표 저장본">
    <div className="shared-duty-published-filters">
      <label>업무·하위업무 찾기<input type="search" aria-controls={tableId} value={search}
        onChange={event => setSearch(event.currentTarget.value)} /></label>
      <label>업무 영역<select aria-controls={tableId} value={domainId} onChange={event => setDomainId(event.currentTarget.value)}>
        <option value="">전체 영역</option>
        {domains.map(domain => <option key={domain.id ?? unclassifiedKey} value={domain.id ?? unclassifiedKey}>{domain.title}</option>)}
      </select></label>
    </div>
    {!visibleDomains.length ? <p id={tableId} role="status">{query ? "조건에 맞는 업무가 없습니다." : "표시할 업무 영역이 없습니다."}</p> :
      <div tabIndex={0} className="shared-duty-published-grid" role="region" aria-label="직책별 업무 분배표">
        <table id={tableId}>
          <caption>{plan.year}년 기관 업무분장표</caption>
          <thead><tr><th scope="col">업무 영역</th>
            {roles.map(role => <th key={role.id ?? ":unassigned"} scope="col">{role.title}</th>)}
          </tr></thead>
          <tbody>{visibleDomains.map(domain => <tr key={domain.id ?? unclassifiedKey}>
            <th scope="row">{domain.title}</th>
            {roles.map(role => {
              const tasks = byDomain.get(domain.id)?.get(role.id);
              return <td key={role.id ?? ":unassigned"}>{tasks?.length ? <ul>
                {tasks.map(task => <li key={task.id} data-published-board-task={task.id}>
                  <strong>{task.title}</strong>
                  {task.workType && <span className="shared-duty-published-kind" data-work-type={task.workType}>{workTypeLabel[task.workType]}</span>}
                  {defaultChange(task.id, null)}
                  {task.checklist.length > 0 && <ul>{task.checklist.map(item => {
                    const workType = effectiveDutyWorkType(task, item);
                    return <li key={item.id}>{item.title}
                      {workType && workType !== task.workType && <span className="shared-duty-published-kind"
                        data-work-type={workType}>{workTypeLabel[workType]}</span>}
                      {defaultChange(task.id, item.id)}
                    </li>;
                  })}</ul>}
                </li>)}
              </ul> : <span aria-label="배정 업무 없음">–</span>}</td>;
            })}
          </tr>)}</tbody>
        </table>
      </div>}
  </section>;
}
