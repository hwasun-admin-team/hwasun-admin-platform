import { useId, useState } from "react";
import { isLibraryKdcGroup, libraryKdcGroups, libraryKdcLabel } from "./library-kdc";

export function LibraryClassificationField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const helpId = useId();
  const resultId = useId();
  const [rejected, setRejected] = useState(false);
  const label = libraryKdcLabel(value);

  function change(next: string) {
    setRejected(false);
    onChange(next);
  }

  return <>
    <div className="lb-classification-entry">
      <label className="lb-field">한국십진분류번호
        <input type="text" inputMode="numeric" autoComplete="off" value={isLibraryKdcGroup(value) ? "" : value}
          aria-describedby={`${helpId} ${resultId}`} placeholder="예: 430" onChange={event => {
            const text = event.target.value.normalize("NFKC").trim();
            if (/^[0-9]{0,3}$/u.test(text)) change(text);
            else setRejected(true);
          }} />
      </label>
      <small id={helpId}>ISBN 옆 부가기호의 뒤 3자리 또는 책에 적힌 분류번호 3자리</small>
      <p id={resultId} className="lb-classification-result" role="status">
        {rejected ? "분류번호 숫자 3자리를 입력해 주세요." : label ?? (value ? "분류번호 3자리를 모두 입력해 주세요." : "미지정")}
      </p>
    </div>
    <details className="lb-classification-picker">
      <summary>번호 없이 임시 분류</summary>
      <div className="lb-classification-options" role="group" aria-label="대표 분류">
        {libraryKdcGroups.map((group, index) => <button type="button" key={group}
          aria-pressed={value === `group:${index}`} onClick={() => change(`group:${index}`)}>{group}</button>)}
      </div>
    </details>
    {value && <button type="button" className="lb-classification-clear" onClick={() => change("")}>분류 지우기</button>}
  </>;
}
