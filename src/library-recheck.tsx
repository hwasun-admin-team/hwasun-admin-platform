import { useId, useState } from "react";
import { libraryRecheckReasons } from "./library-api";
import type { LibraryBook, LibraryRecheckReason } from "./library-api";

export function LibraryRecheckControl({ book, saving, stale, blocked, error, onSave }: {
  book: LibraryBook; saving: boolean; stale: boolean; blocked: boolean; error: string;
  onSave: (reason: LibraryRecheckReason | null, note?: string) => void;
}) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<LibraryRecheckReason | "">(book.recheckReason ?? "");
  const [note, setNote] = useState(book.recheckNote ?? "");
  const locked = saving || stale || blocked;

  function toggle() {
    setReason(book.recheckReason ?? "");
    setNote(book.recheckNote ?? "");
    setOpen(!open);
  }

  return <div className="lb-recheck-control">
    <button type="button" aria-expanded={open} aria-controls={panelId} disabled={saving || stale} onClick={toggle}>
      {book.recheckReason ? "재확인 사유 수정" : "재확인 요청"}
    </button>
    {open && <form id={panelId} aria-label="도서 재확인" className="lb-recheck-form" onSubmit={event => {
      event.preventDefault();
      if (!locked && reason && (reason !== "other" || note.trim())) onSave(reason, reason === "other" ? note.trim() : undefined);
    }}>
      <label className="lb-field">재확인할 항목
        <select value={reason} required disabled={saving || stale} onChange={event => setReason(event.target.value as LibraryRecheckReason | "")}>
          <option value="">항목 선택</option>
          {Object.entries(libraryRecheckReasons).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {reason === "other" && <label className="lb-field">재확인 내용
        <input value={note} required maxLength={120} disabled={saving || stale} onChange={event => setNote(event.target.value)} />
      </label>}
      {blocked && <p>도서 정보 변경을 저장한 뒤 재확인 사유를 기록할 수 있습니다.</p>}
      {error && <p className="lb-error" role="alert">{error}</p>}
      <div className="lb-form-actions">
        {book.recheckReason && <button type="button" disabled={locked} onClick={() => onSave(null)}>재확인 완료</button>}
        <button type="submit" className="lb-primary" disabled={locked || !reason || (reason === "other" && !note.trim())}>재확인 저장</button>
      </div>
    </form>}
  </div>;
}
