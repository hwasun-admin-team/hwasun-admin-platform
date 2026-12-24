import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, scenario, seedStep } from "./staff-workflow-fixture";

const alarmsRpc = "portal_staff_workflow_help_alerts_v1";
const occurredAt = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

function freshRequest(position: number, title: string) {
  return {
    id: "501e1260-093a-4978-b97a-" + String(position).padStart(12, "0"), caseId: activeId, caseTitle: title,
    stepKey: seedStep.key, stepTitle: "진행", senderId: ids.staff, senderName: "합성 교육담당",
    recipientId: ids.operator, recipientName: "합성 운영담당", state: "requested" as "requested" | "answered", note: "서류의 파란색 칸을 확인해 주세요.",
    requestedAt: occurredAt(30 - position), response: "", answeredAt: null as string | null, resolvedAt: null, resolverName: null,
    files: [], canAnswer: true, canResolve: false, canOpenCase: false, replyRevision: 0,
  };
}

for (const width of [598, 360]) {
  test(`new stage notices appear at ${width}px once, can be dismissed or muted, and link to the authorized request`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 681 });
    const old = freshRequest(1, "이미 확인한 교구 점검");
    const request = freshRequest(2, "새 요청 · 견적서 확인");
    const mute = freshRequest(3, "교육실 배치 자료");
    const quiet = freshRequest(4, "음소거 중 도착한 요청");
    const afterEnable = { ...freshRequest(5, "회계 자료 마무리"), state: "answered",
      senderId: ids.operator, senderName: "합성 운영담당", recipientId: ids.staff, recipientName: "합성 교육담당",
      canAnswer: false, canResolve: true, answeredAt: occurredAt(1), response: "파란색 칸을 확인했습니다." } satisfies ReturnType<typeof freshRequest>;
    let rows = [old];
    let reads = 0;
    await scenario(page, "operator", [], {
      browserContext: context,
      helpAlertsRpc: route => {
        reads++;
        const alerts = rows.map(row => ({
          id: row.id, kind: row.state === "answered" ? "answer" : "request", title: row.caseTitle,
          stepTitle: row.stepTitle, occurredAt: row.answeredAt ?? row.requestedAt,
        }));
        return route.fulfill({ json: { count: rows.length, alerts } });
      },
      helpRpc: async (route, rpc) => {
        if (rpc.endsWith("_count_v1")) return route.fulfill({ json: rows.length });
        if (rpc === "portal_staff_workflow_help_v1") {
          const body = route.request().postDataJSON();
          return route.fulfill({ json: body.p_help_id ? rows.filter(row => row.id === body.p_help_id) : rows });
        }
        return route.fulfill({ json: [] });
      },
    });
    const bell = () => page.getByRole("button", { name: "내 알림 · 단계 요청 1건", exact: true });
    const toasts = page.getByRole("region", { name: "새 업무 알림", exact: true });
    async function refresh() {
      const read = page.waitForResponse(response => response.url().endsWith("/" + alarmsRpc));
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await read;
    }

    await expect.poll(() => reads).toBeGreaterThan(0);
    await expect(bell()).toBeVisible();
    await expect(toasts.getByText(old.caseTitle, { exact: true })).toHaveCount(0);
    rows = [request];
    await refresh();
    await expect(bell()).toBeVisible();
    await expect(toasts).toContainText(request.caseTitle);
    await expect(toasts).not.toContainText(request.note);
    const toast = (await toasts.boundingBox())!;
    const nav = (await page.getByRole("navigation", { name: "빠른 업무 메뉴" }).boundingBox())!;
    expect(toast.x).toBeGreaterThanOrEqual(0);
    expect(toast.x + toast.width).toBeLessThanOrEqual(width);
    expect(toast.y + toast.height).toBeLessThanOrEqual(nav.y + 1);
    const output = process.env.STAFF_WORKFLOW_SCREENSHOTS;
    if (output && width === 598) await page.screenshot({ path: join(output, "새-업무-알림.png") });

    await toasts.getByRole("button", { name: "이 알림 닫기", exact: true }).click();
    await expect(toasts.getByText(request.caseTitle, { exact: true })).toHaveCount(0);
    await refresh();
    await expect(toasts.getByText(request.caseTitle, { exact: true })).toHaveCount(0);
    await expect(bell()).toBeVisible();

    rows = [mute];
    await refresh();
    await expect(toasts).toContainText(mute.caseTitle);
    await toasts.getByRole("button", { name: "팝업 끄기", exact: true }).click();
    await expect(toasts.getByText(mute.caseTitle, { exact: true })).toHaveCount(0);
    rows = [quiet];
    await refresh();
    await expect(toasts.getByText(quiet.caseTitle, { exact: true })).toHaveCount(0);
    await bell().click();
    const preference = page.getByRole("switch", { name: "팝업 알림", exact: true });
    await expect(preference).toBeVisible();
    await expect(preference).not.toBeChecked();
    await expect(page.locator("[data-stage-notification-list]")).toContainText(quiet.caseTitle);
    await page.reload();
    await expect(page.locator("[data-stage-notification-list]")).toContainText(quiet.caseTitle);
    await expect(preference).toBeVisible();
    await expect(preference).not.toBeChecked();
    await preference.focus();
    await page.keyboard.down("Space");
    try {
      await refresh();
      await expect(preference).toBeFocused();
    } finally {
      await page.keyboard.up("Space");
    }
    await expect(preference).toBeChecked();
    await expect(toasts.getByText(quiet.caseTitle, { exact: true })).toHaveCount(0);

    await page.locator("[data-stage-notification-list]").getByRole("link", { name: new RegExp(quiet.caseTitle) }).click();
    const originalRequest = page.getByRole("dialog", { name: "단계 자료 요청" });
    const draft = originalRequest.getByRole("textbox", { name: "메시지 내용", exact: true });
    await draft.fill("확인 중인 답변 초안");
    rows = [quiet, afterEnable];
    await refresh();
    await expect(originalRequest.getByRole("region", { name: "새 업무 알림", exact: true })).toContainText(afterEnable.caseTitle);
    const originalUrl = page.url();
    const popup = context.waitForEvent("page");
    await toasts.getByRole("link", { name: "답변 열기", exact: true }).click();
    const requestPage = await popup;
    await expect(requestPage).toHaveURL(new RegExp("stageHelp=" + afterEnable.id));
    await expect(requestPage.getByRole("dialog", { name: "단계 자료 요청" })).toContainText(afterEnable.response);
    await expect(page).toHaveURL(originalUrl);
    await expect(draft).toHaveValue("확인 중인 답변 초안");
    expect(await requestPage.evaluate(() => window.opener === null)).toBe(true);
  });
}

