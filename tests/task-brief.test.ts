import { it, expect } from "vitest";
import { taskBrief } from "../src/task-brief";
import { taskWorkroom } from "../src/project-roadmap";
import { seed } from "../src/model";
it("beginner prompt contains saved task and explicit non-sync/non-authorization boundaries", () => {
  const text = taskBrief(seed.tasks[2]);
  expect(text).toContain(seed.tasks[2].title);
  expect(text).toContain(seed.tasks[2].blocked);
  expect(text).toContain("실제 계정 권한이나 배정의 증거는 아님");
  expect(text).toContain("자동으로 동기화되지 않습니다");
  expect(text).toContain("금전 결제는 계획하지 않습니다");
});
it("task prompt is escaped in textarea; malicious close-tag cannot create executable HTML", () => {
  const task = {
    ...seed.tasks[0],
    title: "</textarea><script>alert(1)</script>",
  };
  const html = taskWorkroom(task, [task.phase], true);
  expect(html).not.toContain("<script>");
  expect(html).toContain("&lt;/textarea&gt;");
  expect(html).toContain("data-copy-brief");
  expect(html).toContain("자동 전송하지 않습니다");
});
