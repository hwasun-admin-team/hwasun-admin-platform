import { openAdditionalTools, openCalendarTools, openDotMaterials } from "./staff-workflow-fixture";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { db } from "../staff-workflow-db-fixture";
import { call, connect, createCase, day, editPanel, focusPanel, installMapRegistration, linkedTo, names, node, seedMap, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("expense, ledger and recurring DOTs stay connected when a worker opens the calendar, adds, moves and removes a recorded connection", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1109, height: 901 });
  const data = await seedMap();
  try {
    await installMapRegistration();
    const map = await connect(page, "staff", workflowSqlService());
    await map.getByRole("tab", {name:"화이트보드", exact:true}).click();
    const goal = node(map, data.expense), ledger = node(map, data.ledger), daily = node(map, data.daily);
    const visit = data.daily + "/date:" + day;
    await expect(goal).toHaveAttribute("data-node-kind", "expense");
    await expect(linkedTo(map, data.ledger, data.expense)).toHaveCount(1);
    await expect(linkedTo(map, visit, data.ledger)).toHaveCount(1);
    expect((await goal.boundingBox())!.y).toBeLessThan((await ledger.boundingBox())!.y);
    expect((await ledger.boundingBox())!.y).toBeLessThan((await node(map, visit).boundingBox())!.y);
    await goal.click();
    const selected = focusPanel(map);
    await selected.getByText("제출 자료 보기 · 1건", { exact: true }).click();
    await expect(selected).toContainText("연결 업무의 증빙");
    await expect(selected).toContainText(names.daily);
    await selected.locator("summary").filter({ hasText: "사용 위치" }).click();
    await expect(selected).toContainText(names.ledger);
    const [rolledUp] = await Promise.all([page.waitForEvent("download"),
      selected.getByRole("button", { name: names.file + " 원본 받기" }).click()]);
    expect(await readFile((await rolledUp.path())!, "utf8")).toBe("123");
    const confirmed = map.locator('button[data-node-kind="dot"][data-title="' + names.dot + '"]');
    await confirmed.click();
    await expect(selected).toContainText(names.dot);
    await selected.locator("summary").filter({ hasText: "제출 자료 보기" }).click();
    const [original] = await Promise.all([page.waitForEvent("download"),
      selected.getByRole("button", { name: names.file + " 원본 받기" }).click()]);
    expect(await readFile((await original.path())!, "utf8")).toBe("123");
    await selected.getByRole("button", { name: "캘린더에서 열기" }).click();
    const drawer = page.getByRole("dialog", { name: names.daily, exact: true });
    await expect(drawer).toBeVisible();
    await expect(drawer.locator(".workflow-stage-toggle[aria-expanded=true]")).toHaveCount(1);
    await expect(drawer.locator(`[data-workflow-step="${step}"] .workflow-stage-toggle`)).toHaveAttribute("aria-expanded", "true");
    await openDotMaterials(drawer.locator('[data-workflow-subtask="served"]'));
    await expect(drawer).toContainText(names.file);
    await openCalendarTools(drawer);
    await openAdditionalTools(drawer);
    await drawer.getByRole("button", { name: "지도에서 보기" }).click();
    await expect(daily).toHaveAttribute("aria-pressed", "true");
    const dotDialog = page.getByRole("dialog", { name: "점 업무 상세" });
    await dotDialog.getByRole("button", { name: "선택 닫기" }).click();
    await expect(daily).toBeFocused();
    await map.getByRole("tab", {name:"화이트보드", exact:true}).click();

    // Attach the unlinked work to the ledger using its real case identity.
    await ledger.click();
    await selected.getByRole("button", { name: "연결 편집" }).click();
    const editor = editPanel(map);
    await editor.getByRole("button", { name: "이 업무의 단계에 기존 업무 연결" }).click();
    const sourceSelect = editor.getByLabel("연결할 업무");
    const sourceOption = sourceSelect.locator("option").filter({ hasText: names.extra }).first();
    await sourceSelect.selectOption((await sourceOption.getAttribute("value"))!);
    await editor.getByLabel("연결할 단계").selectOption(step);
    await editor.getByRole("button", { name: "연결 저장", exact: true }).click();
    await expect(linkedTo(map, data.extra, data.ledger)).toHaveCount(1);

    // Move the SAME recorded connection, then remove that one edge.
    await node(map, data.extra).click();
    await selected.getByRole("button", { name: "연결 편집" }).click();
    await editor.getByRole("button", { name: "연결 변경" }).click();
    await editor.getByLabel("목표 업무").selectOption(data.expense);
    await editor.getByLabel("연결할 단계").selectOption("run");
    await editor.getByRole("button", { name: "변경 저장", exact: true }).click();
    await expect(linkedTo(map, data.extra, data.expense, "run")).toHaveCount(1);
    await expect(linkedTo(map, data.extra, data.ledger)).toHaveCount(0);
    await page.reload();
    await expect(linkedTo(map, data.extra, data.expense, "run")).toHaveCount(1);
    await node(map, data.extra).click();
    await selected.getByRole("button", { name: "연결 편집" }).click();
    await editor.getByRole("button", { name: "연결 해제", exact: true }).click();
    await page.getByRole("button",{name:"관계만 해제",exact:true}).click();
    await expect(linkedTo(map, data.extra, data.expense, "run")).toHaveCount(0);
    await expect(node(map, data.extra)).toBeVisible();
    await expect(linkedTo(map, visit, data.ledger)).toHaveCount(1);
    await daily.click();
    await selected.getByRole("button", { name: "연결 편집" }).click();
    await editor.getByRole("button", { name: "증빙 선택", exact: true }).click();
    const proof = editor.getByRole("checkbox", { name: names.file, exact: true });
    await expect(proof).toBeChecked();
    await proof.uncheck();
    const afterEdit = page.waitForResponse(response => response.url().endsWith("/portal_staff_workflow_map_v2"));
    await editor.getByRole("button", { name: "증빙 선택 저장", exact: true }).click();
    const refreshed = await (await afterEdit).json() as { links: { dutyId: string; materialCount: number }[] };
    expect(refreshed.links.find(link => link.dutyId === data.daily)?.materialCount).toBe(0);
    await editor.getByRole("button", { name: "증빙 선택", exact: true }).click();
    await expect(proof).not.toBeChecked();
    await editor.getByRole("button", { name: "취소", exact: true }).click();
    await editor.getByRole("button", { name: "연결 해제", exact: true }).click();
    await page.getByRole("button",{name:"관계만 해제",exact:true}).click();
    await expect(linkedTo(map, visit, data.ledger)).toHaveCount(0);
    await dotDialog.getByRole("button", { name: "선택 닫기" }).click();

    // The first dated visit and the whole recurring case can feed the same stage independently.
    for (const scope of [day, "whole"]) {
      await ledger.click();
      await selected.getByRole("button", { name: "연결 편집" }).click();
      await editor.getByRole("button", { name: "이 업무의 단계에 기존 업무 연결" }).click();
      await editor.getByLabel("연결할 업무").selectOption(data.daily + "//" + scope);
      await editor.getByLabel("연결할 단계").selectOption(step);
      const snapshot = page.waitForResponse(response => response.url().endsWith("/portal_staff_workflow_map_v2"));
      await editor.getByRole("button", { name: "연결 저장", exact: true }).click();
      const payload = await (await snapshot).json() as { cases: { id: string; rollupMaterialCount: number }[] };
      expect(payload.cases.find(row => row.id === data.expense)?.rollupMaterialCount).toBe(scope === day ? 0 : 1);
      await expect(linkedTo(map, visit, data.ledger)).toHaveCount(1);
      await expect(linkedTo(map, data.daily, data.ledger)).toHaveCount(scope === day ? 0 : 1);
    }
    await map.getByRole("button", { name: "업무 등록", exact: true }).click();
    const added = "추가 정산 문의";
    await page.getByRole("textbox", { name: "업무 명", exact: true }).fill(added);
    await page.getByRole("button", { name: "저장", exact: true }).click();
    await expect(map.locator('button[data-title="' + added + '"]')).toBeVisible();
  } finally {
    await db.close();
  }
});

