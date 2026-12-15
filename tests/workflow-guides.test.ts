import { expect, it } from "vitest";
import { pendingWorkflowGuide } from "../src/workflow-guide-route";
import { guideContent } from "../src/workflow-guides/page";
import { blankWorksheet } from "../src/workflow-guides/worksheet";
import { findScreen } from "../src/administration-catalog";
import { workflowGuides } from "../src/workflow-guides";

it("실무 양식 18개와 기존 메뉴 5개의 모든 탭에 원본·입력·확인·인계를 맞춘다", () => {
  const pages = Object.keys(workflowGuides);
  expect(pages.sort()).toEqual([
    "OPS-01", "OPS-02", "DEV-04", "DOC-01", "DOC-04", "EVAL-01", "EVAL-03", "EVAL-04",
    "OPS-04", "OPS-05", "DOC-02", "FIN-02", "FIN-03", "FIN-04", "FIN-01", "FIN-06", "SET-03", "SET-04",
    "APR-02", "APR-03", "APR-04", "APR-05", "HR-03",
  ].sort());
  for (const id of pages) {
    const screen = findScreen(id)!;
    const { plan, sheet, related } = workflowGuides[id]!;
    expect(Object.keys(plan.steps), id).toEqual(screen.tabs);
    for (const step of Object.values(plan.steps)) {
      expect(Object.keys(step).sort()).toEqual(["handoff", "input", "source", "verify"]);
      expect(Object.values(step).every(v => v.trim().length > 2)).toBe(true);
    }
    expect(sheet.columns).toHaveLength(5);
    expect(new Set(sheet.checks).size).toBe(3);
    for (const [destination, label] of related) {
      expect(destination).not.toBe(id);
      expect(findScreen(destination)?.page, label).toBeTruthy();
    }
    expect(new Set(related.map(([dest]) => dest)).size).toBe(related.length);
  }
});

it("결재·진행·반려·완료는 같은 원본과 상신 회차로 추적하고 재상신·실행을 분리한다", () => {
  const approvals = ["APR-02", "APR-03", "APR-05", "APR-04"].map(id => workflowGuides[id]!);
  expect(new Set(approvals.map(g => g.sheet)).size).toBe(1);
  expect(approvals[0].sheet.reference).toContain("상신 회차");
  expect(approvals[2].plan.steps["보완 중"].verify).toContain("두 번");
  expect(approvals[3].plan.steps["시행·지급 확인"].verify).toContain("결재 완료만으로");
});

it("실제 처리 버튼과 원본 조회가 있는 네 화면은 기존 기능을 유지하고 나머지 안내는 허용된 링크만 보여 준다", () => {
  const pilots = ["OPS-01", "OPS-02", "DOC-01", "EVAL-03"];
  for (const [id, guide] of Object.entries(workflowGuides)) {
    const screen = findScreen(id)!;
    const placeholder = pendingWorkflowGuide(screen.page);
    if (pilots.includes(id)) {
      expect(placeholder).toBeNull();
      continue;
    }
    expect(placeholder).toContain('data-guide-page="' + id + '"');
    const restricted = guideContent(id, () => false);
    expect(restricted).not.toMatch(/data-go=|data-admin-search|목록 검색/);
    expect(restricted).toContain("양식 검토안");
    expect(restricted).toContain("빈 양식 보기");
    expect(restricted.match(/data-workflow-step=/g)?.length).toBe(screen.tabs.length);
    for (const [target, label] of guide!.related) {
      const page = findScreen(target)!.page;
      const visible = guideContent(id, candidate => candidate === page);
      expect(visible).toContain(label);
      expect(visible.match(/data-go=/g)).toHaveLength(1);
    }
  }
  for (const route of ["계정 생성", "기안하기", "시간표", "업데이트 이력", "구매·물품", "XXX"])
    expect(pendingWorkflowGuide(route)).toBeNull();
});

it("빈 양식은 화면 값과 경로를 가져오지 않고 제목·기준·열·확인 항목만 사용한다", () => {
  const forms = new Set<string>();
  for (const guide of Object.values(workflowGuides)) {
    const html = blankWorksheet(guide!);
    forms.add(guide!.plan.form);
    expect(html).toContain(guide!.sheet.reference);
    for (const label of [...guide!.sheet.columns, ...guide!.sheet.checks]) expect(html).toContain(label);
    expect(html.match(/scope="row"/g)).toHaveLength(6);
    expect(html).not.toMatch(/<input|<form|<script|<button|<img|<a\b|<iframe|\bsrc=|https?:\/\//i);
  }
  expect(forms.size).toBe(20);
  const guide = workflowGuides["DOC-02"]!;
  const malicious = '</td><img src="/fake" onerror="bad">';
  const html = blankWorksheet({ ...guide, plan: { ...guide.plan, form: malicious } });
  expect(html).not.toContain(malicious);
  expect(html).toContain("&lt;img");
});
