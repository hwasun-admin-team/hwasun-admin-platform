import { expect, test, type Page } from "@playwright/test";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageFixtureSnapshot } from "../role-page-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { goTo } from "../ui-navigation";
import { educationOrigin } from "./education-shared-fixture";
import { emptyAccessPermissions } from "../../src/account-access-model";
import type { FlexCommand, FlexItem, FlexSnapshot } from "../../src/journal-flex-model";

const rpc = educationOrigin + "/rest/v1/rpc/";
const title = "시간표 없는 특강";
const date = "2025-05-09";

function scenario() {
  const rows = new Map<string, { owner: string; item: FlexItem }>();
  const writes: FlexCommand[] = [];
  const regular: string[] = [];
  let failOnce = false;
  async function visit(page: Page, who: "teacher" | "staff" | "volunteer") {
    const teacher = who === "teacher", volunteer = who === "volunteer", reviewer = who === "staff";
    const actor = teacher ? "teacher" : "staff";
    const actorId = ids[actor];
    const role = teacher ? "instructor" : volunteer ? "volunteer" : "education-lead";
    const service = rolePageRouteService("education-lead");
    service.policies.set("instructor", ["dashboard-instructor", "education-programs", "education-journal"]);
    service.policies.set("education-lead", ["dashboard-staff", "education-journal"]);
    const api = await service.attach(page);
    if (volunteer) {
      const account = api.accounts.get(actorId)!;
      account.permissions = emptyAccessPermissions();
      account.permissions.programs.read = true;
      await page.route(rpc + "portal_role_page_read_v5", route => route.fulfill({ json: rolePageFixtureSnapshot({
        projectId: ids.project, actorId, role: "volunteer", allowedPages: ["dashboard-staff", "education-programs"],
        roleExceptionPages: ["education-journal"],
      }) }));
    }
    await page.route(rpc + "portal_staff_workflow_help_v1", route => route.fulfill({ json: [] }));
    const scope = { actorId, projectId: ids.project };
    await page.route(rpc + "portal_journal_notifications", route => {
      regular.push("notifications");
      return route.fulfill({ json: { ...scope, items: [] } });
    });
    await page.route(rpc + "portal_journal_snapshot", route => {
      regular.push("snapshot");
      return route.fulfill({ json: { ...scope, canManage: reviewer, canReview: reviewer,
        programs: [], journals: [], instructors: [] } });
    });
    await page.route(rpc + "portal_journal_command", route => {
      regular.push("command");
      return route.fulfill({ status: 403, json: { code: "42501" } });
    });
    await page.route(rpc + "portal_journal_flex", route => {
      const request = route.request(), body = request.postDataJSON();
      expect(body).toEqual({ p_project_id: ids.project, p_expected_actor_id: actorId, p_command: body.p_command });
      const command = body.p_command as FlexCommand | null;
      if (command) {
        const { id, expectedRevision, type } = command;
        expect(id).toMatch(/^[0-9a-f-]{36}$/);
        const previous = rows.get(id);
        expect(expectedRevision).toBe(previous?.item.revision ?? 0);
        writes.push(command);
        if (failOnce) {
          failOnce = false;
          return route.fulfill({ status: 409, json: { code: "40001", message: "flex_revision" } });
        }
        const owner = previous?.owner ?? actorId;
        const item: FlexItem = previous?.item ?? { id, mine: true, author: teacher ? "예시 강사" : "예시 직원",
          date: "", title: "", kind: "특강", topic: "", content: "", startTime: "", endTime: "",
          status: "draft", reason: "", revision: 0, updatedAt: "" };
        if (type === "save" || type === "save_submit") {
          expect(owner).toBe(actorId);
          const { title, date, kind, startTime, endTime, topic, content } = command;
          Object.assign(item, { title, date, kind, startTime, endTime, topic, content });
          if (type === "save_submit") {
            expect(item.topic.trim()).toBeTruthy();
            expect(item.content.trim()).toBeTruthy();
            item.status = "submitted";
            item.reason = "";
          }
        } else {
          expect(reviewer && actorId !== owner && item.status === "submitted").toBe(true);
          item.status = type === "review" ? "reviewed" : "returned";
          item.reason = command.reason ?? "";
        }
        item.revision++;
        item.updatedAt = new Date().toISOString();
        rows.set(id, { owner, item });
      }
      const data: FlexSnapshot = { ...scope, role, canWrite: true, canReview: reviewer, items: [...rows.values()]
        .filter(row => row.owner === actorId || (reviewer && (row.item.status === "submitted" || row.item.status === "reviewed")))
        .map(({ owner, item }) => ({ ...item, mine: owner === actorId })) };
      return route.fulfill({ json: data });
    });
    await loginAccessActor(page, actor);
    await goTo(page, "교육일지 작업실");
    if (!volunteer) await page.locator('[data-mode="flex"]').click();
    await expect(page.locator("[data-flex-form]")).toBeVisible();
    await page.setViewportSize({ width: 320, height: 800 });
    return ui(page);
  }
  return { visit, writes, regular, fail: () => { failOnce = true; } };
}

