import { useEffect, useId, useRef, useState } from "react";
import { libraryBookNumber } from "./library-api";
import type { LibraryBook } from "./library-api";

export function LibrarySharedBarcodeDialog({ bookNumber, title, barcode, matches, busy, rescan, approve }: {
  bookNumber: string; title: string; barcode: string; matches: readonly Pick<LibraryBook, "id" | "serial" | "bookNumber" | "title">[];
  busy: boolean; rescan: () => void; approve: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const reset = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [consent, setConsent] = useState(false);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    reset.current?.focus();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="lb-dialog lb-duplicate-barcode" role="alertdialog" aria-modal="true"
    aria-labelledby={`${id}-title`} aria-describedby={`${id}-book ${id}-prompt`} onCancel={event => {
      event.preventDefault();
      event.stopPropagation();
      if (!busy) rescan();
    }}>
    <header className="lb-dialog-head"><h2 id={`${id}-title`}>같은 바코드가 읽혔습니다</h2></header>
    <p id={`${id}-book`}><strong>도서 번호 {bookNumber}</strong> · {title}</p>
    <div className="lb-shared">
      <p id={`${id}-prompt`}>이미 등록된 바코드입니다. 이전 바코드를 카메라에서 치운 뒤 현재 책을 다시 스캔하세요.</p>
      <p className="lb-code">{barcode}</p>
      {matches.length > 0 && <ul aria-label="이 바코드가 등록된 도서">
        {matches.slice(0, 4).map(other => <li key={other.id}>도서 번호 {libraryBookNumber(other)} · {other.title}</li>)}
      </ul>}
      <label><input type="checkbox" checked={consent} disabled={busy} onChange={e => setConsent(e.target.checked)} />같은 바코드를 사용하는 다른 실물 도서임을 확인했습니다.</label>
      <div className="lb-form-actions">
        <button ref={reset} type="button" disabled={busy} onClick={rescan}>초기화하고 다시 스캔</button>
        <button type="button" disabled={!consent || busy} className="lb-primary" onClick={approve}>실물 확인 저장</button>
      </div>
    </div>
  </dialog>;
}
