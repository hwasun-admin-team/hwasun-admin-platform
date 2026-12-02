import { useState, type FormEvent } from "react";
import { CalendarDrawerShell } from "./shared-duty-calendar-drawer";
import type { RailBoardTemplate } from "./shared-duty-board-defaults";
import type { StaffDutyDefaultValues } from "./staff-duty-defaults-api";

type Props = {
  template: RailBoardTemplate;
  domains: readonly { id: string; title: string }[];
  onClose: () => void;
  onSave: (values: StaffDutyDefaultValues) => Promise<boolean>;
};

export function CalendarBoardDefaultsForm({ template, domains, onClose, onSave }: Props) {
  const [title, setTitle] = useState(template.title);
  const [domainId, setDomainId] = useState(template.domainKey ?? "");
  const [domainLabel, setDomainLabel] = useState(template.domainLabel ?? "");
  const [workType, setWorkType] = useState(template.structure.workType);
  const [recurring, setRecurring] = useState(!!template.recurring);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !title.trim()) return;
    setSaving(true);
    setError("");
    try {
      if (await onSave({ title: title.trim(), domainId: domainId || null, workType, recurring,
        ...(domainLabel.trim() ? { domainLabel: domainLabel.trim() } : {}) })) onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : "업무 기본값을 저장하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  }

  return <CalendarDrawerShell title="업무 기본값 수정" onClose={onClose} blocked={saving}>
    <form className="shared-duty-form" onSubmit={submit}>
      <p className="shared-duty-drawer-inherited">분장표 기준 · {template.originalSection} / {template.originalTitle}</p>
      {error && <p role="alert" className="shared-duty-error">{error}</p>}
      <fieldset className="shared-duty-drawer-fields" disabled={saving} aria-label="업무 기본값">
        <label className="shared-duty-drawer-field-wide">업무명<input required maxLength={1000} value={title}
          onChange={event => setTitle(event.currentTarget.value)} /></label>
        <label>상위 카테고리<select value={domainId} onChange={event => setDomainId(event.currentTarget.value)}>
          <option value="">미지정</option>
          {domains.map(domain => <option key={domain.id} value={domain.id}>{domain.title}</option>)}
        </select></label>
        <label>사이드바 분류명<input placeholder="상위 카테고리 이름 사용" maxLength={100} value={domainLabel}
          onChange={event => setDomainLabel(event.currentTarget.value)} /></label>
        <label>주·부 구분<select value={workType ?? ""} onChange={event => {
          const value = event.currentTarget.value;
          setWorkType(value === "primary" || value === "secondary" ? value : null);
        }}>
          <option value="">미지정</option><option value="primary">주업무</option><option value="secondary">부업무</option>
        </select></label>
        <label><span>반복 업무</span><select value={recurring ? "repeat" : "once"}
          onChange={event => setRecurring(event.currentTarget.value === "repeat")}>
          <option value="once">일반 업무</option><option value="repeat">반복 업무</option>
        </select></label>
      </fieldset>
      <div className="shared-duty-actions">
        <button type="button" disabled={saving} onClick={onClose}>취소</button>
        <button type="submit" className="shared-duty-primary" disabled={saving || !title.trim()}>기본값 저장</button>
      </div>
    </form>
  </CalendarDrawerShell>;
}
