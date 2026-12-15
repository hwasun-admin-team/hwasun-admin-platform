import { test, expect, type Page } from "@playwright/test";
import { newOfficialDraft, type OfficialDraft } from "../../src/official-draft-model";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { workflowFixture } from "../workflow-fixture";
import { replyRolePageRead } from "../role-page-fixture";
import { goTo } from "../ui-navigation";

const issued: OfficialDraft = {
  id: "a1000000-0000-4000-8000-000000000001", revision: 3, number: "교육팀2026-031", sequence: 31,
  data: { ...newOfficialDraft(), year: 2026, date: "2026-11-01", title: "합성 겨울 발표회", body: "검사용 합성 본문", attachments: "합성 첨부" },
  createdBy: ids.operator, updatedAt: "2026-11-01T00:00:00Z",
};
const draft: OfficialDraft = {
  ...issued, id: "a1000000-0000-4000-8000-000000000002", number: null, sequence: null,
  data: { ...issued.data, date: "2026-11-02", title: "미발급 합성 원고" },
};
const reply = { projectId: ids.project, contractVersion: "official-draft-1", documents: [draft, issued], counters: [], canConfigure: false };

async function setup(page: Page) {
  const { policy } = await workflowFixture(page);
  const calls = { reads: 0, writes: 0 };
  page.on("request", request => {
    if (request.url().endsWith("/rpc/portal_official_draft_read")) calls.reads++;
  });
  await page.route("**/rpc/portal_official_draft_read", route => {
    expect(route.request().postDataJSON()).toEqual({ p_project_id: ids.project, p_expected_actor_id: ids.operator });
    return route.fulfill({ json: reply });
  });
  await page.route("**/rpc/portal_official_draft_command", route => {
    calls.writes++;
    return route.abort();
  });
  await loginAccessActor(page, "operator");
  const open = page.getByRole("button", { name: "발급 문서번호 찾기" });
  return { policy, calls, open, list: page.locator(".od-number-list") };
}

test("문서기록은 발급번호만 보여 주며 기안하기의 검색 조건과 미저장 초안을 덮지 않는다", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const { calls, open, list } = await setup(page);
  await goTo(page, "기안하기");
  await expect(page.locator("[data-od-open]")).toHaveCount(2);
  await page.locator("#od-search").fill("미발급");
  await page.locator("#od-kind-filter").selectOption("internal");
  await page.locator("#od-new").click();
  await page.locator("#od-form [name=title]").fill("합성 미저장 문안");
  await goTo(page, "문서기록");
  await expect(open).toBeVisible();
  expect(calls.reads).toBe(1);
  await open.press("Enter");
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list).toContainText("교육팀2026-031");
  await expect(list).toContainText("발송·접수");
  await expect(list).not.toContainText(/미발급|미저장|합성 본문|합성 첨부/);
  const filter = list.getByRole("searchbox");
  await filter.fill("없는 번호");
  await expect(list).toContainText("일치하는 번호가 없습니다");
  await filter.fill("겨울발표");
  await expect(list).toContainText("교육팀2026-031");
  await expect(filter).toBeFocused();
  await expect(list.locator("#od-import, #od-new, [data-od-copy]")).toHaveCount(0);
  await list.getByRole("button", { name: "기안 화면 열기" }).click();
  await expect(page.locator("#od-form [name=title]")).toHaveValue("합성 미저장 문안");
  await page.locator("[data-od-tab=select]").click();
  await expect(page.locator("#od-search")).toHaveValue("미발급");
  await expect(page.locator("#od-kind-filter")).toHaveValue("internal");
  expect(calls).toEqual({ reads: 2, writes: 0 });
});

for (const [width, source, step] of [
  [1366, "공문수발", "회신 기한"], [320, "문서기록", "보존·폐기 검토"],
] as const) test(`번호 확인 후 읽던 ${step} 탭과 키보드 초점으로 돌아간다`, async ({ page }) => {
  await page.setViewportSize({ width, height: width === 320 ? 640 : 768 });
  const { calls, open, list } = await setup(page);
  await goTo(page, source);
  const guide = page.locator(".workflow-entry");
  const active = guide.getByRole("tab", { name: step, exact: true });
  await active.click();
  await open.press("Enter");
  await list.getByRole("searchbox").fill("겨울");
  await expect(list).toContainText("교육팀2026-031");
  if (width === 1366) await list.getByRole("button", { name: source + " · 돌아가기" }).click();
  else await page.goBack();
  await expect(active).toHaveAttribute("aria-selected", "true");
  await expect(active).toBeFocused();
  await expect(guide.getByRole("tabpanel", { name: step })).toBeVisible();
  expect(await active.evaluate(el => {
    const r = el.getBoundingClientRect();
    return [r.top + 2, r.bottom - 2].every(y => el.contains(document.elementFromPoint(r.x + 4, y)));
  })).toBe(true);
  await expect(page.locator("body")).not.toContainText("교육팀2026-031");
  expect(await page.evaluate(() => decodeURIComponent(location.href + JSON.stringify(history.state)))).not.toContain("겨울");
  await goTo(page, "원장 대시보드");
  await expect(page.getByRole("region", { name: "원장 업무 대시보드" })).toBeVisible();
  await goTo(page, source);
  await expect(guide.getByRole("tab").first()).toHaveAttribute("aria-selected", "true");
  expect(calls).toEqual({ reads: 1, writes: 0 });
});

