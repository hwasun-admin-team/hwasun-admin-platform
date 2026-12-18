import { useRef, useState, type ReactNode } from "react";
import type { SharedDutyStructure } from "./shared-staff-duty-api";

export type CategorySelection = { level:"section" | "middle"; value:string };
type Props = {
  section:string; sections: readonly string[]; middle:string; middleOptions:ReactNode; disabled:boolean;
  impacts: (choice: CategorySelection) => string[];
  onChange:(choice:CategorySelection) => void;
};

export function RegistrationCategoryFields({ section, sections, middle, middleOptions, disabled, impacts, onChange }:Props) {
  const [pending,setPending] = useState<(CategorySelection & {label:string})>();
  const major = useRef<HTMLSelectElement>(null);
  const minor = useRef<HTMLSelectElement>(null);
  const target = pending?.level === "section" ? major.current : minor.current;
  const stillAvailable = target && Array.from(target.options).some(item =>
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
    requestAnimationFrame(() => target?.focus());
  }
  return <>
    <div className="shared-duty-hierarchy-selects">
      <label>대분류(선택)<select ref={major} value={section} disabled={!!pending}
        onChange={event => propose("section",event.currentTarget.selectedOptions[0])}>
        <option value="">대분류 미지정</option>
        {sections.map(name => <option key={name} value={name}>{name}</option>)}
      </select></label>
      {section && <label>중분류 선택하기<select ref={minor} value={middle} disabled={disabled || !!pending}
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
