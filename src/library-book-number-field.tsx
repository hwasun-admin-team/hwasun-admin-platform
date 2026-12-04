import { useEffect, useId, useRef, useState } from "react";
import { parseLibraryBookNumber } from "./library-api";
import type { LibraryApi, LibraryNumberSlot } from "./library-api";

export type BookNumberEdit = { value: string; slot: LibraryNumberSlot | null };

const pageSize = 8;

function VacantNumbers({ api, disabled, select }: {
  api: LibraryApi; disabled: boolean; select: (number: string) => void;
}) {
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<Awaited<ReturnType<LibraryApi["vacantNumbers"]>> | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setPage(null); setError("");
    void api.vacantNumbers(offset, pageSize).then(result => {
      if (!current) return;
      if (!result.numbers.length && offset > 0) setOffset(Math.max(0, Math.floor((result.total - 1) / pageSize) * pageSize));
      else setPage(result);
    }, reason => {
      if (current) setError(reason instanceof Error ? reason.message : "빈 번호를 조회하지 못했습니다.");
    });
    return () => { current = false; };
  }, [api, offset, attempt]);

  return <div className="lb-vacant-numbers">
    {error ? <><p role="alert" className="lb-error">{error}</p><button type="button" onClick={() => setAttempt(value => value + 1)}>빈 번호 다시 조회</button></> :
      !page ? <p role="status">빈 번호를 조회하고 있습니다.</p> :
      !page.total ? <p role="status">삭제나 번호 이동으로 생긴 빈 번호가 없습니다.</p> : <>
        <p>빈 번호 {page.total}개 · 이동할 번호를 선택하세요.</p>
        <div className="lb-number-options">{page.numbers.map(number => <button key={number} type="button"
          disabled={disabled} aria-label={`빈 번호 ${number}번 선택`} onClick={() => select(number)}>{number}</button>)}</div>
        {page.total > pageSize && <nav className="lb-number-options" aria-label="빈 번호 페이지">
          <button type="button" disabled={disabled || !offset} onClick={() => setOffset(offset - pageSize)}>이전</button>
          <span>{Math.floor(offset / pageSize) + 1} / {Math.ceil(page.total / pageSize)}</span>
          <button type="button" disabled={disabled || offset + pageSize >= page.total} onClick={() => setOffset(offset + pageSize)}>다음</button>
        </nav>}
      </>}
  </div>;
}

export function LibraryBookNumberField({ api, currentNumber, bookId, edit, disabled, onChange, id, autoFocus }: {
  api: LibraryApi; currentNumber: string; bookId: string; edit: BookNumberEdit; disabled: boolean;
  onChange: (edit: BookNumberEdit) => void;
  id?: string; autoFocus?: boolean;
}) {
  const [checking, setChecking] = useState(false);
  const [showVacancies, setShowVacancies] = useState(false);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  const helpId = useId(), vacanciesId = useId();
  const number = parseLibraryBookNumber(edit.value);
  useEffect(() => () => { sequence.current++; }, []);

  function input(value: string) {
    sequence.current++;
    setChecking(false); setError(""); onChange({ value, slot: null });
  }

  async function check(value: string) {
    const number = parseLibraryBookNumber(value);
    const ticket = ++sequence.current;
    setError(""); onChange({ value, slot: null });
    if (!number || number === currentNumber) { setChecking(false); return; }
    setChecking(true);
    try {
      const slot = await api.numberSlot(number);
      if (ticket !== sequence.current) return;
      if (slot.bookNumber !== number || slot.occupant?.id === bookId) {
        setError("도서 번호가 변경되었습니다. 창을 닫고 도서대장을 다시 확인해 주세요.");
      } else onChange({ value: number, slot });
    } catch (reason) {
      if (ticket === sequence.current) setError(reason instanceof Error ? reason.message : "도서 번호를 확인하지 못했습니다.");
    } finally {
      if (ticket === sequence.current) setChecking(false);
    }
  }

  const help = checking ? "도서 번호를 확인하고 있습니다." :
    !number ? "양의 정수 또는 139-1과 같은 복본 번호를 입력하세요." :
    number === currentNumber ? "" :
    !edit.slot ? "변경할 번호를 확인해 주세요." :
    edit.slot.occupant ? `저장하면 ‘${edit.slot.occupant.title}’의 ${number}번과 이 책의 ${currentNumber}번을 교환합니다.` :
    `저장하면 이 책은 ${number}번으로 이동하고 ${currentNumber}번은 빈 번호가 됩니다.`;

  return <div id={id} className="lb-number-field">
    <div className="lb-number-entry">
      <label className="lb-field">도서 번호<input type="text" maxLength={21} value={edit.value} disabled={disabled} autoFocus={autoFocus}
        aria-describedby={help ? helpId : undefined} onChange={event => input(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing && number !== currentNumber && !edit.slot) {
            event.preventDefault();
            if (!checking) void check(edit.value);
          }
        }} /></label>
      <button type="button" disabled={disabled || checking || !number || number === currentNumber} onClick={() => void check(edit.value)}>번호 확인</button>
      <button type="button" disabled={disabled} aria-expanded={showVacancies} aria-controls={vacanciesId}
        onClick={() => setShowVacancies(value => !value)}>빈 번호 {showVacancies ? "닫기" : "보기"}</button>
    </div>
    {help && <div id={helpId} role="status">{help}</div>}
    {error && <p className="lb-error" role="alert">{error}</p>}
    {showVacancies && <div id={vacanciesId}><VacantNumbers api={api} disabled={disabled}
      select={value => { setShowVacancies(false); void check(value); }} /></div>}
  </div>;
}
