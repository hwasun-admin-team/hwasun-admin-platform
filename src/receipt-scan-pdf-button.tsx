import { useLayoutEffect, useRef, useState } from "react";

export function ReceiptScanPdfButton({ file, disabled = false }: { file: File; disabled?: boolean }) {
  const job = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    setBusy(false);
    setError("");
    return () => { job.current?.abort(); job.current = null; };
  }, [file, disabled]);

  if (!/\.(pdf|png|jpe?g|webp)$/i.test(file.name)) return null;
  async function download() {
    if (disabled || job.current) return;
    const controller = new AbortController();
    job.current = controller;
    setBusy(true);
    setError("");
    try {
      const { receiptScanPdf } = await import("./receipt-scan-pdf");
      const blob = await receiptScanPdf(file, controller.signal);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.name.replace(/\.[^.]+$/, "") + ".pdf";
      try { document.body.append(link); link.click(); }
      finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000); }
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "증빙 PDF를 저장하지 못했습니다.");
    } finally {
      if (job.current === controller) { job.current = null; setBusy(false); }
    }
  }
  return <>
    <button type="button" disabled={disabled || busy} onClick={() => void download()}>
      {busy ? "PDF 준비 중…" : /\.pdf$/i.test(file.name) ? "원본 PDF 다운로드" : "영수증 사진 PDF 저장"}
    </button>
    {error && <span role="alert">{error}</span>}
  </>;
}
