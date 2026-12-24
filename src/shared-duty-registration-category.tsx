import { useRef, useState, type ReactNode } from "react";
import type { DutyShortcut } from "./shared-duty-classification";
import "./shared-duty-classification.css";
import type { SharedDutyStructure } from "./shared-staff-duty-api";

export type CategorySelection = { level:"section" | "middle"; value:string; shortcut?:DutyShortcut };
type Props = {
  section:string; sections: readonly string[]; middle:string; middleOptions:ReactNode; disabled:boolean;
  unavailable?: boolean;
  shortcuts: readonly DutyShortcut[];
  impacts: (choice: CategorySelection) => string[];
  onChange:(choice:CategorySelection) => void;
};

export function RegistrationCategoryFields({ section, sections, middle, middleOptions, disabled, unavailable, shortcuts, impacts, onChange }:Props) {
  const [pending,setPending] = useState<(CategorySelection & {label:string})>();
  const major = useRef<HTMLSelectElement>(null);
  const minor = useRef<HTMLSelectElement>(null);
  const origin = useRef<HTMLButtonElement | null>(null);
  const target = pending?.level === "section" ? major.current : minor.current;
  const stillAvailable = pending?.shortcut
    ? shortcuts.some(row=>row.section===pending.shortcut?.section && row.value===pending.value && row.title===pending.shortcut.title)
    : target && Array.from(target.options).some(item =>
      item.value === pending?.value && item.label === pending.label && !item.disabled);
  function propose(level:CategorySelection["level"], option:HTMLOptionElement) {
    const choice = {level,value:option.value};
    if (impacts(choice).length) setPending({...choice,label:option.label});
    else onChange(choice);
  }
  function decide(accept:boolean) {
    if (!pending) return;
    if (accept && stillAvailable) onChange(pending);
    setPending(undefined);
    requestAnimationFrame(() => (pending.shortcut ? origin.current : target)?.focus());
  }
  return <>
    {unavailable && <button type="button" disabled={!!pending} onClick={()=>{
      const none = major.current?.options[0];
      if (none) propose("section",none);
    }}>분류 해제</button>}
    {shortcuts.length > 0 && <div role="group" aria-label="내 분류 바로 선택" className="duty-classification-shortcuts">
      <strong>내 분류 바로 선택</strong>
      {shortcuts.map(row => {
        const label = row.title ? row.section + " › " + row.title : row.section;
        const selected = section === row.section && middle === row.value;
        return <button type="button" key={JSON.stringify([row.section,row.value])} aria-pressed={selected} aria-label={label}
          disabled={!!pending} onClick={event => {
            if (selected) return;
            const choice:CategorySelection = {level:row.value ? "middle" : "section",value:row.value,shortcut:row};
            if (impacts(choice).length) {
              origin.current = event.currentTarget;
              setPending({...choice,label});
            } else onChange(choice);
          }}>
          {row.title ? <><small>{row.section} › </small>{row.title}</> : row.section}
        </button>;
      })}
    </div>}
    <div className="shared-duty-hierarchy-selects">
      <label>대분류(선택)<select ref={major} value={sections.includes(section) ? section : ""} disabled={!!pending}
        onChange={event => propose("section",event.currentTarget.selectedOptions[0])}>
        <option value="">대분류 미지정</option>
        {sections.map(name => <option key={name} value={name}>{name}</option>)}
      </select></label>
      {section && sections.includes(section) && <label>중분류 선택하기<select ref={minor} value={middle} disabled={disabled || !!pending}
        onChange={event => propose("middle",event.currentTarget.selectedOptions[0])}>{middleOptions}</select></label>}
    </div>
    {pending && <div className="duty-category-review" role="alert" data-editor-pending>
      {stillAvailable ? <>
        <strong>‘{pending.label}’로 바꾸면 다음 내용이 초안에서 빠집니다.</strong>
        <ul>{impacts(pending).map(item => <li key={item}>{item}</li>)}</ul>
      </> : <p>선택할 수 있는 분류가 바뀌었습니다. 다시 확인하세요.</p>}
      <button type="button" autoFocus onClick={() => decide(false)}>현재 분류 유지</button>
      {stillAvailable && <button type="button" onClick={() => decide(true)}>분류 변경</button>}
    </div>}
  </>;
}

export function DutyWorkTypeChoice({ value, change }: {
  value:SharedDutyStructure["workType"]; change:(type:SharedDutyStructure["workType"])=>void;
}) {
  return <fieldset className="duty-editor-choices duty-work-type">
    <legend>업무 구분 (선택)</legend>
    {([null,"primary","secondary"] as const).map((type,i) => <label key={i}>
      <input type="radio" name="duty-kind" checked={value === type} onChange={() => change(type)} />
      {["미지정","주업무","부업무"][i]}
    </label>)}
  </fieldset>;
}
