import { useEffect, useRef, useState } from "react";
import type { PDFDocumentLoadingTask, PDFPageProxy, RenderTask } from "pdfjs-dist/types/src/display/api";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.mjs?url";
import { librarySheet } from "./library-label-layout";
import "./library-label-preview.css";

export function LibraryLabelPreview() {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [page, setPage] = useState<PDFPageProxy | null>(null);
  const [detail, setDetail] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const [pdfUrl, setPdfUrl] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let url = "", task: PDFDocumentLoadingTask | null = null;
    function releaseDocument() {
      const active = task;
      task = null;
      return active?.destroy();
    }
    async function draw() {
      setPage(null); setReady(false); setPdfUrl(""); setError("");
      try {
        const { generateLibraryLabelPreview } = await import("./inventory-label-pdf");
        const bytes = await generateLibraryLabelPreview({ signal: controller.signal });
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }));
        setPdfUrl(url);
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        if (controller.signal.aborted) return;
        pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
        task = pdfjs.getDocument({ data: bytes, useSystemFonts: false, disableFontFace: true });
        const pdf = await task.promise;
        const firstPage = await pdf.getPage(1);
        if (!controller.signal.aborted) setPage(firstPage);
      } catch {
        if (!controller.signal.aborted) setError(url ? "화면에 양식을 표시하지 못했습니다. PDF를 내려받거나 다시 시도하세요." : "라벨 양식을 준비하지 못했습니다. 다시 시도하세요.");
        await releaseDocument();
      }
    }
    void draw();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
      void releaseDocument();
    };
  }, [attempt]);

  const { width, height, left, top, cellWidth, cellHeight, rows, columns } = librarySheet;
  const inset = 1, cropWidth = cellWidth + inset * 2, cropHeight = cellHeight + inset * 2;
  useEffect(() => {
    const holder = frame.current, surface = canvas.current;
    if (!page || !holder || !surface) return;
    let active = true, lastWidth = 0, render: RenderTask | null = null;
    async function paint() {
      if (!active || !holder || !surface || !page) return;
      const pixelWidth = Math.max(1, Math.round(holder.clientWidth * Math.min(window.devicePixelRatio || 1, 3)));
      if (pixelWidth === lastWidth) return;
      lastWidth = pixelWidth;
      render?.cancel();
      const sourceWidth = detail ? cropWidth : width;
      const scale = pixelWidth / page.getViewport({ scale: 1 }).width * width / sourceWidth;
      const viewport = page.getViewport({ scale });
      // Render directly at the viewer's pixel density so thin physical cut lines
      // survive mobile downscaling. A fresh surface also isolates canceled renders.
      const buffer = document.createElement("canvas");
      buffer.width = pixelWidth; buffer.height = Math.round(pixelWidth * (detail ? cropHeight / cropWidth : height / width));
      const transform = detail ? [1, 0, 0, 1, -(left - inset) * viewport.width / width, -(top - inset) * viewport.height / height] : undefined;
      const current = page.render({ viewport, transform, canvas: buffer });
      render = current;
      try {
        await current.promise;
        if (!active || render !== current) return;
        surface.width = buffer.width; surface.height = buffer.height;
        surface.getContext("2d")!.drawImage(buffer, 0, 0);
        setReady(true);
      } catch {
        if (active && render === current) setError("화면에 양식을 표시하지 못했습니다. PDF를 내려받거나 다시 시도하세요.");
      }
    }
    const observer = new ResizeObserver(() => { void paint(); });
    observer.observe(holder);
    void paint();
    return () => { active = false; observer.disconnect(); render?.cancel(); };
  }, [page, detail, width, height, left, top, cropWidth, cropHeight]);

  return <section className="lb-proof" aria-labelledby="lb-proof-title">
    <header className="lb-proof-head">
      <div><h2 id="lb-proof-title">라벨 양식 미리보기</h2>
        <p>A4 세로 · {columns}열 × {rows}행 · 한 칸 {cellWidth} × {cellHeight} mm</p></div>
      {pdfUrl && <a className="lb-proof-download" href={pdfUrl} download="도서 QR 라벨 양식 미리보기.pdf">미리보기 PDF 받기</a>}
    </header>
    <div className="lb-proof-tools">
      <div role="group" aria-label="라벨 미리보기 배율">
        <button type="button" aria-pressed={!detail} onClick={() => setDetail(false)}>A4 전체</button>
        <button type="button" aria-pressed={detail} onClick={() => setDetail(true)}>라벨 한 칸</button>
      </div>
      <p>실제 크기(100%)로 인쇄하세요. 가운데 세로 점선을 자르면 왼쪽 QR·분류 띠와 오른쪽 도서 정보가 분리됩니다. 예시 QR은 대여·점검에 사용할 수 없습니다.</p>
    </div>
    {!ready && !error && <p role="status">미리보기 PDF를 준비하고 있습니다.</p>}
    {error && <div className="lb-proof-error" role="alert"><p>{error}</p>
      <button type="button" onClick={() => setAttempt(value => value + 1)}>다시 시도</button></div>}
    <div ref={frame} className="lb-proof-sheet" hidden={!page || !!error} aria-busy={!ready}
      style={{ aspectRatio: detail ? `${cropWidth} / ${cropHeight}` : `${width} / ${height}` }}>
      <canvas ref={canvas} role="img" aria-label={detail ? "도서 QR 라벨 예시 한 칸 확대" : "A4 도서 QR 라벨 양식 미리보기"}
        aria-description={detail ? "왼쪽에 세로로 적힌 KDC 813과 스테디 표시, QR이 있습니다. 직선 재단선 오른쪽에 도서 정보가 있습니다."
          : "QR 왼쪽에 한국십진분류번호, 기타(주제 분명), 기타2(주제 모호) 또는 기존 분류를 세로로 표시한 도서 라벨 10칸과 재단선이 있습니다."} />
    </div>
  </section>;
}
