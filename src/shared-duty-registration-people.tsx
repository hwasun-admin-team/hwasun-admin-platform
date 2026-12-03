import { useState } from "react";
import type { SharedDutyList } from "./shared-staff-duty-api";
import "./shared-duty-registration-people.css";

type Props = {
  people: SharedDutyList["assignees"];
  actorId: string;
  actorName: string;
  canAssign: boolean;
  primaryId: string;
  team?: string | null;
  shared: boolean;
  coworkerIds: string[];
  onPrimary: (id: string) => void;
  onCoworkers: (ids: string[]) => void;
  onShare: (value: boolean) => void;
};

export function DutyRegistrationPeople({ people, actorId, actorName, canAssign, primaryId,
  team, shared, coworkerIds, onPrimary, onCoworkers, onShare }: Props) {
  const [query, setQuery] = useState("");
  const candidates = people.filter(person => person.id !== primaryId);
  const selected = candidates.filter(person => coworkerIds.includes(person.id));
  const missingCoworker = selected.length !== coworkerIds.length;
  const search = query.trim().toLocaleLowerCase("ko");
  const matches = candidates.filter(person => !search || (person.name + " " + (person.team ?? "")).toLocaleLowerCase("ko").includes(search));
  const coworkerNames = selected.slice(0, 2).map(person => person.name).join(", ");
  const summary = [
    selected.length ? "공동 담당 " + coworkerNames + (selected.length > 2 ? ` 외 ${selected.length - 2}명` : "") : "",
    shared && team ? team + "에 공유" : "",
  ].filter(Boolean).join(" · ");

  return <div className="duty-registration-people">
    {canAssign ? <label>대표 담당자<select required value={primaryId} onChange={event => {
      setQuery("");
      onPrimary(event.currentTarget.value);
    }}>
      <option value="" disabled>대표 담당자 선택</option>
      {people.map(person => <option key={person.id} value={person.id}>
        {person.name}{person.id === actorId ? " · 본인" : person.team ? " · " + person.team : ""}
      </option>)}
    </select></label> : <div className="duty-registration-primary">
      <span>대표 담당자</span><strong>{actorName} · 본인</strong>
    </div>}
    {(team || candidates.length > 0 || missingCoworker) && <details className="duty-registration-sharing">
      <summary>협업·팀 공유{summary && <small>{summary}</small>}</summary>
      {(candidates.length > 0 || missingCoworker) && <fieldset className="duty-registration-coworkers">
        <legend>함께 수행할 직원</legend>
        {candidates.length > 8 && <label>직원 검색<input type="search" value={query} placeholder="이름 또는 팀"
          onChange={event => setQuery(event.currentTarget.value)} /></label>}
        <div className="duty-registration-candidates">
          {matches.map(person => <label key={person.id}>
            <input type="checkbox" checked={coworkerIds.includes(person.id)} onChange={event =>
              onCoworkers(event.currentTarget.checked ? [...coworkerIds, person.id] : coworkerIds.filter(id => id !== person.id))} />
            <span>{person.name}{person.team && <small>{person.team}</small>}</span>
          </label>)}
          {!matches.length && <p>검색 결과가 없습니다.</p>}
        </div>
        {missingCoworker && <p role="status">선택했던 직원의 배정 가능 여부가 변경되었습니다. 선택을 해제하고 다시 지정해 주세요.</p>}
        {!!coworkerIds.length && <button type="button" className="duty-registration-clear" onClick={() => onCoworkers([])}>공동 담당 선택 해제</button>}
      </fieldset>}
      {team && <label className="duty-registration-team"><input type="checkbox" checked={shared}
        onChange={event => onShare(event.currentTarget.checked)} /><span>같은 팀에 공유<small>{team} 팀원이 업무를 볼 수 있습니다.</small></span></label>}
    </details>}
  </div>;
}