function ui(page: Page) {
  const panel = page.locator(".journal-flex");
  const field = (name: string) => panel.locator(`[name="${name}"]`);
  const action = (type: FlexCommand["type"]) => panel.locator(`[data-flex-action="${type}"]`);
  const message = panel.locator("[data-flex-message]");
  return {
    panel, field, action, message,
    refresh: panel.locator("[data-flex-refresh]"),
    open: panel.locator("[data-flex-open]"),
    async schedule(name: string, day: string) {
      await field("title").fill(name);
      await field("date").fill(day);
      await field("startTime").fill("09:15");
      await field("endTime").fill("10:35");
    },
    async send(type: FlexCommand["type"]) {
      if (type === "review" || type === "return") page.once("dialog", dialog => void dialog.accept());
      await action(type).click();
      await expect(message).toContainText(({ save: "임시저장했습니다", save_submit: "저장하고 제출했습니다",
        return: "보완 요청을 보냈습니다", review: "검토를 완료했습니다" })[type]);
    },
    async fits() {
      expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await expect(panel.locator("input[type=file]")).toHaveCount(0);
    },
  };
}

test("특강 일지의 예정 저장·이어쓰기·중복 방지·보완·재제출·검토가 정규 일지와 분리된다", async ({ page, browser }, info) => {
  const api = scenario();
  const t = await api.visit(page, "teacher");
  await expect(t.field("kind")).toBeDisabled();
  await expect(t.field("kind")).toHaveValue("특강");
  await t.schedule(title, "2099-01-01");
  await t.send("save");
  await expect(t.action("save_submit")).toBeDisabled();
  await expect(t.open).toContainText("예정");
  await expect(t.panel.locator(".jf-progress")).toContainText("작성 중 1건");
  await t.fits();

  await page.locator('[data-mode="mine"]').click();
  await page.locator('[data-mode="flex"]').click();
  await t.open.click();
  await expect(t.field("endTime")).toHaveValue("10:35");
  await t.field("date").fill(date);
  await t.field("topic").fill("도자기 만들기");
  await expect(t.action("save")).toHaveText("임시저장");
  await expect(t.action("save_submit")).toBeDisabled();
  await t.send("save");
  await t.panel.locator("[data-flex-new]").click();
  await t.field("title").fill("ㅅㄱㅍ");
  await t.panel.locator("[data-flex-title]").click();
  await expect(t.field("title")).toHaveValue(title);
  await t.schedule(title, date);
  await expect(t.action("save")).toBeDisabled();
  await t.field("topic").fill("같은 시간");
  await t.field("content").fill("중복 확인");
  await expect(t.action("save_submit")).toBeDisabled();
  page.once("dialog", dialog => void dialog.accept());
  await t.panel.locator("[data-flex-existing]").click();
  await expect(t.field("topic")).toHaveValue("도자기 만들기");
  await t.field("content").fill("흙의 성질을 배웠습니다.");
  await expect(t.action("save")).toBeHidden();
  await expect(t.action("save_submit")).toHaveText("저장하고 제출");
  api.fail();
  await t.action("save_submit").click();
  await expect(t.message).toContainText("다른 창");
  await expect(t.field("topic")).toHaveValue("도자기 만들기");
  await expect(t.field("content")).toHaveValue("흙의 성질을 배웠습니다.");
  const before = api.writes.length;
  await t.send("save_submit");
  expect(api.writes.slice(before)).toMatchObject([{ type: "save_submit", content: "흙의 성질을 배웠습니다." }]);
  await expect(t.open).toContainText("검토 대기");
  await expect(t.panel.locator(".jf-progress")).toContainText("제출 1건");

  const admin = await browser.newPage({ baseURL: new URL(page.url()).origin });
  try {
    const a = await api.visit(admin, "staff");
    await expect(a.panel.locator("[data-flex-title]")).toHaveCount(0);
    await expect(a.panel.locator(".jf-progress")).toHaveCount(0);
    await a.open.click();
    await expect(a.panel.locator("[data-flex-form]")).toContainText("흙의 성질");
    await a.panel.locator("[data-flex-return]").click();
    await expect(a.action("review")).toBeDisabled();
    const content = a.panel.locator('[data-correction-field="content"]');
    const time = a.panel.locator('[data-correction-field="time"]');
    await expect(a.panel.locator("[data-correction-field]")).toHaveCount(5);
    await a.field("reason").fill("마무리 내용을 더 적어 주세요.");
    await expect(a.action("return")).toBeDisabled();
    await content.press("Space");
    await time.check();
    await expect(a.panel.locator('.jc-mark[data-correct-area="content"]')).toBeVisible();
    await expect(a.panel.locator(".jc-mark[data-correct-area]")).toHaveCount(2);
    await a.field("reason").fill("가".repeat(500));
    await expect(a.action("return")).toBeDisabled();
    await a.field("reason").fill("마무리 내용을 더 적어 주세요. 종료 시각도 고쳐 주세요.");
    await a.fits();
    await admin.screenshot({path:info.outputPath("flex-review.png"), fullPage:true});
    await a.send("return");
    await t.refresh.click();
    await expect(t.open).toContainText("보완 요청");
    await expect(t.panel.locator(".jf-progress")).toContainText("보완 요청 1건");
    await t.open.click();
    await expect(t.panel).toContainText("마무리 내용을");
    await expect(t.panel.locator('.jc-mark[data-correct-area="content"]')).toBeVisible();
    await expect(t.panel.locator('.jc-mark[data-correct-area="time"]')).toBeVisible();
    await expect(t.panel.locator('[data-correct-area="topic"]')).not.toHaveClass(/jc-mark/);
    await expect(t.field("content")).toHaveAttribute("aria-describedby", "jc-memo");
    await expect(t.panel.locator('.jc-mark[data-correct-area="content"]')).toHaveCSS("outline-color", "rgb(229, 116, 24)");
    await t.fits();
    await page.screenshot({path:info.outputPath("flex-respond.png"), fullPage:true});
    await t.field("endTime").fill("10:40");
    await t.field("content").fill("");
    await t.send("save");
    await expect(t.panel.locator(".jc-mark[data-correct-area]")).toHaveCount(2);
    await t.field("content").fill("도자기 모양을 완성했습니다.");
    await expect(t.action("save_submit")).toHaveText("수정하고 다시 제출");
    await t.send("save_submit");
    await expect(t.panel.locator(".jc-mark[data-correct-area]")).toHaveCount(0);
    await expect(t.panel).not.toContainText("마무리 내용을 더 적어 주세요.");
    await a.refresh.click();
    await a.open.click();
    await expect(a.panel).toContainText("도자기 모양을 완성했습니다.");
    await a.send("review");
    await expect(a.open).toContainText("검토 완료");
    await a.open.click();
    await expect(a.panel.locator("[data-flex-form]")).toContainText("도자기 모양을 완성했습니다.");
    await expect(a.action("review")).toHaveCount(0);
    await expect(a.panel.locator("[data-flex-return]")).toHaveCount(0);
    await a.panel.locator("[data-flex-new]").click();
    await a.field("kind").selectOption("교육보조");
    await a.schedule("오후 수업 보조", date);
    await a.field("topic").fill("보조");
    await a.field("content").fill("활동 도구 준비");
    await a.send("save_submit");
    await a.open.filter({ hasText: "오후 수업 보조" }).click();
    await expect(a.action("review")).toHaveCount(0);
    await expect(a.panel.locator("[data-flex-return]")).toHaveCount(0);
    expect(api.regular).not.toContain("command");
    expect(api.writes.filter(w => w.expectedRevision === 0).map(w => w.kind)).toEqual(["특강", "교육보조"]);
  } finally { await admin.close(); }
});

