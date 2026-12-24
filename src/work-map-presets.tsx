import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { SharedDuty } from "./shared-staff-duty-api";
import { SharedDutyError } from "./shared-staff-duty-api";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import { mapSearchText } from "./staff-workflow-map-layout";
import { projectWorkflowMap, type WorkflowMapSnapshot } from "./staff-workflow-map";
import { presetSelectionLimit, type WorkMapPreset, type WorkMapRegistrationItem } from "./staff-workflow-presets-api";
import { WorkMapCalendarRegister } from "./work-map-actions";
import "./work-map-presets.css";

type Api = ReturnType<typeof createStaffWorkflowApi>;
type PresetProps = {
  api: Api; selected: readonly WorkMapRegistrationItem[]; tasks: readonly SharedDuty[]; locked?: boolean;
  onApply: (items: WorkMapRegistrationItem[], additive: boolean) => void;
  onPendingChange?: (pending: boolean) => void;
};

export function WorkMapPresets(props: PresetProps) {
  const [open,setOpen] = useState(false);
  return <details className="work-map-presets" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>내 프리셋</summary>
    {open && <PresetPicker {...props} />}
  </details>;
}

function PresetPicker({api,selected,tasks,locked,onApply,onPendingChange}: PresetProps) {
  const [read,setRead] = useState<{api: Api; rows: WorkMapPreset[]}>();
  const [refresh,setRefresh] = useState(0);
  const [loading,setLoading] = useState(true);
  const [id,setId] = useState("");
  const [name,setName] = useState("");
  const [editing,setEditing] = useState<"new"|"rename"|"replace"|"archive"|null>(null);
  const [busy,setBusy] = useState(false);
  const saving = useRef(false);
  const activeApi = useRef<Api | null>(api);
  useEffect(() => {
    activeApi.current = api;
    return () => { activeApi.current = null; };
  },[api]);
  const [error,setError] = useState("");
  const [message,setMessage] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    void api.map.presets.list().then(rows => {
      if (active) setRead({api,rows});
    }, cause => {
      if (active) {
        setRead(undefined);
        setError(cause instanceof Error ? cause.message : "프리셋을 불러오지 못했습니다.");
      }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [api,refresh]);
  const rows = read?.api === api ? read.rows : undefined;
  const current = rows?.find(row => row.id === id);
  const disabled = locked || busy || loading;
  const sizeOK = selected.length > 0 && selected.length <= presetSelectionLimit;
  const unchanged = current && !current.unavailableCount && current.items.length === selected.length &&
    current.items.every((item,i) => selected[i].id === item.id);
  const unionSize = current ? new Set([...current.items, ...selected].map(v => v.id)).size : 0;

  function choose(value: string) {
    setId(value); setEditing(null); setName(""); setError(""); setMessage("");
  }
  function begin(mode: NonNullable<typeof editing>) {
    setEditing(mode); setName(mode === "rename" ? current?.title ?? "" : ""); setError(""); setMessage("");
  }
  async function save() {
    if (saving.current || disabled || !editing) return;
    saving.current = true; setBusy(true); onPendingChange?.(true); setError(""); setMessage("");
    try {
      let saved: string;
      if (editing === "new") saved = await api.map.presets.saveSelection(null,selected,tasks,name);
      else {
        if (!current) return;
        if (editing === "rename") saved = await api.map.presets.rename(current,name);
        else if (editing === "replace") saved = await api.map.presets.saveSelection(current,selected,tasks);
        else { await api.map.presets.archive(current); saved = ""; }
      }
      setId(saved); setMessage(editing === "archive" ? "프리셋을 보관했습니다." : "프리셋을 저장했습니다.");
      setEditing(null); setName(""); setRefresh(value => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "프리셋을 저장하지 못했습니다.");
      if (cause instanceof SharedDutyError && cause.code !== "unavailable") {
        setEditing(null);
        setRefresh(value => value + 1);
      }
    } finally { saving.current = false; setBusy(false); onPendingChange?.(false); }
  }
  async function apply(additive: boolean) {
    if (!current || disabled || saving.current) return;
    saving.current = true; setBusy(true); setMessage(""); setError(""); onPendingChange?.(true);
    try {
      const rows = await api.map.presets.list();
      if (activeApi.current !== api) return;
      setRead({api,rows});
      const fresh = rows.find(row => row.id === current.id);
      if (!fresh) {
        setId(""); setEditing(null); setMessage("보관된 프리셋입니다. 다른 프리셋을 선택해 주세요.");
        return;
      }
      // A stale checklist index can now point to a different task. An authorization
      // change can also hide a former member. Use only freshly resolved members.
      const present = new Set(fresh.items.map(item => item.id));
      const removed = new Set(current.items.filter(item => !present.has(item.id)).map(item => item.id));
      const next = new Map((additive ? selected : []).filter(item => !removed.has(item.id)).map(item => [item.id,item]));
      for (const item of fresh.items) next.set(item.id,item);
      if (next.size > presetSelectionLimit) {
        setError("이번 등록에는 최대 100개까지 선택할 수 있습니다.");
        return;
      }
      onApply([...next.values()],false);
      const omitted = fresh.unavailableCount ? " 사용할 수 없는 업무 " + fresh.unavailableCount + "개는 제외했습니다." : "";
      setMessage(fresh.title + (additive ? "의 업무를 선택에 더했습니다." : "의 업무를 불러왔습니다.") + omitted);
    } catch (cause) {
      if (activeApi.current !== api) return;
      setRead(undefined); setName(""); setEditing(null);
      setError(cause instanceof Error ? cause.message : "현재 사용할 수 있는 프리셋을 확인하지 못했습니다.");
    } finally {
      saving.current = false;
      if (activeApi.current === api) setBusy(false);
      onPendingChange?.(false);
    }
  }
  return <section className="work-map-preset-picker" aria-label="개인 업무 프리셋" aria-busy={loading || busy}>
    {loading && <p role="status">프리셋을 불러오는 중입니다.</p>}
    {rows && <>
      {!!rows.length && <>
        <label>프리셋 선택<select value={current?.id ?? ""} disabled={disabled} onChange={event => choose(event.target.value)}>
          <option value="">프리셋 선택</option>{rows.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
        </select></label>
        {current && <>
          <p>{current.items.length}개 업무{current.unavailableCount > 0 && " · 사용할 수 없는 업무 " + current.unavailableCount + "개"}</p>
          <div className="work-map-preset-buttons">
            <button type="button" disabled={disabled || !current.items.length} onClick={() => void apply(false)}>프리셋 불러오기</button>
            <button type="button" disabled={disabled || !current.items.length || !selected.length || unionSize === selected.length || unionSize > presetSelectionLimit}
              onClick={() => void apply(true)}>현재 선택에 더하기</button>
          </div>
          {unionSize > presetSelectionLimit && <p role="status">이번 등록에는 최대 100개까지 선택할 수 있습니다.</p>}
          <details className="work-map-preset-manage"><summary>프리셋 관리</summary>
            <div className="work-map-preset-buttons">
              <button type="button" disabled={disabled} onClick={() => begin("rename")}>이름 변경</button>
              <button type="button" disabled={disabled || !sizeOK || !!unchanged} onClick={() => begin("replace")}>선택으로 구성 변경</button>
              <button type="button" disabled={disabled} onClick={() => begin("archive")}>프리셋 보관</button>
            </div>
          </details>
        </>}
      </>}
      {!rows.length && <p>저장한 프리셋이 없습니다.</p>}
      {editing !== "new" && <button type="button" className="work-map-preset-new" disabled={disabled || !sizeOK}
        onClick={() => begin("new")}>선택한 업무로 새 프리셋</button>}
      {editing && (editing === "new" || current) && <form aria-label="프리셋 편집" className="work-map-preset-form"
        onSubmit={event => {event.preventDefault(); void save();}}>
        {(editing === "new" || editing === "rename") &&
          <label>프리셋 이름<input autoFocus required maxLength={120} disabled={disabled} value={name} onChange={event => setName(event.target.value)} /></label>}
        {editing === "replace" && <p>‘{current!.title}’의 구성을 현재 선택한 {selected.length}개 업무로 저장합니다.
          {current!.unavailableCount > 0 && " 확인할 수 없는 기존 업무도 구성에서 빠집니다."}</p>}
        {editing === "archive" && <p>‘{current!.title}’을 내 프리셋 목록에서 보관 처리합니다.</p>}
        <div className="work-map-preset-buttons"><button type="button" disabled={disabled} onClick={() => setEditing(null)}>취소</button>
          <button type="submit" disabled={disabled || ((editing === "new" || editing === "rename") && !name.trim()) ||
            (editing === "rename" && name.trim() === current?.title) || ((editing === "new" || editing === "replace") && !sizeOK)}>
            {editing === "archive" ? "보관 확인" : "프리셋 저장"}</button></div>
      </form>}
    </>}
    {error && <p role="alert">{error} <button type="button" disabled={busy || loading}
      onClick={() => {setError(""); setRefresh(n => n + 1);}}>프리셋 다시 조회</button></p>}
    {message && <p role="status">{message}</p>}
  </section>;
}

type CalendarProps = {
  onRegistered?: (result: import("./staff-workflow-whiteboard").WorkflowMapRegistration) => void;
  api: Api; tasks: readonly SharedDuty[]; today: string; locked?: boolean; children: ReactNode;
  onPendingChange: (busy: boolean) => void; onChanged: () => void;
  initialItem?: WorkMapRegistrationItem;
  dotSuggestions?: readonly { item: WorkMapRegistrationItem; label: string; fill?: () => void }[];
};

export function CalendarPresetRegistration({children,onModeChange,dotSuggestions,initialItem,...props}: CalendarProps & { onModeChange?: (preset: boolean) => void }) {
  const [source,setSource] = useState(initialItem);
  const [open,setOpen] = useState(!!initialItem);
  const [visited,setVisited] = useState(!!initialItem);
  return <>
    {!open && !!dotSuggestions?.length && <label className="shared-quick-dot-suggestions">다시 등록할 점 업무
      <select value="" disabled={props.locked} onChange={event => {
        const selected = dotSuggestions.find(choice => choice.item.id === event.currentTarget.value);
        if (!selected) return;
        if (selected.fill) {
          selected.fill();
          return;
        }
        setSource(selected.item); setVisited(true); setOpen(true); onModeChange?.(true);
      }}>
        <option value="">새로 입력</option>
        {dotSuggestions.map(choice => <option key={choice.item.id} value={choice.item.id}>{choice.label}</option>)}
      </select>
    </label>}
    <div hidden={open}>{children}</div>
    <div className="work-map-registration-mode" role="group" aria-label="업무 등록 방법">
      <button type="button" disabled={props.locked} aria-pressed={!open} onClick={() => { setOpen(false); onModeChange?.(false); }}>직접 등록</button>
      <button type="button" disabled={props.locked} aria-pressed={open} onClick={() => {setVisited(true);setOpen(true);onModeChange?.(true);}}>내 프리셋으로 등록</button>
    </div>
    {visited && <div hidden={!open}><CalendarPresetEditor key={source?.id ?? ""} {...props} initialItem={source} /></div>}
  </>;
}

function CalendarPresetEditor(props: Omit<CalendarProps,"children">) {
  const [selected,setSelected] = useState<WorkMapRegistrationItem[]>(() => props.initialItem ? [props.initialItem] : []);
  const [apiForItems,setApiForItems] = useState(props.api);
  if (apiForItems !== props.api) { setApiForItems(props.api); setSelected([]); }
  function apply(items: WorkMapRegistrationItem[], additive: boolean) {
    setSelected(previous => {
      if (!additive) return items;
      const additions = new Map([...previous,...items].map(item => [item.id,item]));
      return [...additions.values()];
    });
  }
  return <div className="work-map-calendar-presets">
    {!props.initialItem && <PresetPicker {...props} selected={selected} onApply={apply} />}
    <WorkMapCalendarRegister {...props} selectedNodes={selected} nodes={selected} initiallyOpen
      onRemove={id => setSelected(previous => previous.filter(item => item.id !== id))}
      onSelectDropped={ids => setSelected(previous => previous.filter(item => ids.includes(item.id)))} />
    <ExtraRegistrationItems {...props} selected={selected} onAdd={item => apply([item],true)} />
    {props.initialItem && <PresetPicker {...props} selected={selected} onApply={apply} />}
  </div>;
}

function ExtraRegistrationItems({api,tasks,today,locked,selected,onAdd}: {
  api: Api; tasks: readonly SharedDuty[]; today: string; locked?: boolean; selected: WorkMapRegistrationItem[];
  onAdd: (item: WorkMapRegistrationItem) => void;
}) {
  const [open,setOpen] = useState(false);
  const [search,setSearch] = useState("");
  const [id,setId] = useState("");
  const [read,setRead] = useState<{api: Api; snapshot: WorkflowMapSnapshot}>();
  const [error,setError] = useState("");
  const [retry,setRetry] = useState(0);
  useEffect(() => {
    if (!open || read?.api === api) return;
    let active = true;
    setError("");
    void api.map.overview().then(snapshot => { if (active) setRead({api,snapshot}); }, cause => {
      if (active) setError(cause instanceof Error ? cause.message : "추가할 업무 목록을 읽지 못했습니다.");
    });
    return () => { active = false; };
  },[api,open,retry,read]);
  const graph = useMemo(() => read?.api === api ? projectWorkflowMap(read.snapshot,tasks,{ start:today,end:today }) : undefined,[api,read,tasks,today]);
  const choices = useMemo(() => {
    const byId = new Map(graph?.nodes.map(node => [node.id,node]));
    return graph?.nodes.map(node => {
      const parents = [];
      const root = byId.get("duty:" + node.dutyId);
      if (root && root.id !== node.id) parents.push(root.title);
      const stage = node.dotKey && byId.get(root?.id + "/stage:" + node.stepKey);
      if (stage) parents.push(stage.title);
      const context = parents.length ? parents.join(" › ") : node.section;
      const label = [node.title, context, node.date].filter(Boolean).join(" · ");
      return {node,label,search:mapSearchText([label,node.assigneeName].join(" "))};
    }) ?? [];
  },[graph]);
  const selectedIds = new Set(selected.map(item => item.id));
  const query = mapSearchText(search);
  const candidates = choices.filter(choice => !selectedIds.has(choice.node.id) && choice.search.includes(query));
  const options = candidates.slice(0,100);
  const item = options.find(choice => choice.node.id === id)?.node;
  const disabled = locked || selected.length >= presetSelectionLimit;
  return <details className="work-map-preset-extra" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>이번 등록에 업무 추가</summary>
    {open && <>
      {error ? <p role="alert">{error} <button type="button" onClick={() => setRetry(n => n + 1)}>다시 조회</button></p> :
        !graph ? <p role="status">추가할 업무를 불러오는 중입니다.</p> :
        <>
          <label>업무 찾기<input type="search" value={search} disabled={disabled} onChange={event => {setSearch(event.target.value);setId("");}} /></label>
          <label>추가 업무<select value={item?.id ?? ""} disabled={disabled} onChange={event => setId(event.target.value)}>
            <option value="">업무 선택</option>{options.map(({node,label}) => <option key={node.id} value={node.id}>{label}</option>)}</select></label>
          {candidates.length > options.length && <p>검색 결과 {candidates.length}개 중 처음 100개를 표시합니다. 업무명을 더 입력해 범위를 좁힐 수 있습니다.</p>}
          <button type="button" disabled={disabled || !item} onClick={() => {
            if (!item) return;
            const revision = item.childIndex == null ? undefined : tasks.find(task => task.id === item.dutyId)?.revision;
            onAdd({...item, presetDutyRevision:revision}); setId("");
          }}>선택에 추가</button>
        </>}
    </>}
  </details>;
}