test("a mobile worker classifies a completed DOT for evidence, returns through the archive and another worker sees no private map data", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const mobile = { width: 390, height: 844 };
  await page.setViewportSize(mobile);
  const other = await browser.newContext({ viewport: mobile });
  const data = await seedMap();
  try {
    const shared = await createCase("팀 공유 처리 기록", false, "team");
    await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='정리 완료' where id=$1", [shared]);
    await call("portal_staff_workflow_map_classify_v1", shared, 1, "general");
    const service = workflowSqlService();
    const map = await connect(page, "staff", service);
    await map.getByRole("tab", {name:"화이트보드", exact:true}).click();
    await map.getByLabel("업무 범위").selectOption({ label: "지출 최종업무" });
    await expect(node(map, data.expense)).toBeVisible();
    await expect(node(map, data.extra)).toHaveCount(0);
    await expect.poll(() => node(map, data.expense).evaluate(card => {
      const frame = card.closest(".work-map-scroll")!.getBoundingClientRect();
      const goal = card.getBoundingClientRect();
      return goal.left >= frame.left - 1 && goal.right <= frame.right + 1;
    })).toBe(true);
    await node(map, data.daily).click();
    await focusPanel(map).getByRole("button", { name: "보관함에서 열기" }).click();
    const archive = page.getByRole("region", { name: "공유 업무 보관함", exact: true });
    await expect(archive).toContainText(names.daily);
    await archive.getByLabel("증빙 보관 구분").selectOption({ label: "증빙으로 보관" });
    await expect(archive).toContainText("보관 구분을 저장했습니다.");
    await archive.getByRole("button", { name: "지도에서 보기" }).click();
    await expect(node(map, data.daily)).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.getByRole("dialog", { name: "점 업무 상세" }).getByRole("button", { name: "선택 닫기" }).click();
    await expect(node(map, data.daily)).toBeFocused();

    await page.getByRole("tab", { name: "공유 업무 보관함", exact: true }).click();
    await archive.getByRole("button", { name: "완료 이력", exact: true }).click();
    await archive.getByRole("button", { name: "상세 필터", exact: true }).click();
    await archive.getByRole("combobox", { name: "보관 구분", exact: true }).selectOption({ label: "일반 완료" });
    await expect(archive.locator(".workflow-case-list li").filter({ hasText: names.daily })).toHaveCount(0);
    await archive.getByRole("combobox", { name: "보관 구분", exact: true }).selectOption({ label: "증빙으로 보관" });
    await expect(archive.locator(".workflow-case-list")).toContainText(names.daily);

    const secondPage = await other.newPage();
    const secondMap = await connect(secondPage, "applicant", service);
    await secondMap.getByLabel("지도 검색").fill(names.expense);
    for (const title of Object.values(names)) await expect(secondMap).not.toContainText(title);
    await secondMap.getByLabel("지도 검색").fill("");
    await expect(node(secondMap, data.expense)).toHaveCount(0);
    await node(secondMap, shared).click();
    await focusPanel(secondMap).getByRole("button", { name: "보관함에서 열기" }).click();
    const sharedArchive = secondPage.getByRole("region", { name: "공유 업무 보관함", exact: true });
    await expect(sharedArchive).toContainText("증빙 보관 구분 · 일반 완료");
    await expect(sharedArchive.getByRole("combobox", { name: "증빙 보관 구분" })).toHaveCount(0);
  } finally {
    await other.close();
    await db.close();
  }
});