test("교육일지 메뉴가 허용된 봉사자는 정규 일지와 사진을 읽지 않고 자원봉사 기록만 작성한다", async ({ page }) => {
  const api = scenario();
  const v = await api.visit(page, "volunteer");
  await expect(v.field("kind")).toHaveValue("자원봉사");
  await expect(v.field("kind")).toBeDisabled();
  await expect(page.locator("#structured-journal [data-mode]")).toHaveCount(0);
  await page.locator("[data-journal-guide]").click();
  const help=page.locator('.jg-guide[data-role="flex"]');
  await expect(help).toContainText("새 일지 작성");
  await expect(help).not.toContainText("전체 제출 현황");
  await page.keyboard.press("Escape");
  await v.schedule("교구 정리", date);
  await v.send("save");
  await v.fits();
  expect(api.writes[0]).toMatchObject({ kind: "자원봉사", expectedRevision: 0 });
  expect(api.regular).toEqual([]);

  await page.route(rpc + "portal_journal_flex", route => route.fulfill({
    status: 403, json: { code: "42501", message: "flex_scope" },
  }));
  await v.field("content").fill("작성 중인 개인 기록");
  await v.action("save").click();
  await expect(v.panel.getByRole("alert")).toContainText("접근 권한");
  await expect(v.panel.locator("[data-flex-form], [data-flex-open]")).toHaveCount(0);
  await expect(v.panel).not.toContainText("교구 정리");
});
