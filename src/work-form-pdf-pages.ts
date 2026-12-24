import {useEffect,useState,type RefObject} from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.mjs?url";
import {foundationFileLimit} from "./foundation-file-import";

// Both read-only previews and the editor render the same local PDF bytes.
export function usePdfPages(file:File, active:()=>boolean,
  board:RefObject<HTMLDivElement|null>,canvas:RefObject<HTMLCanvasElement|null>) {
  const [source,setSource]=useState<PDFDocumentProxy>();
  const [retry,setRetry]=useState(0);
  const [page,setPage]=useState(1);
  const [view,setView]=useState<{page:number;width:number;height:number}>();
  const [loadError,setLoadError]=useState("");

  useEffect(()=>{
    let disposed=false, task:PDFDocumentLoadingTask|undefined;
    setSource(undefined); setView(undefined); setLoadError("");
    async function load() {
      if (!file.size || file.size>foundationFileLimit) throw Error();
      const [data,pdfjs]=await Promise.all([file.arrayBuffer(),import("pdfjs-dist/legacy/build/pdf.mjs")]);
      if(disposed || !active()) return;
      const base=import.meta.env.BASE_URL+"pdfjs-assets/";
      pdfjs.GlobalWorkerOptions.workerSrc=workerUrl;
      task=pdfjs.getDocument({data,enableXfa:false,cMapUrl:base+"cmaps/",cMapPacked:true,standardFontDataUrl:base+"standard_fonts/",
        wasmUrl:base+"wasm/",iccUrl:base+"iccs/",useWorkerFetch:true,verbosity:pdfjs.VerbosityLevel.ERRORS});
      const doc=await task.promise;
      if(!disposed && active()) setSource(doc);
    }
    void load().catch(()=>{
      if (!disposed && active()) setLoadError("PDF를 열지 못했습니다. 암호가 없는 20MB 이하 원본인지 확인해 주세요.");
    });
    return ()=>{disposed=true;void task?.destroy().catch(()=>{});};
  },[file,retry,active]);
  useEffect(()=>{
    if(!source) return;
    let disposed=false, job:RenderTask|undefined;
    const node=canvas.current!;
    setLoadError(""); setView(undefined);
    async function paint(doc:PDFDocumentProxy){
      const pdfPage=await doc.getPage(page);
      if(disposed || !active()) return;
      const {width,height}=pdfPage.getViewport({scale:1});
      if (!Number.isFinite(width+height) || Math.min(width,height)<12 || Math.max(width,height)>16000) throw Error();
      const scale=Math.min(2.8,Math.sqrt(5_000_000/(width*height)),3600/Math.max(width,height));
      const viewport=pdfPage.getViewport({scale});
      node.width=Math.ceil(viewport.width); node.height=Math.ceil(viewport.height);
      job=pdfPage.render({canvas:node,viewport,background:"white"});
      await job.promise;
      if(disposed || !active()) return;
      setView({page,width,height});
      board.current?.scrollTo(0,0);
      pdfPage.cleanup();
    }
    void paint(source).catch(()=>{
      if(!disposed && active()) setLoadError("이 쪽을 표시하지 못했습니다. 다른 쪽을 선택하거나 다시 열어 주세요.");
    });
    return ()=>{disposed=true;job?.cancel();node.width=node.height=0;};
  },[source,page,active]);
  return {source,retry,setRetry,page,setPage,view,loadError};
}
