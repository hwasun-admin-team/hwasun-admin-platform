import {afterAll,expect,it,vi} from "vitest";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {PDFDocument,degrees} from "pdf-lib";
import {DOMMatrix,ImageData,Path2D} from "@napi-rs/canvas";
import type {TextItem} from "pdfjs-dist/types/src/display/api";
import {checkEntry,entryBaseline,filledFormPdf,PdfEntryIssue,type PdfEntry} from "../src/work-form-pdf-file";

vi.stubGlobal("DOMMatrix",DOMMatrix);
vi.stubGlobal("ImageData",ImageData);
vi.stubGlobal("Path2D",Path2D);
afterAll(()=>vi.unstubAllGlobals());

const entry:PdfEntry={id:"a",page:1,x:80,y:110,size:12,text:"작성자\n교육팀"};
const options={
  active:()=>true,signal:new AbortController().signal,
  fontBytes:new Uint8Array(readFileSync("src/assets/inventory/NotoSansKR-Regular.ttf"))
};

it("원본은 유지하고 가로·세로·회전된 페이지의 클릭 위치에 한글 전 문자를 기록한다",async()=>{
  const doc=await PDFDocument.create();
  for(const angle of [0,90,180,270]){
    const page=doc.addPage([600,840]);
    page.setCropBox(17,32,540,740);
    page.setRotation(degrees(angle));
    page.drawText("Original",{x:42,y:55,size:10});
  }
  const bytes=await doc.save();
  const file=new File([new Uint8Array(bytes)],"서식.pdf");
  const {getDocument}=await import("pdfjs-dist/legacy/build/pdf.mjs");
  const source=getDocument({data:new Uint8Array(bytes),useSystemFonts:false,disableFontFace:true});
  try {
    const entries=[1,2,3,4].map(page=>({...entry,page,id:String(page)}));
    const copy=await filledFormPdf(file,await source.promise,entries,options);
    expect(copy.name).toBe("서식_작성본.pdf");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
    const output=getDocument({data:await copy.arrayBuffer(),useSystemFonts:false,disableFontFace:true,
      standardFontDataUrl:resolve("node_modules/pdfjs-dist/standard_fonts").replaceAll("\\","/")+"/"});
    try {
      const result=await output.promise;
      expect(result.numPages).toBe(4);
      for (const row of entries){
        const page=await result.getPage(row.page);
        const viewport=page.getViewport({scale:1});
        const words=(await page.getTextContent()).items.filter((item):item is TextItem=>"str" in item);
        expect(words.some(w=>w.str==="Original")).toBe(true);
        for (const [index,line] of row.text.split("\n").entries()){
          const item=words.find(w=>w.str===line)!;
          expect(item).toBeDefined();
          const [x,y]=viewport.convertToViewportPoint(item.transform[4],item.transform[5]);
          expect(x).toBeCloseTo(row.x,2);
          expect(y).toBeCloseTo(entryBaseline(row,index),2);
        }
      }
    } finally { await output.destroy(); }
    await expect(filledFormPdf(file,await source.promise,[{...entry,text:"🛞"}],options)).rejects.toBeInstanceOf(PdfEntryIssue);
    await expect(filledFormPdf(file,await source.promise,[entry],{...options,active:()=>false})).rejects.toMatchObject({name:"AbortError"});
  } finally {await source.destroy();}
},30000);

it("첫 줄, 끝 줄 또는 우측 여백이 잘리는 입력은 경고 후 수정할 수 있다",()=>{
  const view={width:600,height:840};
  for(const change of [{y:1},{y:820},{x:570},{x:NaN},{size:61}])
    expect(()=>checkEntry({...entry,...change},view,()=>45)).toThrow(PdfEntryIssue);
  expect(()=>checkEntry(entry,view,()=>45)).not.toThrow();
});
