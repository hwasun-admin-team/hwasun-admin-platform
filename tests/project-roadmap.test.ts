import { expect, it } from "vitest";
import { seed } from "../src/model";
import {
  roadmapBranches,
  projectRoadmap,
  taskWorkroom,
  nextStep,
} from "../src/project-roadmap";
it("branches follow current shared phases and include uncategorized task phases", () => {
  const s = structuredClone(seed);
  s.phases = ["빈 분야"];
  s.tasks[0].phase = "새 분야";
  const branches = roadmapBranches(s);
  expect(branches[0].name).toBe("빈 분야");
  expect(branches.flatMap((b) => b.tasks)).toHaveLength(s.tasks.length);
  expect(branches.find((b) => b.name === "새 분야")?.tasks[0].id).toBe("T01");
});
it("preserves empty and prototype-named phases, task order and frozen input", () => {
  const s = {
    ...structuredClone(seed),
    phases: ["빈 분야", "__proto__", "constructor", "빈 분야"],
    tasks: [
      { ...seed.tasks[0], id: "A", phase: "constructor" },
      { ...seed.tasks[0], id: "B", phase: "새 분야" },
      { ...seed.tasks[0], id: "C", phase: "__proto__" },
      { ...seed.tasks[0], id: "D", phase: "constructor" },
    ],
  };
  const original = structuredClone(s);
  for (const task of s.tasks) Object.freeze(task);
  Object.freeze(s.tasks);
  Object.freeze(s.phases);
  Object.freeze(s);
  const branches = roadmapBranches(s);
  expect(branches.map((branch) => branch.name)).toEqual([
    "빈 분야", "__proto__", "constructor", "새 분야",
  ]);
  expect(branches.map((branch) => branch.tasks.map((task) => task.id))).toEqual([
    [], ["C"], ["A", "D"], ["B"],
  ]);
  expect(s).toEqual(original);
});
it("tree changes when persisted task title, phase or status changes", () => {
  const s = structuredClone(seed);
  s.tasks[0].title = "새로운 공용 계획";
  s.tasks[0].phase = "새 가지";
  s.tasks[0].status = "개발";
  const html = projectRoadmap(s, true, true);
  expect(html).toContain("새로운 공용 계획");
  expect(html).toContain("새 가지");
  expect(html).toContain('data-open-task="T01"');
  expect(html).toContain("공용 DB 자료");
});
it("completion totals and phase progress agree, including an empty phase", () => {
  const s = {
    ...structuredClone(seed),
    phases: ["교육", "예산", "빈 분야"],
    tasks: [
      { ...seed.tasks[0], id: "A", phase: "교육", status: "완료" as const },
      { ...seed.tasks[0], id: "B", phase: "교육", status: "개발" as const },
      { ...seed.tasks[0], id: "C", phase: "예산", status: "완료" as const },
    ],
  };
  const html = projectRoadmap(s, true, true);
  expect(html).toContain("2 / 3 작업 완료 표시");
  expect(html).toContain('aria-label="교육 완료율" max="100" value="50"');
  expect(html).toContain('aria-label="예산 완료율" max="100" value="100"');
  expect(html).toContain('aria-label="빈 분야 완료율" max="100" value="0"');
});
it("empty authenticated state never invents seed progress", () => {
  const html = projectRoadmap(
    { schemaVersion: 1, tasks: [], feedback: [], decisions: [] },
    true,
    false,
  );
  expect(html).toContain("0 / 0");
  expect(html).not.toContain("T01");
  expect(html).toContain("전체 프로젝트의 진척도를 뜻하지 않습니다");
});
it("escapes titles, owners, IDs, phases and blocker descriptions", () => {
  const t = {
    ...seed.tasks[0],
    id: '"><img src=x>',
    title: "<script>alert(1)</script>",
    owner: '" onfocus="alert(1)',
    phase: "<svg/onload=x>",
    blocked: "<img src=x onerror=x>",
  };
  const s = { ...seed, tasks: [t], phases: [t.phase] };
  for (const html of [
    projectRoadmap(s, true, true),
    taskWorkroom(t, [t.phase], true),
  ]) {
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<svg");
    expect(html).toContain("&lt;");
  }
});
it("blockers and unassigned work take priority over stage guidance", () => {
  expect(nextStep({ ...seed.tasks[0], blocked: "승인 필요" })).toBe(
    "먼저 해결: 승인 필요",
  );
  expect(nextStep({ ...seed.tasks[0], owner: "미배정" })).toContain(
    "담당자를 정하고",
  );
  expect(nextStep({ ...seed.tasks[0], status: "완료" })).toContain(
    "배포 성공을 뜻하지 않습니다",
  );
});
it("workroom preserves existing task-edit save contract and distinguishes outputs", () => {
  const html = taskWorkroom(seed.tasks[0], [seed.tasks[0].phase], true);
  for (const name of ["title", "phase", "owner", "status", "blocked"])
    expect(html).toContain(`name="${name}"`);
  expect(html).toContain('data-task="T01"');
  expect(html).toContain('aria-current="step"');
  expect(html).toContain("아직 저장할 수 없습니다");
});

it("read-only task plan is explicitly disabled without hiding the saved-task AI brief", () => {
  const html = taskWorkroom(seed.tasks[0], [seed.tasks[0].phase], true, false);
  expect(html).toContain("<fieldset disabled>");
  expect(html).toContain("현재 역할에서는 계획을 읽을 수만 있습니다");
  expect(html).toContain("data-copy-brief");
  expect(
    taskWorkroom(seed.tasks[0], [seed.tasks[0].phase], true, true),
  ).not.toContain("<fieldset disabled>");
});
