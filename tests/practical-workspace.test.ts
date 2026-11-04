import { expect, it } from "vitest";
import {
  practicalAreas,
  topicPages,
  areaFor,
  selectedStep,
  workflowView,
  practicalHome,
} from "../src/practical-workspace";
import { workspacePages } from "../src/workspace-navigation";
import { pageFromUrl, pageUrl } from "../src/workspace-route";
import { projectStarts } from "../src/project-foundation";
import { seed } from "../src/model";
it("every workflow, topic and existing action resolves through the route allowlist", () => {
  for (const a of practicalAreas) {
    expect(a.steps).toHaveLength(5);
    for (const p of [a.home, ...a.children, ...a.actions.map((x) => x.page)]) {
      expect(workspacePages).toContain(p);
      expect(pageFromUrl(pageUrl("https://example.invalid", p))).toBe(p);
    }
    for (const s of a.steps)
      for (const field of [
        "title",
        "input",
        "check",
        "output",
        "role",
      ] as const)
        expect(s[field].length).toBeGreaterThan(0);
  }
  for (const page of Object.keys(topicPages))
    expect(areaFor(page)).toBeTruthy();
});
it("start source links cover all six real source documents, without inventing documents", () => {
  expect(new Set(practicalAreas.flatMap((a) => a.starts))).toEqual(
    new Set(projectStarts.map((p) => p.id)),
  );
  for (const a of practicalAreas) {
    const html = workflowView(a.home, seed, true, false);
    for (const id of a.starts)
      expect(html).toContain(`?view=foundation#start-${id}`);
  }
});
it("step state is allowlisted, deep-linked and has input/check/output/role labels", () => {
  expect(selectedStep("교육 업무실", "#step-education-4")).toBe(3);
  expect(selectedStep("교육생·배정", "")).toBe(1);
  expect(selectedStep("교육 업무실", "#step-budget-4")).toBe(0);
  expect(selectedStep("교육 업무실", "#step-education-99")).toBe(0);
  const html = workflowView(
    "교육 업무실",
    seed,
    true,
    false,
    "#step-education-4",
  );
  expect(html).toContain(
    'id="step-tab-education-4" role="tab" aria-selected="true"',
  );
  for (const key of ["입력", "확인", "출력", "담당 역할"])
    expect(html).toContain(`<dt>${key}</dt>`);
  expect(html).toContain("실제 완료 상태 아님");
});
it("unloaded state cannot disclose private records or pretend operational totals", () => {
  const s = structuredClone(seed);
  s.tasks[0].title = "PRIVATE 교육일지";
  for (const a of practicalAreas) {
    const html = workflowView(a.home, s, true, false);
    expect(html).not.toContain("PRIVATE");
    expect(html).not.toContain("0건");
    expect(html).not.toMatch(/\d+%/);
  }
  expect(practicalHome(s, true, false, "coordinator")).toContain("조회 전");
  expect(practicalHome(s, true, false, "coordinator")).not.toContain("PRIVATE");
});
it("capability labels distinguish connected collaboration, simulation, and unimplemented work", () => {
  expect(workflowView("개발 업무실", seed, true, true)).toContain(
    "연결됨 · 공용 개발 자료",
  );
  expect(workflowView("개발 업무실", seed, false, false)).toContain(
    "가상 체험 · 브라우저 임시저장",
  );
  for (const a of practicalAreas.filter((a) => a.id !== "development")) {
    const html = workflowView(a.home, seed, true, true);
    expect(html).toContain("설계 · 실무 데이터 미연결");
    expect(html).not.toContain("<form");
    expect(html).toContain("아직 제공하지 않는 기능");
  }
});
it("related task titles and ids are escaped; counts use only the shared model", () => {
  const s = structuredClone(seed);
  s.tasks = [
    { ...s.tasks[0], id: '" onclick="x', title: "교육일지 <script>x</script>" },
  ];
  const html = workflowView("교육 업무실", s, true, true);
  expect(html).not.toContain("<script>");
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toContain('onclick="x');
  expect(practicalHome(s, true, true, "")).toContain(
    "<dt>개발 작업</dt><dd>1</dd>",
  );
});
it("business safety rules and unresolved source limitations remain explicit", () => {
  const all = practicalAreas
    .flatMap((a) => [...a.pending, ...a.rules, ...a.steps.map((s) => s.check)])
    .join(" ");
  for (const text of [
    "e나라도움",
    "보탬e",
    "중복 지급",
    "무급 봉사자",
    "연차",
    "암호화",
    "실제 식수",
    "QR",
    "정산액",
  ])
    expect(all).toContain(text);
});
