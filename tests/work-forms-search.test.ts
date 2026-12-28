import { expect, it } from "vitest";
import type { CatalogForm } from "../src/work-form-catalog-manager";
import type { WorkFile, WorkFolder } from "../src/work-forms-api";
import { workTemplates } from "../src/work-forms-catalog";
import { searchApproved, searchCatalog, searchFiles } from "../src/work-forms-search";

function entry(id:string, title:string, group="기본"): CatalogForm {
  return {id, title, group, description:"", rank:1, revision:1, versions:[]};
}
const file: WorkFile = {
  id:"file", folderId:"f", title:"안내 일정", name:"A-1.PDF", mime:"application/pdf",
  size:1, sha256:"", path:"비공개경로", uploadedAt:"2026-12-01T16:00:00Z", revision:1,
};
const folder: WorkFolder = { id:"f", name:"겨울 행사", scope:"private", revision:1 };

it("제목과 최신 파일에서 정확한 이름, 앞부분, 포함, 분류, 관련어 순으로 정렬하고 동순위를 보존한다",()=>{
  const rows = [
    {...entry("alias","강사 일정"),description:"시간표 관리"},
    entry("group","교육","시간표"), entry("in","겨울 시간표"), entry("a","시간표 수정"),
    entry("b","시간표 사본"), entry("exact","시간표"), entry("none","수업"),
  ];
  const {results,categoryIds,relatedIds} = searchCatalog(rows," 시 간표 ");
  expect(results.map(t=>t.id)).toEqual(["exact","a","b","in","group","alias"]);
  expect([...categoryIds]).toEqual(["group"]);
  expect(relatedIds).toEqual(new Set(["group","alias"]));
  expect(searchCatalog(rows,"").results).toEqual(rows);
  expect(searchCatalog(rows,"교육 시간표").results.map(t=>t.id)).toEqual(["group"]);
  const registered={...entry("upload","참고 자료"),versions:[
    {version:2,file}, {version:1,file:{...file,name:"과거.pdf"}},
  ]};
  expect(searchCatalog([registered],"a-1.pdf").results).toEqual([registered]);
  expect(searchCatalog([registered],"과거").results).toEqual([]);
});

it("서식 관련어와 항목 이름은 현재 범위 안의 서식만 한 번씩 찾는다",()=>{
  const base = workTemplates.find(t=>t.id==="leave")!;
  const form = {...entry(base.id,base.title,base.group),base};
  for(const key of ["반차","연차 잔여","입ㅅ일","신청자"]){
    const match = searchCatalog([form],key);
    expect(match.results).toEqual([form]);
    expect(match.relatedIds.has(form.id)).toBe(true);
    expect(searchCatalog([],key).results).toEqual([]);
  }
});

it("승인된 제목에서만 초성, 현대 자모, 혼합 및 쌍자음을 검색한다",()=>{
  const rows=[{title:"시간표",internal:"비밀"},{title:"시공표"},{title:"쓰임새"}];
  for(const key of ["ㅅㄱㅍ","시ㄱ표","ᄉᄀᄑ"]) expect(searchApproved(rows,key)).toEqual(rows.slice(0,2));
  expect(searchApproved(rows,"시간표".normalize("NFD"))).toEqual([rows[0]]);
  expect(searchApproved(rows,"ㅆㅇㅅ")).toEqual([rows[2]]);
  expect(searchApproved(rows,"비밀")).toEqual([]);
});

it("개인 파일은 현재 폴더의 이름·설명·파일명으로만 찾고 기호를 그대로 비교한다",()=>{
  const outsider = {...file,folderId:"other"};
  for(const key of [" a-1.pDf ","겨ㅇ ㅇ정","ㄱㅇㅎㅅ","a-1 ㅇㄴ",""]){
    expect(searchFiles([file,outsider],[folder],key)).toEqual([file]);
  }
  for(const key of ["비공개경로","a1pdf","[","a*.*","ㅇ.*","안전"]){
    expect(searchFiles([file],[folder],key)).toEqual([]);
  }
});
