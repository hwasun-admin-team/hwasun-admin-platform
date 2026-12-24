import { workflowDotDefaultColor, workflowDotRecurrenceLabels, type WorkflowDotSettings } from "./staff-workflow-model";
import { WorkflowActionIcon } from "./workflow-action-button";
import "./workflow-dot-settings-fields.css";

const dotColors = [
  ["검정", workflowDotDefaultColor], ["빨강", "#be4545"], ["주황", "#bc691a"], ["초록", "#27745d"], ["파랑", "#3f67ab"],
] as const;

export function WorkflowDotSettingsFields({ value, onChange, label = "점 업무", disabled, palette = false, rounds, daily }: {
  value: WorkflowDotSettings;
  onChange: (change: WorkflowDotSettings) => void;
  label?: string;
  disabled?: boolean;
  daily?: boolean;
  palette?: boolean;
  rounds?: { count: number; max: number; set: (count: number) => void };
}) {
  const color = value.color ?? workflowDotDefaultColor;
  const selected = dotColors.find(([, hex]) => hex === color.toLowerCase());
  const picker = <input type="color" aria-label={label + " 표시 색상"} disabled={disabled} value={color}
    onChange={event => onChange({ color: event.currentTarget.value })} />;
  return <div className="workflow-dot-settings-fields">
    {daily ? <span>매일 · 날짜별 완료</span> : <label>업무 구분<select aria-label={label + " 구분"} disabled={disabled} value={rounds?.count || (value.recurrence ?? "once")}
      onChange={event => {
        const choice = event.currentTarget.value;
        rounds?.set(Number(choice) || 0);
        if (!Number(choice)) onChange({ recurrence: choice === "repeat" ? "repeat" : "once" });
      }}>
      {Object.entries(workflowDotRecurrenceLabels).map(([key, name]) => <option key={key} value={key}>{key === "repeat" ? "반복 일정용" : name}</option>)}
      {rounds && rounds.max >= 2 && <optgroup label="회차별로 각각 완료">
        {Array.from({length: rounds.max - 1}, (_,i) => <option key={i} value={i+2}>{i+2}회 · 각각 완료</option>)}
      </optgroup>}
    </select></label>}
    {palette ? <div className="workflow-dot-palette" role="group" aria-label="표시 색상 선택">
      <span>표시 색상 <small>{selected?.[0] ?? color.toUpperCase()}</small></span>
      <div>
        {dotColors.map(([name, hex]) => <button key={hex} type="button" aria-label={name + " 색상"} title={name}
          aria-pressed={selected?.[1] === hex} disabled={disabled} onClick={() => onChange({ color: hex })}>
          <span style={{ backgroundColor: hex }}>{selected?.[1] === hex && <WorkflowActionIcon icon="check" />}</span>
        </button>)}
        <label title="직접 색상 선택" data-custom={!selected || undefined}>
          <span aria-hidden="true" style={selected ? undefined : { background: color }}>{selected && <WorkflowActionIcon icon="add" />}</span>
          {picker}
        </label>
      </div>
    </div> : <label>표시 색상{picker}</label>}
  </div>;
}
