import { expect, it } from "vitest";
import { workstreams, workstreamOverview } from "../src/workstream-overview";
import { seed } from "../src/model";
it("keeps agreed first release and later inventory separate from proposals", () => {
  expect(
    workstreams.filter((a) => a.scope === "1차 개발").map((a) => a.id),
  ).toEqual(["approval", "journal"]);
  expect(workstreams.find((a) => a.id === "inventory")?.scope).toBe(
    "후속 계획",
  );
  for (const id of ["participants", "schedule", "records"])
    expect(workstreams.find((a) => a.id === id)?.scope).toBe("추가 제안");
});
it("each area has concrete participation and dependencies", () => {
  expect(new Set(workstreams.map((a) => a.id)).size).toBe(workstreams.length);
  for (const a of workstreams) {
    expect(a.steps).toHaveLength(4);
    expect(a.activities.length).toBeGreaterThan(0);
    for (const field of [
      a.purpose,
      a.deliverables,
      a.beginner,
      a.depends,
      a.boundary,
    ])
      expect(field.length).toBeGreaterThan(10);
  }
});
it("does not expose seed or private task titles without verified shared load", () => {
  const s = structuredClone(seed);
  s.tasks[0].title = "사업 방향 PRIVATE-TASK";
  const html = workstreamOverview(s, false);
  expect(html).not.toContain("PRIVATE-TASK");
  expect(html).not.toContain("data-open-task=");
  expect(html).toContain("실제 작업별 담당·접근권한을 지정하지 않습니다");
});
it("links only actual matching current tasks and labels heuristic relationship", () => {
  const s = structuredClone(seed);
  s.tasks = [{ ...s.tasks[0], id: "real-id", title: "교육일지 검토" }];
  const html = workstreamOverview(s, true);
  expect(html).toContain('data-open-task="real-id"');
  expect(html).toContain("정식 분야 배정이나 분야 전체 완료율이 아닙니다");
  expect(html).not.toContain('data-open-task="T02"');
});
it("escapes actual task data and never turns a volunteer instruction into a form", () => {
  const s = structuredClone(seed);
  s.tasks = [
    {
      ...s.tasks[0],
      id: '"><img src=x>',
      title: "교육일지 <script>x</script>",
      owner: "<img src=x>",
    },
  ];
  const html = workstreamOverview(s, true);
  expect(html).not.toContain("<script>");
  expect(html).not.toContain("<img");
  expect(html).not.toContain("<form");
  expect(html).toContain("&lt;script&gt;");
});
it("states beginner tool path and no automatic deployment claims", () => {
  const html = workstreamOverview(seed, false);
  expect(html).toContain("GPT 구독은 이 사이트 참여의 필수 조건이 아닙니다");
  expect(html).toContain("자동 배포되지는 않습니다");
  expect(html).toContain("카드 결제·송금·금전 지급 기능은 계획하지 않습니다");
});
