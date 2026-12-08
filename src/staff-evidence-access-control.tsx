import { useEffect, useId, useRef, useState } from "react";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { evidenceScopes, type EvidenceAccessApi, type EvidencePermissions, type EvidencePerson, type EvidencePolicy,
  type EvidenceTarget, type EvidenceVisibility } from "./staff-evidence-access";
import "./staff-evidence-access.css";

type Props = EvidenceTarget & {
  fileName: string; file: EvidencePermissions; api: EvidenceAccessApi; disabled?: boolean; responseOriginal?: boolean;
};
const message = (e: unknown) => e instanceof Error ? e.message : "공개 범위를 확인하지 못했습니다.";

export function EvidenceAccessControl(props: Props) {
  return <ScopedControl key={props.source + "/" + props.parentId + "/" + props.fileId} {...props} />;
}

function ScopedControl({source, parentId, fileId, fileName, file, api, disabled, responseOriginal = file.isResponseOriginal === true}: Props) {
  const [open, setOpen] = useState(false);
  const [display, setDisplay] = useState<EvidenceVisibility>();
  const [notice, setNotice] = useState("");
  const opener = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  useEffect(() => {
    setDisplay(undefined);
    return api?.subscribe((target, value) => {
      if (target.source === source && target.parentId === parentId && target.fileId === fileId) setDisplay(value);
    });
  }, [api, source, parentId, fileId, file.visibilityMode]);
  const visibility = display ?? file.visibilityMode ?? "private";
  const label = visibility === "private" ? responseOriginal ? "요청 당사자 공개" : "비공개" : evidenceScopes[visibility];
  function close() {
    setOpen(false);
    requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
  }
  return <div className="evidence-access">
    {file.canManageAccess === true ? <button ref={opener} type="button" className="evidence-access-trigger"
      disabled={disabled || open} aria-label={fileName + " 공개 범위 변경 · " + label}
      aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => { setOpen(true); setNotice(""); }}>
      {label} · 범위 변경
    </button> : <small>자료 공개 범위 · {label}</small>}
    {open && file.canManageAccess === true && <PolicyEditor key={panelId} panelId={panelId} api={api} source={source} parentId={parentId} fileId={fileId}
      fileName={fileName} disabled={disabled} responseOriginal={responseOriginal} close={close} onSaved={policy => {
        setDisplay(policy.visibility);
        setNotice("원본 공개 범위를 저장했습니다.");
        close();
      }} />}
    {notice && <small role="status">{notice}</small>}
  </div>;
}

function PolicyEditor({panelId, fileName, api, source, parentId, fileId, disabled, responseOriginal, close, onSaved}:
  Omit<Props, "file"> & {panelId: string; close: () => void; onSaved: (policy: EvidencePolicy) => void}) {
  const [policy, setPolicy] = useState<EvidencePolicy>();
  const [visibility, setVisibility] = useState<EvidenceVisibility>("private");
  const [ids, setIds] = useState<string[]>([]);
  const [people, setPeople] = useState<EvidencePerson[]>();
  const [error, setError] = useState("");
  const [peopleError, setPeopleError] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0), [rosterAttempt, setRosterAttempt] = useState(0);
  const alive = useRef(false), saving = useRef(false);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    alive.current = true;
    panel.current?.focus({preventScroll: true});
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    let current = true;
    setPolicy(undefined); setError("");
    void api.get({source, parentId, fileId}).then(row => {
      if (current) { setPolicy(row); setVisibility(row.visibility); setIds(row.recipientIds); }
    }).catch(e => { if (current) setError(message(e)); });
    return () => { current = false; };
  }, [api, source, parentId, fileId, attempt]);
  const choosePeople = visibility === "selected" && policy?.canManage === true;
  useEffect(() => {
    let current = true;
    setPeople(undefined); setPeopleError("");
    if (choosePeople) void api.people({source, parentId, fileId}).then(rows => { if (current) setPeople(rows); })
      .catch(e => { if (current) setPeopleError(message(e)); });
    return () => { current = false; };
  }, [api, source, parentId, fileId, choosePeople, rosterAttempt]);

  const dirty = !!policy && (policy.visibility !== visibility || visibility === "selected" && policy.recipientIds.join() !== ids.join());
  const valid = visibility !== "selected" || !!people && ids.length > 0 && ids.every(id => people.some(person => id === person.id));
  async function save() {
    if (saving.current || disabled || !policy?.canManage || !valid || !dirty) return false;
    saving.current = true; setBusy(true); setError("");
    try {
      const result = await api.save({source,parentId,fileId}, visibility, ids, policy.revision);
      if (!alive.current) return false;
      onSaved(result);
      return true;
    } catch (e) {
      if (alive.current) setError(message(e));
      return false;
    } finally { saving.current = false; if (alive.current) setBusy(false); }
  }
  useCalendarDrawerDraft({dirty, busy, label: fileName + " 공개 범위 저장", canSave: valid, discard: close, save});
  function select(id: string, checked: boolean) {
    setIds(previous => checked ? [...new Set([...previous, id])].sort() : previous.filter(value => value !== id));
  }
  return <section id={panelId} ref={panel} tabIndex={-1} className="evidence-access-panel" aria-label={fileName + " 원본 공개 범위"}>
    {policy?.canManage && <fieldset disabled={disabled || busy}>
      <legend>원본 공개 범위</legend>
      {(Object.keys(evidenceScopes) as EvidenceVisibility[]).map(value =>
        <label key={value}><input type="radio" name={panelId} checked={visibility === value}
          onChange={() => setVisibility(value)} />{value === "private" && responseOriginal ? "요청 당사자만" : evidenceScopes[value]}</label>)}
      {responseOriginal ? <small>제출된 답변은 요청 당사자와 기관 관리자가 열람합니다.</small>
        : visibility === "private" && <small>담당자와 기관 관리자가 볼 수 있습니다.</small>}
      {visibility === "project" && <small>같은 기관에서 접근이 허용된 직원에게 이 원본이 공개됩니다.</small>}
      {visibility === "selected" && <fieldset className="evidence-access-people"><legend>공개할 직원</legend>
        {peopleError ? <p role="alert">{peopleError} <button type="button" onClick={() => setRosterAttempt(n => n + 1)}>직원 다시 조회</button></p>
          : !people ? <small role="status">직원 조회 중</small> : !people.length && <small>선택할 직원이 없습니다.</small>}
        {people?.map(person => <label key={person.id}><input type="checkbox" checked={ids.includes(person.id)}
          onChange={e => select(person.id, e.currentTarget.checked)} />{person.name}{person.team && " · " + person.team}</label>)}
        {people && ids.filter(id => !people.some(p => p.id === id)).map(id => <label key={id}><input type="checkbox" checked
          onChange={() => select(id, false)} />현재 명단에 없는 직원 · 선택 해제</label>)}
      </fieldset>}
    </fieldset>}
    {!policy && !error && <span role="status">공개 범위 조회 중</span>}
    {policy?.canManage === false && <p role="status">현재 계정으로 변경할 수 없습니다.</p>}
    {error && <p role="alert">{error} <button type="button" disabled={busy} onClick={() => setAttempt(n => n + 1)}>최신 범위 다시 조회</button></p>}
    <div className="evidence-access-actions">
      {policy?.canManage && <button type="button" disabled={disabled || busy || !dirty || !valid} onClick={() => void save()}>공개 범위 저장</button>}
      <button type="button" disabled={busy} onClick={close}>{dirty ? "변경 취소" : "닫기"}</button>
    </div>
  </section>;
}
