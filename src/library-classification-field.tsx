import { useId, useRef, useState } from "react";
import {
  isLibraryKdcGroup, libraryKdcGroups, libraryKdcLabel, libraryKdcOtherLimit, libraryKdcOtherPrefix, normalizeLibraryKdc,
} from "./library-kdc";
import "./library-kdc-other.css";

export function LibraryClassificationField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const helpId = useId();
  const resultId = useId();
  const otherId = useId();
  const otherInput = useRef<HTMLInputElement>(null);
  const [rejected, setRejected] = useState("");
  const other = value.startsWith(libraryKdcOtherPrefix);
  const name = other ? value.slice(libraryKdcOtherPrefix.length) : "";
  const length = [...name.trim()].length;
  const label = libraryKdcLabel(normalizeLibraryKdc(value));
  const otherHint = !length ? "기타 분류명을 입력해 주세요." : length > libraryKdcOtherLimit
    ? `기타 분류명은 ${libraryKdcOtherLimit}자까지 입력할 수 있어요.` : "줄바꿈이나 제어 문자를 빼 주세요.";

  function change(next: string) {
    setRejected("");
    onChange(next);
  }

  return <>
    <div className="lb-classification-entry">
      <label className="lb-field">한국십진분류번호
        <input type="text" inputMode="numeric" autoComplete="off" value={other || isLibraryKdcGroup(value) ? "" : value}
          aria-describedby={`${helpId} ${resultId}`} placeholder="예: 430" onChange={event => {
            const text = event.target.value.normalize("NFKC").trim();
            if (/^[0-9]{0,3}$/u.test(text)) change(text);
            else setRejected("분류번호 숫자 3자리를 입력해 주세요.");
          }} />
      </label>
      <small id={helpId}>ISBN 옆 부가기호의 뒤 3자리 또는 책에 적힌 분류번호 3자리</small>
      {!other && <p id={resultId} className="lb-classification-result" role="status">
        {rejected || label || (value ? "분류번호 3자리를 모두 입력해 주세요." : "미지정")}
      </p>}
    </div>
    <details className="lb-classification-picker">
      <summary>번호 없이 임시 분류</summary>
      <div className="lb-classification-options" role="group" aria-label="대표 분류">
        {libraryKdcGroups.map((group, index) => <button type="button" key={group}
          aria-pressed={value === `group:${index}`} onClick={() => change(`group:${index}`)}>{group}</button>)}
        <button type="button" className="lb-classification-other-option" aria-pressed={other}
          onClick={() => {
            change(libraryKdcOtherPrefix + name);
            requestAnimationFrame(() => otherInput.current?.focus());
          }}>기타</button>
      </div>
    </details>
    {other && <div className="lb-classification-other">
      <label htmlFor={otherId}>기타 분류명</label>
      <span aria-hidden="true">{length} / {libraryKdcOtherLimit}자</span>
      <input ref={otherInput} id={otherId} type="text" autoComplete="off" required
        value={name} aria-invalid={!label} aria-describedby={resultId} placeholder="예: 지역 자료"
        onPaste={event => {
          if (/[\r\n]/u.test(event.clipboardData.getData("text"))) {
            event.preventDefault();
            setRejected("분류명은 한 줄로 붙여 넣어 주세요.");
          }
        }}
        onChange={event => change(libraryKdcOtherPrefix + event.target.value)} />
      <p id={resultId} className="lb-classification-result" role="status" data-invalid={!label || !!rejected}>
        {rejected || label || otherHint}
      </p>
    </div>}
    {value && <button type="button" className="lb-classification-clear" onClick={() => change("")}>분류 지우기</button>}
  </>;
}
