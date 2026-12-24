import { useEffect, useRef, useState } from "react";
import type { PDFDocumentLoadingTask, PDFPageProxy, RenderTask } from "pdfjs-dist/types/src/display/api";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.mjs?url";
import { libraryLabelBand, libraryProofBooks, librarySheet } from "./library-label-layout";
import { recommendationText } from "./library-recommendation";
import "./library-label-preview.css";

export function LibraryLabelPreview() {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [page, setPage] = useState<PDFPageProxy | null>(null);
  const [view, setView] = useState<"sheet" | "cell" | "spine">("sheet");
  const detail = view !== "sheet", spine = view === "spine";
  const [slot, setSlot] = useState(0);
  const sample = libraryProofBooks[slot];
  const selectedBand = libraryLabelBand(sample.kdcClassification);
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
  const inset = 1, spineWidth = librarySheet.ratingHeight + librarySheet.classificationHeight;
  const cropWidth = spine ? spineWidth : cellWidth + inset * 2;
  const cropHeight = spine ? cellWidth / 2 : cellHeight + inset * 2;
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
      const x = left + slot % columns * cellWidth, y = top + Math.floor(slot / columns) * cellHeight;
      const pixelsPerMm = viewport.width / width;
      // Rotate the actual PDF crop counterclockwise, as if attaching its right edge at the top.
      const transform = spine
        ? [0, -1, 1, 0, -(y + cellHeight - spineWidth) * pixelsPerMm, (x + cellWidth) * pixelsPerMm]
        : detail ? [1, 0, 0, 1, -(x - inset) * pixelsPerMm, -(y - inset) * pixelsPerMm] : undefined;
      const current = page.render({ viewport, transform, canvas: buffer });
      render = current;
      try {
        await current.promise;
        if (!active || render !== current) return;
        surface.width = buffer.width; surface.height = buffer.height;
        const context = surface.getContext("2d")!;
        // Leave the shared cut lines visible without showing slivers of neighbouring labels.
        const margin = detail && !spine ? Math.round((inset - .1) * pixelWidth / cropWidth) : 0;
        const w = buffer.width - 2 * margin, h = buffer.height - 2 * margin;
        context.drawImage(buffer, margin, margin, w, h, margin, margin, w, h);
        setReady(true);
      } catch {
        if (active && render === current) setError("화면에 양식을 표시하지 못했습니다. PDF를 내려받거나 다시 시도하세요.");
      }
    }
    const observer = new ResizeObserver(() => { void paint(); });
    observer.observe(holder);
    void paint();
    return () => { active = false; observer.disconnect(); render?.cancel(); };
  }, [page, detail, spine, spineWidth, slot, width, height, left, top, cropWidth, cropHeight, columns, cellWidth, cellHeight]);

  return <section className="lb-proof" aria-labelledby="lb-proof-title">
    <header className="lb-proof-head">
      <div><h2 id="lb-proof-title">라벨 양식 미리보기</h2>
        <p>A4 세로 · {columns}열 × {rows}행 · <span>한 칸 {cellWidth} × {cellHeight} mm</span></p></div>
      {pdfUrl && <a className="lb-proof-download" href={pdfUrl} download="도서 QR 라벨 양식 미리보기.pdf">미리보기 PDF 받기</a>}
    </header>
    <div className="lb-proof-tools">
      <div role="group" aria-label="라벨 미리보기 배율">
        <button type="button" aria-pressed={!detail} onClick={() => setView("sheet")}>A4 전체</button>
        <button type="button" aria-pressed={view === "cell"} onClick={() => setView("cell")}>라벨 한 칸</button>
        <button type="button" aria-pressed={spine} onClick={() => setView("spine")}>책등 보기</button>
      </div>
      <div className="lb-proof-levels"><span>기본도서</span><span>★ 권장도서</span><span>★★ 추천도서</span></div>
    </div>
    <div className="lb-proof-palette" role="group" aria-label="분류별 라벨 확대">
      {libraryProofBooks.map((book, index) => {
        const { code, color, name } = libraryLabelBand(book.kdcClassification);
        return <button type="button" key={code} aria-pressed={detail && slot === index}
          onClick={() => { setSlot(index); if (!spine) setView("cell"); }}>
          <i aria-hidden="true" style={{ backgroundColor: color }} />
          <span>{code[0]}00</span> {name}
        </button>;
      })}
    </div>
    <p className="lb-proof-note">{spine ? "점선을 따라 자른 띠의 오른쪽 끝이 위로 오도록 붙이세요." :
      <>분류를 눌러 한 칸씩 크게 보세요. <span>예시 QR은 대여·점검에 사용할 수 없습니다.</span></>}</p>
    {!ready && !error && <p role="status">미리보기 PDF를 준비하고 있습니다.</p>}
    {error && <div className="lb-proof-error" role="alert"><p>{error}</p>
      <button type="button" onClick={() => setAttempt(value => value + 1)}>다시 시도</button></div>}
    <div ref={frame} className="lb-proof-sheet" data-spine={spine} hidden={!page || !!error} aria-busy={!ready}
      style={{ aspectRatio: detail ? `${cropWidth} / ${cropHeight}` : `${width} / ${height}` }}>
      <canvas ref={canvas} role="img" aria-label={spine ? "책등에 붙인 세로 라벨 예시" : detail ? "도서 QR 라벨 예시 한 칸 확대" : "A4 도서 QR 라벨 양식 미리보기"}
        aria-description={spine ? `${sample.title} · ${recommendationText(sample.recommendationLevel)} · ${selectedBand.code} ${selectedBand.name} · 위에서 아래로 읽습니다.` : detail ? `도서 번호 ${String(slot+1).padStart(4,"0")} · ${sample.title} · ${selectedBand.code} ${selectedBand.name} · ${selectedBand.topic} · ${recommendationText(sample.recommendationLevel)} · 예시 QR`
          : "총류부터 역사까지 한국십진분류 10개 분야의 예시 라벨과 책등 띠 재단선입니다."} />
    </div>
    <p className="lb-proof-note">{spine ? `${selectedBand.code} ${selectedBand.name} · ${recommendationText(sample.recommendationLevel)} · ${spineWidth} × ${cellWidth / 2} mm` :
      "실제 크기(100%)로 인쇄하세요. 점선을 따라 자른 띠는 오른쪽 끝이 위로 오도록 책등에 붙이세요."}</p>
  </section>;
}
