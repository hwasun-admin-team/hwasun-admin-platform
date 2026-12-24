import { expect, test, type Page } from "@playwright/test";
import { seriesDotKey, seriesLinkedKey } from "../../src/workflow-dot-series";
import { scenario, seedCase, type Case } from "./staff-workflow-fixture";

function entry(closed: boolean, dotKey: string, title: string): Case {
  const base = seedCase(closed);
  return { ...base, year: 2026, dueOn: closed ? "2026-11-24" : "2026-12-23",
    steps: [{ ...base.steps[0], subtasks: [{ key: dotKey, title, important: false, done: closed }] }] };
}

function mapCase(row: Case) {
  return { ...row, startOn: null, section: "공통 업무", expenditure: false, archiveClass: null, completedAt: null,
    purchaseLinked: false, recurring: false, canEdit: false, materialCount: 0, rollupMaterialCount: 0,
    stages: row.steps.map((step, i) => ({ ...step, position: i + 1, materialCount: 0,
      dots: step.subtasks?.map(dot => ({ ...dot, materialCount: 0 })) ?? [] })) };
}

const first = entry(true, "archive-origin", "강사비 서명 확인");
const nextTitle = "12월 지출 검토와 증빙 정리 " + "전자결재첨부자료확인".repeat(6);
const archiveUrl = "/?view=common-staff-duties&dutyPanel=archive";
const openSeries = async (page: Page) => {
  await page.goto(archiveUrl);
  await page.getByRole("button", { name: "점 업무 묶음", exact: true }).click();
};

for (const width of [320, 1149]) {
  test(`보관함 복사 계열은 제목이 달라도 묶고 정확한 점 업무로 이동한다 · ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 880 });
    const key = await seriesDotKey(first.id, first.steps[0].key, "archive-origin");
    const next = entry(false, key, nextTitle);
    const hidden = { ...mapCase(next), id: "98000000-0000-4000-8000-000000000088", title: "목록 밖 업무" };
    const { commands } = await scenario(page, "staff", [first, next]);
    const sameTitle = mapCase(first);
    sameTitle.stages[0].dots.push({ ...sameTitle.stages[0].dots[0], key: "independent" });
    await page.route("**/rest/v1/rpc/portal_staff_workflow_map_v2", route =>
      route.fulfill({ json: { cases: [sameTitle, mapCase(next), hidden], links: [] } }));
    await openSeries(page);
    const series = page.getByRole("region", { name: "점 업무 묶음 목록" });
    await expect(series.getByRole("status")).toHaveText("묶음 1개 · 점 업무 2건");
    await expect(series).not.toContainText("목록 밖 업무");
    const search = series.getByRole("searchbox", { name: "묶음 검색" });
    await search.fill("ㄱㅅㅂ");
    await expect(series.getByRole("listitem").first()).toContainText(nextTitle);
    await expect(series.getByRole("listitem").last()).toContainText("원본");
    await expect(series.getByRole("listitem").last()).toContainText("완료");
    await expect(series.getByRole("listitem").first()).toContainText("미완료");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await series.screenshot({ path: info.outputPath("archive-" + width + ".png") });
    await search.fill("증빙 정리");
    await expect(series.getByRole("listitem")).toHaveCount(2);
    await series.getByRole("combobox").selectOption("2026-12");
    await expect(series.getByRole("listitem")).toHaveCount(1);
    const opener = series.getByRole("button", { name: /12월 지출/ });
    await opener.press("Enter");
    await expect(page.locator('[data-workflow-subtask="' + key + '"]')).toBeFocused();
    await page.getByRole("button", { name: "점 업무 묶음으로" }).click();
    await expect(opener).toBeFocused();
    await expect(search).toHaveValue("증빙 정리");
    await expect(series.getByRole("combobox")).toHaveValue("2026-12");
    await series.getByRole("button", { name: "초기화" }).click();
    await expect(search).toBeFocused();
    await series.getByRole("button", { name: /강사비 서명 확인/ }).click();
    await expect(page.locator('[data-workflow-subtask="archive-origin"]')).toBeFocused();
    expect(commands).toHaveLength(0);
  });
}

test("이전에 연결한 점 업무는 단계로 이동하며 조회 실패 후 다시 열 수 있다", async ({ page }) => {
  const link = { id: "98000000-0000-4000-8000-000000000097", dutyId: "98000000-0000-4000-8000-000000000096",
    caseId: first.id, stepKey: first.steps[0].key, childIndex: null, title: "복사한 독립 업무", occurrenceOn: "2026-11-01",
    hasWorkflow: false, wholeCase: false, sourceRevision: 1, revision: 1, canMove: false, recurring: false, completedAt: null,
    startOn: null, dueOn: null, materialCount: 0 };
  const next = entry(false, await seriesLinkedKey(link), nextTitle);
  await scenario(page, "staff", [first, next]);
  await page.route("**/rest/v1/rpc/portal_staff_workflow_map_v2", route =>
    route.fulfill({ json: { cases: [mapCase(first), mapCase(next)], links: [link] } }));
  await page.route("**/rest/v1/rpc/portal_staff_workflow_map_v2", route => route.fulfill({ status: 403, json: { code: "42501" } }), { times: 1 });
  await openSeries(page);
  await expect(page.getByText("점 업무 묶음을 불러오지 못했습니다.")).toBeVisible();
  await page.getByRole("region", { name: "공유 업무 보관함", exact: true }).getByRole("button", { name: "다시 조회", exact: true }).click();
  await page.getByRole("button", { name: /연결한 점 업무/ }).click();
  await expect(page.locator('[data-workflow-step="' + first.steps[0].key + '"]')).toBeFocused();
});

test("묶음을 연 뒤 이동된 점 업무와 열람 권한 변경을 안전하게 처리한다", async ({ page }) => {
  const next = entry(false, await seriesDotKey(first.id, first.steps[0].key, "archive-origin"), "이번 달 점검");
  await scenario(page, "staff", [first, { ...next, steps: seedCase(false).steps }]);
  await page.route("**/rest/v1/rpc/portal_staff_workflow_map_v2", route =>
    route.fulfill({ json: { cases: [mapCase(first), mapCase(next)], links: [] } }));
  await openSeries(page);
  await page.getByRole("button", { name: /이번 달 점검/ }).click();
  const detail = page.getByRole("region", { name: "보관함 업무 상세" });
  await expect(detail.getByText("선택한 업무가 이동했거나 삭제되어 전체 진행 단계를 표시합니다.")).toBeVisible();
  await detail.getByRole("button", { name: "점 업무 묶음으로" }).click();
  await page.route("**/rest/v1/rpc/portal_staff_workflow_map_v2", route =>
    route.fulfill({ json: { cases: [mapCase(next)], links: [] } }));
  await page.route("**/rest/v1/rpc/portal_staff_workflow_get_v1", route =>
    route.fulfill({ status: 403, json: { code: "42501" } }));
  await page.getByRole("button", { name: /강사비 서명 확인/ }).click();
  await expect(detail.getByRole("alert")).toBeVisible();
  await expect(detail).not.toContainText("강사비 서명 확인");
  await detail.getByRole("button", { name: "점 업무 묶음으로" }).click();
  await expect(page.getByText(/아직 볼 수 있는 묶음이 없습니다/)).toBeVisible();
  await expect(page.getByRole("button", { name: /강사비 서명 확인/ })).toHaveCount(0);
});
