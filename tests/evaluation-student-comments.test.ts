import {it,expect} from "vitest";
import {studentComments} from "../src/evaluation-student-comments";
import type {EvaluationData} from "../src/evaluation-results";
it("deduplicates spacing and terminal punctuation per course while preserving different opinions and courses",()=>{
 const rows=[["합성과목B","친절해요"],["합성과목A","친절 해요!"],["합성과목A","친절해요."],["합성과목A","진행이 빨라요"],["합성과목A","없음"]].map(([course,text])=>["",course,...Array(9).fill(""),text]);
 expect(studentComments({kind:"satisfaction",rows} as EvaluationData)).toBe("합성과목A: 친절 해요! / 진행이 빨라요\n합성과목B: 친절해요");
 expect(studentComments(null)).toBe("");
});
