import { shareDirectory } from "./share-directory-search";
import { useEffect, useRef, useState } from "react";
import type { SharedDutyList } from "./shared-staff-duty-api";
import type { DutyAssignee } from "./shared-duty-assignees";
import "./shared-duty-disclosure.css";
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
  onShare?: (value: boolean) => void;
  existing?: DutyAssignee[];
};

export function DutyRegistrationPeople({ people, actorId, actorName, canAssign, primaryId,
  team, shared, coworkerIds, onPrimary, onCoworkers, onShare, existing }: Props) {
  const [query, setQuery] = useState("");
  const ownerPanel = useRef<HTMLDetailsElement>(null);
  const participantsPanel = useRef<HTMLDetailsElement>(null);
  // Assigned coworkers outside this staff member's picker scope must still be
  // visible and removable. Do not offer them as new primary candidates.
  const retained = existing?.slice(1).filter(person => !people.some(option => option.id === person.id)) ?? [];
  const candidates = [...people, ...retained.map(person => ({...person,team:null}))].filter(person => person.id !== primaryId);
  const selected = candidates.filter(person => coworkerIds.includes(person.id));
  const missingCoworker = coworkerIds.some(id => !selected.some(person => person.id === id));
  const primaryName = primaryId === actorId ? actorName : people.find(person => person.id === primaryId)?.name
    ?? existing?.find(person=>person.id===primaryId)?.name;
  const participantIds = new Set(selected.map(person => person.id));
  if (primaryId) participantIds.add(primaryId);
  const matches = shareDirectory(candidates, query);

  useEffect(() => {
    if (canAssign && !primaryId && ownerPanel.current) ownerPanel.current.open = true;
  }, [canAssign, primaryId]);
  useEffect(() => {
    if (missingCoworker && participantsPanel.current) participantsPanel.current.open = true;
  }, [missingCoworker]);

  const primary = <label>대표 담당자<select required value={primaryId} onChange={event => {
        setQuery("");
        onPrimary(event.currentTarget.value);
      }}>
        <option value="" disabled>대표 담당자 선택</option>
        {existing?.[0] && !people.some(person => person.id === existing[0].id) &&
          <option value={existing[0].id}>{existing[0].name} · 기존 담당자</option>}
        {people.map(person => <option key={person.id} value={person.id}>
          {person.name}{person.id === actorId ? " · 본인" : person.team ? " · " + person.team : ""}
        </option>)}
      </select></label>;
  return <div className="duty-registration-people">
    {!existing && <p className="duty-registration-sharing-guide">
      ‘참여자’에서 추가한 직원은 저장 후 공동 담당자가 됩니다. 팀 공개는 별도 설정입니다.
      진행 단계가 있는 업무는 저장 후 상세의 <strong>공유·협조</strong>에서 일부만 공유하거나 자료를 요청할 수 있습니다.
    </p>}
    {canAssign && (existing ? primary : <details ref={ownerPanel} className="duty-disclosure duty-registration-owner"
      onInvalidCapture={event => { event.currentTarget.open = true; }}>
      <summary><span>담당자 변경</span>{primaryId !== actorId && <small>{primaryName || "선택 필요"}</small>}</summary>
      {primary}
    </details>)}
    <details ref={participantsPanel} open={!!existing} className="duty-disclosure duty-disclosure-count duty-registration-sharing">
      <summary><span>{existing ? "공동 담당자" : "참여자"}</span><small>{existing ? coworkerIds.length : participantIds.size}명{shared && team ? " · 팀 공유" : ""}{missingCoworker ? " · 재선택 필요" : ""}</small></summary>
      <p>{existing ? "공동 담당을 해제해도 별도로 공개한 팀과 자료 권한은 유지됩니다." :
        "참여자는 업무 전체를 함께 맡습니다. 자료만 필요하면 저장 후 업무 상세의 공유·협조에서 요청하세요."}</p>
      {primaryId && <p className="duty-registration-participant"><strong>대표 담당자</strong> {primaryName}{primaryId === actorId ? " · 본인" : ""}</p>}
      {selected.length > 0 && <p className="duty-registration-participant"><strong>공동 담당자</strong> {selected.map(person => person.name).join(", ")}</p>}
      {(candidates.length > 0 || missingCoworker) && <fieldset className="duty-registration-coworkers">
        <legend>함께 수행할 직원</legend>
        {candidates.length > 8 && <label>직원 검색<input type="search" value={query} placeholder="이름 또는 팀"
          onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault(); }}
          onChange={event => setQuery(event.currentTarget.value)} /></label>}
        {!!query && <small role="status">검색 결과 {matches.length}명 <button type="button" onClick={()=>setQuery("")}>검색어 지우기</button></small>}
        <div className="duty-registration-candidates">
          {matches.map(person => <label key={person.id}>
            <input type="checkbox" checked={coworkerIds.includes(person.id)} onChange={event =>
              onCoworkers(event.currentTarget.checked ? [...coworkerIds, person.id] : coworkerIds.filter(id => id !== person.id))} />
            <span>{person.name}{person.team && <small>{person.team}</small>}</span>
          </label>)}
          {!matches.length && <p>검색 결과가 없습니다.</p>}
        </div>
        {missingCoworker && <p role="alert">선택했던 직원의 배정 가능 여부가 변경되었습니다. 공동 담당 선택을 해제하고 다시 지정해 주세요.</p>}
        {!!coworkerIds.length && <button type="button" className="duty-registration-clear" onClick={() => onCoworkers([])}>공동 담당 선택 해제</button>}
      </fieldset>}
      {team && onShare && <label className="duty-registration-team"><input type="checkbox" checked={shared}
        onChange={event => onShare(event.currentTarget.checked)} /><span>같은 팀에 공유<small>{team} 팀원이 업무를 볼 수 있습니다.</small></span></label>}
    </details>
  </div>;
}
