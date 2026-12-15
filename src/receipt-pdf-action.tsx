import type { PdfReviewReader } from "./receipt-pdf-reader";
import "./receipt-pdf-action.css";

type Props = {
  file: File; phase?: "local" | "service"; reader?: PdfReviewReader;
  blocked: string; error?: string; onRead: () => void; onCancel: () => void;
};

export function ReceiptPdfAction({ file, phase, reader, blocked, error, onRead, onCancel }: Props) {
  const synthetic = reader?.mode === "synthetic";
  const progress = phase === "local" ? "내장 판독 중" : synthetic ? "모의 판독 중" : "GPT 판독 중";
  const available = !!reader && !blocked;
  return <section className="si-pdf-action" aria-label="PDF 판독" aria-busy={!!phase}>
    <div id="si-pdf-purpose">
      <strong><bdi>{file.name}</bdi></strong>
      <p>{!phase && blocked ? blocked :
        (synthetic ? "합성 시험 · 모의 판독만 하며 외부로 보내지 않습니다." :
          "내장 판독이 부족할 때만 위 PDF 한 건의 전체 내용을 " + reader?.service +
          "에 전송합니다. 파일명은 제외됩니다. 전송이 허용된 증빙만 요청하세요.")}</p>
    </div>
    <button id={phase ? "si-pdf-cancel" : "si-gpt-request-open"} type="button" aria-describedby="si-pdf-purpose"
      className={!phase && available ? "si-primary" : ""} disabled={!phase && !available}
      onClick={event => {
        // Keep keyboard focus on this control. The second click must not cancel or retry its own request.
        if (event.detail > 1) return;
        if (phase) onCancel();
        else if (available) onRead();
      }}>
      {phase ? "판독 취소" : error ? "다시 판독" : synthetic ? "모의 판독 요청" : "GPT 판독 요청"}
    </button>
    {phase && <p role="status">{progress} · 기존 검수표와 재고는 유지됩니다.</p>}
    {error && !phase && <p role="alert">{error}</p>}
  </section>;
}
