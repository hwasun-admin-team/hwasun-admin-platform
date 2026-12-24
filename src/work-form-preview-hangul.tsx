import { useLayoutEffect, useRef, useState } from "react";
import type { HangulPage } from "./work-form-preview-hangul.worker";
import "./work-form-preview-hangul.css";

type View = Pick<HangulPage, "page" | "total" | "text">;

export function HangulPreview({file}: {file: File}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const nextPage = useRef<(page: number) => void>(() => {});
  const [view, setView] = useState<View>();
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [zoom, setZoom] = useState(1);

  useLayoutEffect(() => {
    const node = canvas.current!;
    let worker: Worker | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let url: string | undefined;
    let closed = false;
    let pending = false;
    function releaseImage() {
      if (url) URL.revokeObjectURL(url);
      url = undefined;
    }
    function close() {
      closed = true;
      clearTimeout(timer);
      releaseImage();
      worker?.terminate();
      node.width = node.height = 0;
    }
    function fail() {
      if (closed) return;
      close();
      setFailed(true);
      setBusy(false);
      setView(undefined);
    }
    function request(value: File | number) {
      if (closed || pending) return;
      pending = true;
      setBusy(true);
      timer = setTimeout(fail, 30_000);
      worker!.postMessage(value);
    }
    async function paint(result: HangulPage | null) {
      if (closed) return;
      if (!result) return fail();
      // An isolated image decoder does not run scripts or follow external references.
      // Only pixels reach the canvas. The document's markup never enters the DOM.
      const img = new Image();
      url = URL.createObjectURL(result.image);
      img.src = url;
      await img.decode();
      if (closed) return;
      node.width = result.width;
      node.height = result.height;
      const context = node.getContext("2d");
      if (!context) return fail();
      context.fillStyle = "white";
      context.fillRect(0, 0, node.width, node.height);
      context.drawImage(img, 0, 0, node.width, node.height);
      releaseImage();
      if (result.total === 1) worker?.terminate();
      clearTimeout(timer);
      board.current?.scrollTo(0, 0);
      pending = false;
      setView({page:result.page, total:result.total, text:result.text});
      setBusy(false);
    }
    setFailed(false);
    setView(undefined);
    setZoom(1);
    try {
      worker = new Worker(new URL("./work-form-preview-hangul.worker.ts", import.meta.url), {type:"module"});
      worker.onerror = event => {event.preventDefault(); fail();};
      worker.onmessageerror = fail;
      worker.onmessage = (event: MessageEvent<HangulPage | null>) => {void paint(event.data).catch(fail);};
      nextPage.current = request;
      request(file);
    } catch { fail(); }
    return close;
  }, [file, attempt]);

  return <div className="wf-hangul">
    {failed && <div role="alert">한글 서식을 미리 볼 수 없습니다. 파일 형식과 암호 설정을 확인해 주세요.{" "}
      <button type="button" onClick={() => setAttempt(v => v+1)}>다시 시도</button></div>}
    {view && <div className="wf-read-controls" role="group" aria-label="한글 서식 보기">
      <button type="button" disabled={busy || !view.page} aria-label="이전 쪽"
        onClick={() => nextPage.current(view.page-1)}>‹</button>
      <span aria-live="polite">{view.page+1} / {view.total}</span>
      <button type="button" disabled={busy || view.page+1 >= view.total} aria-label="다음 쪽"
        onClick={() => nextPage.current(view.page+1)}>›</button>
      <select aria-label="확대 비율" value={zoom} onChange={e => setZoom(Number(e.target.value))}>
        <option value={1}>폭 맞춤</option>{[1.5,2,3].map(z => <option key={z} value={z}>{z*100}%</option>)}
      </select>
    </div>}
    {busy && <p role="status">한글 서식을 불러오는 중입니다.</p>}
    <div ref={board} hidden={!view} className="wf-read-page" tabIndex={0} role="region" aria-label="한글 서식 미리보기">
      <canvas ref={canvas} role="img" style={{width:zoom*100+"%"}} aria-label={"한글 서식 "+((view?.page??0)+1)+"쪽"}/>
    </div>
    {view?.text && <details className="wf-hangul-text">
      <summary>이 쪽의 글자 보기</summary><p>{view.text}</p>
    </details>}
  </div>;
}
