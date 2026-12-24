import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import fontUrl from "./assets/inventory/NotoSansKR-Regular.ttf?url";

export type PdfEntry = {id:string; page:number; x:number; y:number; size:number; text:string};
type View = ReturnType<PDFPageProxy["getViewport"]>;
export const entryBaseline = (entry:PdfEntry,line=0) => entry.y + entry.size * (.37 + line * 1.35);
export const entryLines = (entry:PdfEntry) => entry.text.normalize("NFC").replace(/\r\n?/g,"\n").replace(/\t/g,"    ").split("\n");
export class PdfEntryIssue extends Error {
  constructor(public entry:PdfEntry, message:string) { super(entry.page+"쪽 · "+message); }
}

export function checkEntry(entry:PdfEntry, view:Pick<View,"width"|"height">, width:(text:string)=>number) {
  const lines=entryLines(entry);
  if (!Number.isFinite(entry.x+entry.y+entry.size) || entry.size<6 || entry.size>48 ||
      entry.x<0 || entry.y < entry.size*.57 || entryBaseline(entry,lines.length-1)+entry.size*.2>view.height ||
      lines.some(line=>entry.x+width(line)>view.width))
    throw new PdfEntryIssue(entry,"글자가 종이 밖으로 나갑니다. 위치, 줄바꿈 또는 글자 크기를 조절해 주세요.");
}

/** Keep original pages, text and vectors intact. Convert each upright baseline
 * through the same rotated, cropped PDF.js viewport that the user clicked. */
export async function filledFormPdf(file:File, source:PDFDocumentProxy, entries:PdfEntry[],
  options:{active:()=>boolean; signal:AbortSignal; fontBytes?:Uint8Array}) {
  const live=()=>{
    if (options.signal.aborted || !options.active()) throw new DOMException("작성이 중단되었습니다.","AbortError");
  };
  live();
  const written=entries.filter(e=>e.text.trim());
  if (!written.length) throw Error("빈 작성본");
  const [{PDFDocument,degrees,rgb},{default:fontkit}]=await Promise.all([import("pdf-lib"),import("@pdf-lib/fontkit")]);
  live();
  const pdf=await PDFDocument.load(await file.arrayBuffer(),{updateMetadata:false});
  live();
  pdf.registerFontkit(fontkit);
  let bytes=options.fontBytes;
  if (!bytes) {
    const response=await fetch(fontUrl,{signal:options.signal});
    if (!response.ok) throw Error("글꼴 준비 실패");
    bytes=new Uint8Array(await response.arrayBuffer());
  }
  live();
  // As with inventory forms, subsetting this font drops some composite Hangul glyphs.
  const font=await pdf.embedFont(bytes,{subset:false,features:{liga:false,clig:false}});
  const supported=new Set(font.getCharacterSet());
  const views=new Map<number,View>();
  for (const entry of written) {
    live();
    let view=views.get(entry.page);
    if (!view) {
      view=(await source.getPage(entry.page)).getViewport({scale:1});
      views.set(entry.page,view);
    }
    const page=pdf.getPage(entry.page-1);
    const lines=entryLines(entry);
    if (lines.some(line=>Array.from(line).some(c=>!supported.has(c.codePointAt(0)!))))
      throw new PdfEntryIssue(entry,"지원되지 않는 기호가 있습니다. 다른 글자로 바꿔 주세요.");
    checkEntry(entry,view,line=>font.widthOfTextAtSize(line,entry.size));
    lines.forEach((text,index)=>{
      if (!text.trim()) return;
      const [x,y]=view.convertToPdfPoint(entry.x,entryBaseline(entry,index));
      page.drawText(text,{x,y,font,size:entry.size/view.userUnit,rotate:degrees(view.rotation),color:rgb(.07,.11,.13)});
    });
  }
  live();
  const result=await pdf.save({updateFieldAppearances:false});
  live();
  return new File([new Uint8Array(result)],file.name.replace(/\.pdf$/i,"")+"_작성본.pdf",{type:"application/pdf"});
}
