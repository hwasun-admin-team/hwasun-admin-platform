import { it, expect } from "vitest";
import { ownerDashboard, feedbackExcerpt, feedbackDescription } from "../src/owner-dashboard";
import { seed } from "../src/model";
it("unverified view never renders cached private names or fake zero counts", () => {
  const s = structuredClone(seed);
  s.tasks[0].title = "PRIVATE NAME";
  s.decisions[0].title = "PRIVATE DECISION";
  const html = ownerDashboard(s, true, false);
  expect(html).not.toContain("PRIVATE");
  expect(html).toContain("조회 전");
  expect(html).toContain("<strong>—</strong>");
});
it("actual queues link existing blocker, review task, decisions and feedback only", () => {
  const html = ownerDashboard(seed, true, true);
  expect(html).toContain('data-open-task="T03"');
  expect(html).toContain('data-open-task="T02"');
  expect(html).toContain('data-task-queue="blocked"');
  expect(html).toContain('data-open-feedback="F-demo"');
  expect(html).toContain("배포 성공이나 상용 준비율을 뜻하지 않습니다");
});
it("every queue label safely escapes user-provided content", () => {
  const s = structuredClone(seed);
  s.tasks[2].title = "<img src=x onerror=alert(1)>";
  s.feedback[0].description = "<script>bad</script>";
  const html = ownerDashboard(s, true, true);
  expect(html).not.toContain("<script>");
  expect(html).not.toContain("<img");
  expect(html).toContain("&lt;script&gt;");
});
it("empty verified data is distinct from unverified and demo", () => {
  const empty = {
    schemaVersion: 1 as const,
    tasks: [],
    feedback: [],
    decisions: [],
    phases: [],
  };
  expect(ownerDashboard(empty, true, true)).toContain("<strong>0</strong>");
  expect(ownerDashboard(seed, false, false)).toContain("가상자료 체험 현황");
  expect(ownerDashboard(empty, true, true)).not.toContain("조회 전");
});
it("completed tasks remain accessible in the collapsed full inventory, not lost from dashboard", () => {
  const html = ownerDashboard(seed, true, true);
  expect(html).toContain("전체 작업 목록");
  expect(html).toContain('data-open-task="T01"');
  expect(html).toContain('scope="col"');
});

it("long feedback is summarized without losing full-detail navigation", () => {
  const state = structuredClone(seed);
  state.feedback[0].description = "가".repeat(1000);
  const html = ownerDashboard(state, true, true);
  expect(feedbackExcerpt(state.feedback[0].description)).toHaveLength(91);
  expect(html).not.toContain("가".repeat(92));
  expect(html).toContain('data-open-feedback="F-demo"');
  expect(html).toContain('data-feedback-queue="unfinished"');
});
it("excerpt uses characters not broken emoji halves and escapes after shortening", () => {
  expect(feedbackExcerpt("😀".repeat(100))).toBe("😀".repeat(90) + "…");
  expect(feedbackExcerpt("  a\n b  ")).toBe("a b");
});

it("long feedback detail keeps the full original escaped behind a native disclosure", () => {
  const text = "<img src=x onerror=alert(1)>\n" + "나".repeat(200);
  const html = feedbackDescription(text);
  expect(html).toContain('<details class="feedback-full-text"><summary>전체 의견 보기');
  expect(html).not.toContain("<img");
  expect(html).not.toContain(" open");
  expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;\n" + "나".repeat(200));
  expect(feedbackDescription("짧은 의견")).toBe("<h2>짧은 의견</h2>");
});
