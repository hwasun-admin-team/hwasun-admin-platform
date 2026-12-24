import { useId } from "react";

export const choices = [
  { id: "inbox", label: "협조함", hint: "주고받은 점 업무·자료 요청" },
  { id: "late", label: "기한 지난 업무", hint: "최근 13일간 기한을 넘긴 내 업무" },
  { id: "shared", label: "공유 업무", hint: "공동 담당·팀 공개 업무" },
  { id: "search", label: "업무 검색", hint: "상단에서 업무명·초성 검색" },
] as const;
export type Tool = typeof choices[number]["id"];
const features = [...choices, { id: "assistant", label: "업무 도우미", hint: "대화로 업무 찾기와 초안 작성" }] as const;
type Feature = typeof features[number]["id"];
type Shortcut = Exclude<Tool, "search">;
export type TodayPreferences = { enabled: Record<Feature, boolean>; shortcuts: Shortcut[] };
const defaults: TodayPreferences = {
  enabled: { inbox: true, late: true, shared: true, search: false, assistant: true },
  shortcuts: [],
};

function read(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? "null"); }
  catch { return null; }
}

function shortcuts(value: unknown): Shortcut[] {
  return choices.flatMap(({ id }) => id !== "search" && Array.isArray(value) && value.includes(id) ? [id] : []);
}

export function readTodayPreferences(scope: string): TodayPreferences {
  const saved = read(scope + ":today-tools:v2");
  if (saved && typeof saved === "object" && "enabled" in saved && "shortcuts" in saved
    && saved.enabled && typeof saved.enabled === "object") {
    const enabled = { ...defaults.enabled };
    for (const {id} of features) {
      const value = (saved.enabled as Record<string, unknown>)[id];
      if (typeof value === "boolean") enabled[id] = value;
    }
    return { enabled, shortcuts: shortcuts(saved.shortcuts) };
  }
  // v1 saved only the shortcut row. The inbox, overdue and shared sections
  // were already on, even for a user who had not added any shortcuts.
  const old = read(scope + ":today-tools:v1");
  return {
    enabled: { ...defaults.enabled, search: Array.isArray(old) && old.includes("search") },
    shortcuts: shortcuts(old),
  };
}

export function activeFeatureNames({enabled}: TodayPreferences) {
  return features.filter(({id}) => enabled[id]).map(({label}) => label);
}

export function TodayToolSettings({ preferences, onChange, temporary }: {
  preferences: TodayPreferences;
  onChange: (next: TodayPreferences) => void;
  temporary: boolean;
}) {
  const prefix = useId();
  const count = activeFeatureNames(preferences).length;
  function toggle(id: Feature, checked: boolean) {
    onChange({ ...preferences, enabled: { ...preferences.enabled, [id]: checked } });
  }
  function shortcut(id: Shortcut, checked: boolean) {
    const list = preferences.shortcuts;
    onChange({ ...preferences, shortcuts: checked ? [...list, id] : list.filter(key => key !== id) });
  }
  return <>
    <div className="tt-options">
      <div className="tt-settings-summary">
        <strong>표시할 기능</strong>
        <span aria-live="polite">사용 중 {count}/{features.length}</span>
      </div>
      <p>변경 즉시 반영됩니다. 상단 바로가기를 켜면 목록 버튼이 위로 이동합니다.</p>
      <div className="tt-features">
        {features.map(({id,label,hint}) => {
          const on = preferences.enabled[id];
          return <div key={id} className="tt-feature" data-on={on}>
            <label className="tt-feature-main">
              <span><strong>{label}</strong><small id={prefix + id}>{hint}</small></span>
              <span className="tt-switch">
                <input type="checkbox" role="switch" aria-label={label} aria-describedby={prefix + id}
                  checked={on} onChange={event => toggle(id, event.currentTarget.checked)} />
                <span aria-hidden="true">{on ? "ON" : "OFF"}</span>
              </span>
            </label>
            {id !== "search" && id !== "assistant" && on && <label className="tt-feature-shortcut">
              <input type="checkbox" checked={preferences.shortcuts.includes(id)} aria-label={label + " 상단 바로가기"}
                onChange={event => shortcut(id, event.currentTarget.checked)} />
              상단 바로가기
            </label>}
          </div>;
        })}
      </div>
    </div>
    {temporary && <div role="alert" className="today-warning tt-save-warning">
      <span>설정을 저장하지 못해 이 창에서만 적용합니다.</span>
      <button type="button" onClick={() => onChange(preferences)}>다시 저장</button>
    </div>}
    <div className="tt-actions">
      <button type="button" onClick={() => onChange(defaults)}>기본값으로</button>
    </div>
  </>;
}
