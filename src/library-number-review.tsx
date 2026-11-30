import { useEffect, useRef, useState } from "react";
import type { LibraryApi } from "./library-api";
import { libraryReviewSerials, parseLibraryNumberRows, reviewLibraryNumbers } from "./library-number-review-model";

const reviewPageSize = 50;

export function LibraryNumberReview({ api }: { api: Pick<LibraryApi, "reviewNumbers"> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const job = useRef<AbortController | null>(null);
  const [input, setInput] = useState("");
  const [rows, setRows] = useState<ReturnType<typeof reviewLibraryNumbers>>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [shown, setShown] = useState(reviewPageSize);
  useEffect(() => () => job.current?.abort(), []);
  function reset() {
    job.current?.abort();
    job.current = null;
    setInput(""); setRows([]); setMessage(""); setBusy(false); setIssuesOnly(false); setShown(reviewPageSize);
  }
  async function review() {
    if (job.current) return;
    const attempt = new AbortController();
    job.current = attempt;
    setRows([]); setMessage(""); setBusy(true); setIssuesOnly(false); setShown(reviewPageSize);
    try {
      const imported = parseLibraryNumberRows(input);
      const serials = libraryReviewSerials(imported);
      const books = serials.length ? await api.reviewNumbers(serials) : [];
      if (!attempt.signal.aborted) setRows(reviewLibraryNumbers(imported, books));
    } catch (reason) {
      if (!attempt.signal.aborted) setMessage(reason instanceof Error ? reason.message : "도서대장을 다시 조회해 주세요.");
    } finally {
      if (job.current === attempt) { job.current = null; setBusy(false); }
    }
  }
  const issues = rows.filter(row => row.issues.length > 0);
  const visible = issuesOnly ? issues : rows;
  return <>
    <button type="button" onClick={() => dialog.current?.showModal()}>기존 번호표 대조</button>
    <dialog ref={dialog} className="lb-dialog" aria-labelledby="lb-number-review-title" onClose={reset}>
      <header className="lb-dialog-head"><h2 id="lb-number-review-title">기존 번호표 대조</h2>
        <button type="button" onClick={() => dialog.current?.close()}>닫기</button></header>
      <p>스프레드시트의 소장번호와 실물 바코드 두 열을 복사해 붙여 넣으세요. 결과를 보고 실물을 한 권씩 다시 확인하세요.</p>
      <form onSubmit={event => { event.preventDefault(); void review(); }}>
        <label className="lb-field">소장번호·실물 바코드
          <textarea rows={5} maxLength={200000} value={input} disabled={busy} onChange={event => {
            setInput(event.target.value); setRows([]); setMessage("");
          }} />
        </label>
        <button className="lb-primary" type="submit" disabled={busy || !input.trim()}>{busy ? "대장 대조 중…" : "대조 결과 보기"}</button>
      </form>
      {message && <p className="lb-error" role="alert">{message}</p>}
      {rows.length > 0 && <div>
        <p role="status">{rows.length}행 · 재확인 {issues.length}행 · 검토용</p>
        {issues.length > 0 && <label><input type="checkbox" checked={issuesOnly} onChange={event => {
          setIssuesOnly(event.target.checked); setShown(reviewPageSize);
        }} />재확인만 보기</label>}
        <ul>{visible.slice(0, shown).map(row => <li key={row.line}><strong>{row.line}행 · {row.number || "빈 번호"}</strong>
          {row.title && <span> · {row.title}</span>} · {row.issues.length ? row.issues.join(" · ") : "대장과 일치"}</li>)}</ul>
        {shown < visible.length && <button type="button" onClick={() => setShown(value => value + reviewPageSize)}>다음 {Math.min(reviewPageSize, visible.length - shown)}행 보기</button>}
      </div>}
    </dialog>
  </>;
}