test("an employee without the general notification page controls popups from sidebar settings", async ({ page }) => {
  const projectPrefix = "hwasun.stage-help.popups:";
  await page.addInitScript(({ otherActor, otherProject }) => {
    localStorage.setItem(otherActor, "off");
    localStorage.setItem(otherProject, "off");
  }, {
    otherActor: projectPrefix + ids.project + ":" + ids.operator,
    otherProject: projectPrefix + ids.otherProject + ":" + ids.staff,
  });
  const request = {
    ...freshRequest(1, "합성 확인 요청"), recipientId: ids.staff, recipientName: "합성 교육담당",
    senderId: ids.operator, senderName: "합성 운영담당",
  };
  await scenario(page, "staff", [], {
    helpAlertsRpc: route => route.fulfill({ json: { count: 1, alerts: [] } }),
    helpRpc: (route, rpc) => route.fulfill({ json: rpc.endsWith("_count_v1") ? 1 : [request] }),
  });
  const badge = page.getByRole("link", { name: "단계 자료 요청 알림 1건" });
  await badge.click();
  const mailbox = page.getByRole("group", { name: "협조함", exact: true });
  await expect(mailbox.getByRole("button", { name: /팝업 알림/ })).toHaveCount(0);
  const settings = page.locator(".shared-calendar-sidebar-settings");
  await settings.locator("summary").click();
  const popups = settings.getByRole("switch", { name: "팝업 알림", exact: true });
  await expect(popups).toBeChecked();
  await expect(mailbox).toContainText(request.caseTitle);
  await popups.press("Space");
  await expect(popups).not.toBeChecked();
  await expect(mailbox).toContainText(request.caseTitle);
  await popups.click();
  await expect(popups).toBeChecked();
});
