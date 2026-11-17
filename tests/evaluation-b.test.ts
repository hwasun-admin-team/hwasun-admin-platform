import {it,expect} from "vitest";
import {evaluationCourseScores} from "../src/evaluation-report";
import {satisfactionHeaders,monitoringHeaders} from "../src/evaluation-schema";
import type {EvaluationData} from "../src/evaluation-results";
const satisfaction=(scores:string[]):EvaluationData=>({kind:"satisfaction",headers:satisfactionHeaders,sourceName:"synthetic",issues:0,rows:scores.map(score=>["time","합성과목","","",...Array(6).fill(score),"","","그렇다"])});
const monitoring:EvaluationData={kind:"monitoring",headers:monitoringHeaders,sourceName:"synthetic",issues:0,rows:[["time","합성과목","","","","","교육원장",...Array(10).fill("8"),"",""]]};
it("uses all responses for one or two, the middle response for three, and trimmed average thereafter",()=>{
 for(const [values,expected] of [[ ["5"],5 ],[["2","4"],3],[["1","4","5"],4],[["1","3","4","5"],3.5],[["1","4","4","4","4","4","5"],4]] as [string[],number][]){
  const r=evaluationCourseScores(satisfaction(values),monitoring)[0];
  expect(r.satisfaction).toBe(expected);expect(r.fullMean).toBeCloseTo(values.reduce((sum,value)=>sum+Number(value),0)/values.length);expect(r.total).toBeCloseTo(r.fullMean!*10+40);
  expect(r.trimmed).toBe(values.length>=3?expected:null);
 }
});
it("excludes exactly one of tied extremes and excludes incomplete rows before selecting the method",()=>{
 expect(evaluationCourseScores(satisfaction(["1","1","3","5","5"]),monitoring)[0].satisfaction).toBe(3);
 expect(evaluationCourseScores(satisfaction(["2","4",""]),monitoring)[0]).toMatchObject({validResponses:2,trimmed:null,satisfaction:3,total:70});
 expect(evaluationCourseScores(satisfaction([""]),monitoring)[0]).toMatchObject({validResponses:0,satisfaction:null,total:null});
});
