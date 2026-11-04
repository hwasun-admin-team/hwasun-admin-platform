import { expect, it } from "vitest";
import { foundationView, projectStarts } from "../src/project-foundation";
import { seed } from "../src/model";
it("provides actual repository start documents with honest implementation boundaries", () => {
  expect(projectStarts).toHaveLength(6);
  expect(new Set(projectStarts.map(p=>p.id)).size).toBe(6);
  for (const p of projectStarts) {
    expect(p.source).toContain("## 현재 실제 범위");
    expect(p.source).toContain("시작일·마감일: 미정");
    expect(p.source).toContain("웹 공동 편집·DB 저장은 아직 없습니다");
    expect(p.source).toContain("## 완료 확인 기준");
  }
});
it("prioritizes approvals and education before inventory without inventing deadlines",()=>{
 expect(projectStarts.filter(p=>p.phase==="1차 개발").map(p=>p.id)).toEqual(["templates","education"]);
 expect(projectStarts.find(p=>p.id==="inventory")?.phase).toBe("후속 계획");
});
it("unverified outline leaks no internal task data or count",()=>{
 const state=structuredClone(seed);state.tasks[0].title="PRIVATE-TASK";
 const html=foundationView(state,false);
 expect(html).not.toContain("PRIVATE-TASK");expect(html).not.toContain("조회한 작업");
 expect(html).toContain("원문 읽기·복사만 제공합니다");
 expect(html).toContain("목표 기한: 미정");
});
it("verified actual count is independent from planned outline; all documents escaped",()=>{
 const html=foundationView(seed,true);
 expect(html).toContain(`조회한 작업 ${seed.tasks.length}개`);
 expect(html).toContain('data-copy-start="templates"');
 const original=projectStarts[0].source;
 try {projectStarts[0].source="</textarea><script>bad()</script>";expect(foundationView(seed,false)).not.toContain("<script>");}
 finally {projectStarts[0].source=original;}
});

it("restores only known document hash and gives specific accessible names", () => {
 const html=foundationView(seed,false,"#start-templates");
 expect(html).toContain('id="start-templates" open');
 expect(html).toContain('aria-label="공통양식·전자결재 start.md 복사"');
 expect(html).toContain("공통양식·전자결재 start.md 원문");
 expect(html).toContain("브라우저 배포 자산에 포함됩니다");
 expect(foundationView(seed,false,'#start-<script>')).not.toContain('id="start-templates" open');
});
