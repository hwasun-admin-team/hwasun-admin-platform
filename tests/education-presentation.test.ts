import { describe, it, expect } from "vitest";
import { sourcePrograms } from "../src/operations-model";
import { curriculumStats, specialProgram, programVenue, timeBand } from "../src/curriculum-presentation";
import { journalTextFits } from "../src/structured-journal";
describe("curriculum presentation",()=>{
 it("counts each supplied program once including unclassified records",()=>{const rows=sourcePrograms().map((data,i)=>({id:String(i),data}));const stats=curriculumStats(rows,null);expect(stats.total).toBe(37);expect(stats.areas.reduce((s,a)=>s+a.count,0)).toBe(37);expect(stats.days.reduce((s,d)=>s+d.unknown,0)).toBe(37);});
 it("uses only ID-linked internal/external metadata",()=>{const data=sourcePrograms()[0];const stats=curriculumStats([{id:"a",data},{id:"b",data},{id:"c",data}],new Map([["a","internal"],["b","external"]]));expect(stats.days[0]).toMatchObject({internal:1,external:1,unknown:1,total:3});});
 it("separates special venues and noon-spanning times without changing source data",()=>{const data={...sourcePrograms()[0],room:"外部",category:"기타"};expect(specialProgram(data)).toBe(true);expect(programVenue(data)).toBe("화순장애인평생교육원");expect(data.room).toBe("外部");expect(timeBand({startTime:"10:00",endTime:"11:30"})).toBe("오전");expect(timeBand({startTime:"13:30",endTime:"15:00"})).toBe("오후");expect(timeBand({startTime:"10:00",endTime:"16:00"})).toBe("오전·오후");});
});
describe("fixed journal text",()=>{it("accepts bounded plain text and rejects overflowing pasted lines",()=>{expect(journalTextFits("한".repeat(252),"content")).toBe(true);expect(journalTextFits("한".repeat(253),"content")).toBe(false);expect(journalTextFits("a\nb\nc\nd\ne\nf\ng","content")).toBe(false);expect(journalTextFits("제목\n추가","topic")).toBe(false);expect(journalTextFits("특이 없음","notes")).toBe(true);});});