test("발급번호를 본 뒤 기안 접근이 사라지면 번호와 이전 탭을 되살리지 않는다", async ({ page }) => {
  const { policy, calls, open, list } = await setup(page);
  await goTo(page, "공문수발");
  const guide = page.locator(".workflow-entry");
  await guide.getByRole("tab", { name: "회신 기한" }).click();
  await open.click();
  await expect(list).toContainText("교육팀2026-031");
  await page.route("**/rpc/portal_role_page_read_v5", route => replyRolePageRead(route, {
    actorId: ids.operator, projectId: ids.project, role: "operator", canManage: true,
    revision: policy.revision + 1, blockedPages: ["approvals-compose"],
  }));
  await page.goBack();
  await expect(guide.getByRole("tab").first()).toHaveAttribute("aria-selected", "true");
  await expect(open).toHaveCount(0);
  await expect(list).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("교육팀2026-031");
  expect(calls).toEqual({ reads: 1, writes: 0 });
});

test("번호 확인 실패와 미발급을 구분하고 원래 공문수발로 돌아간다", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { calls, open, list } = await setup(page);
  await goTo(page, "공문수발");
  await expect(open).toBeVisible();
  expect(calls.reads).toBe(0);
  await page.route("**/rpc/portal_official_draft_read", route =>
    route.fulfill({ json: { ...reply, projectId: "a1000000-0000-4000-8000-000000000003" } }), { times: 1 });
  await open.click();
  await expect(list.getByRole("alert")).toBeVisible();
  await expect(list).not.toContainText(/교육팀2026|발급 번호가 없습니다|합성/);
  await list.getByRole("button", { name: "다시 조회" }).click();
  const number = list.getByText("교육팀2026-031", { exact: true });
  await expect(number).toBeInViewport({ ratio: .99 });
  const box = await number.boundingBox();
  expect(box!.y + box!.height).toBeLessThan(575);
  await list.getByRole("button", { name: /공문수발.*돌아가기/ }).click();
  await expect(open).toBeVisible();
  await expect(open).toBeFocused();
  await expect(list).toHaveCount(0);
  await page.route("**/rpc/portal_official_draft_read", route => route.fulfill({ json: { ...reply, documents: [draft] } }), { times: 1 });
  await open.click();
  await expect(list).toContainText("확인된 발급 번호가 없습니다");
  await expect(list).not.toContainText(/교육팀2026|미발급 합성 원고/);
  expect(calls).toEqual({ reads: 3, writes: 0 });
});

test("열기 직전 기안 권한을 회수하면 바로가기와 번호 조회가 중단된다", async ({ page }) => {
  const { policy, calls, open } = await setup(page);
  await goTo(page, "문서기록");
  await expect(open).toBeVisible();
  policy.blockedPages.set("operator", ["approvals-compose"]);
  await open.click();
  await expect(page.locator("#notice")).toContainText("기안 문서의 열람 권한");
  await expect(page.locator("#official-draft-workspace")).toHaveCount(0);
  await goTo(page, "공문수발");
  await expect(page.getByRole("button", { name: "빈 양식 보기" })).toBeVisible();
  await expect(open).toHaveCount(0);
  await expect(page.locator('main [data-go="기안하기"]')).toHaveCount(0);
  expect(calls).toEqual({ reads: 0, writes: 0 });
});

test("번호 조회 중 복귀하면 늦은 결과를 버리고 다른 문서에 섞지 않는다", async ({ page }) => {
  const { calls, open, list } = await setup(page);
  await goTo(page, "문서기록");
  let release!: () => void;
  const gate = new Promise<void>(done => { release = done; });
  await page.route("**/rpc/portal_official_draft_read", async route => {
    await gate;
    await route.fulfill({ json: reply });
  }, { times: 1 });
  const pending = page.waitForRequest(r => r.url().endsWith("/rpc/portal_official_draft_read"));
  try {
    await open.click();
    await pending;
    await expect(list.getByRole("status")).toContainText("확인하고 있습니다");
    await list.getByRole("button", { name: /문서기록.*돌아가기/ }).click();
    await expect(open).toBeVisible();
  } finally { release(); }
  await page.route("**/rpc/portal_official_draft_read", route => route.fulfill({ json: { ...reply, documents: [] } }), { times: 1 });
  await open.click();
  await expect(list).toContainText("확인된 발급 번호가 없습니다");
  await expect(list).not.toContainText("교육팀2026-031");
  expect(calls).toEqual({ reads: 2, writes: 0 });
});
