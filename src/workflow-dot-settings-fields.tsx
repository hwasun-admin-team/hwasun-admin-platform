import { workflowDotDefaultColor, workflowDotRecurrenceLabels, type WorkflowDotSettings } from "./staff-workflow-model";
import "./workflow-dot-settings-fields.css";

export function WorkflowDotSettingsFields({ value, onChange, label = "점 업무", disabled }: {
  value: WorkflowDotSettings;
  onChange: (change: WorkflowDotSettings) => void;
  label?: string;
  disabled?: boolean;
}) {
  return <div className="workflow-dot-settings-fields">
    <label>업무 구분<select aria-label={label + " 구분"} disabled={disabled} value={value.recurrence ?? "once"}
      onChange={event => onChange({ recurrence: event.currentTarget.value === "repeat" ? "repeat" : "once" })}>
      {Object.entries(workflowDotRecurrenceLabels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
    </select></label>
    <label>표시 색상<input type="color" aria-label={label + " 표시 색상"} disabled={disabled} value={value.color ?? workflowDotDefaultColor}
      onChange={event => onChange({ color: event.currentTarget.value })} /></label>
  </div>;
}
