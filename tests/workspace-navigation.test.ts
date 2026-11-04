import { practicalAreas } from "../src/practical-workspace";
import { expect, it } from "vitest";
import {
  departments,
  departmentFor,
  departmentWorkspace,
  workspaceNavigation,
  workspaceStart,
  workspacePages,
} from "../src/workspace-navigation";
import { seed } from "../src/model";
it("all previous routes remain reachable under meaningful domains", () => {
  for (const page of [
    "안내",
    "로드맵",
    "작업 보드",
    "샘플 검토",
    "제안·검수",
    "결정사항",
    "책임자 대시보드",
    "전자결재 체험",
    "분야별 공동개발",
    "설명회 · 참여 분야",
  ])
    expect(workspacePages).toContain(page);
  expect(departmentFor("샘플 검토")?.id).toBe("education");
  expect(departmentFor("전자결재 체험")?.id).toBe("approval");
  expect(departmentFor("물품 업무실")?.id).toBe("inventory");
});
it("navigation has mobile options and color-independent text and symbols", () => {
  const html = workspaceNavigation("샘플 검토");
  expect(html).toContain('id="workspace-route"');
  expect(html).toContain('aria-current="page"');
  for (const d of practicalAreas) {
    expect(html).toContain(d.name);
    expect(html).toContain(`area-${d.id}`);
    expect(html).toContain(d.icon);
  }
  expect(new Set(workspacePages).size).toBe(workspacePages.length);
});
it("never displays private counters or titles before project data load", () => {
  const s = structuredClone(seed);
  s.tasks[0].title = "PRIVATE 사업 방향";
  expect(workspaceStart(s, true, false, "coordinator")).toContain("조회 전");
  expect(workspaceStart(s, true, false, "coordinator")).not.toContain(
    "<dd>5</dd>",
  );
  expect(departmentWorkspace("관리 업무실", s, true, false)).not.toContain(
    "PRIVATE",
  );
});
it("role recommendations do not grant permissions or assert ownership", () => {
  expect(workspaceStart(seed, true, true, "coordinator")).toContain(
    "전체 현황 확인",
  );
  expect(workspaceStart(seed, true, true, "developer")).toContain(
    "담당자 표기로 작업을 찾아",
  );
  expect(workspaceStart(seed, true, true, "reviewer")).toContain(
    "교육일지 화면 검토",
  );
});
it("inventory contains no pretend registration and simulations are marked", () => {
  const html = departmentWorkspace("물품 업무실", seed, true, true);
  expect(html).toContain("실제 물품 등록·스캔·재고 저장 기능은 아직 없습니다");
  expect(html).not.toContain("<form");
  expect(departmentWorkspace("결재 업무실", seed, true, true)).toContain(
    "가상자료만",
  );
});
it("task content is escaped and links only current matching tasks", () => {
  const s = structuredClone(seed);
  s.tasks = [
    {
      ...s.tasks[0],
      id: '"><img src=x>',
      title: "교육일지 <script>x</script>",
      blocked: "<svg onload=x>",
    },
  ];
  const html = departmentWorkspace("교육 업무실", s, true, true);
  expect(html).not.toContain("<script>");
  expect(html).not.toContain("<img");
  expect(html).not.toContain("<svg");
  expect(html).toContain("&lt;script&gt;");
});
