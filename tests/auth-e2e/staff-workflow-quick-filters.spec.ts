import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { db } from "../staff-workflow-db-fixture";
import { scenario, seedCase } from "./staff-workflow-fixture";
import { connect, node, seedMap } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("resetting a zero-result map keeps the month, board selection and unsaved name", async ({ page }) => {
  test.setTimeout(90_000);
  const data = await seedMap();
  try {
    const map = await connect(page, "staff", workflowSqlService());
    const board = map.getByRole("tab", { name: "화이트보드", exact: true });
    await board.click();
    const search = map.getByRole("searchbox", { name: "지도 검색" });
    const month = map.getByLabel("예정 회차 월");
    const section = map.getByRole("combobox", { name: "대분류", exact: true });
    const group = map.getByRole("combobox", { name: "업무 묶음", exact: true });
    const kind = map.getByLabel("업무 범위");
    const name = map.getByLabel("업무 묶음 이름", { exact: true });
    const summary = map.locator(".work-map-filter-summary").getByRole("status");
    await expect(summary).toHaveText(/전체 \d+묶음 · 펼친 \d+묶음/);
    const original = await summary.innerText();
    await month.fill("2030-04");
    await section.selectOption({ label: "예산·회계" });
    await group.selectOption(data.extra);
    await name.fill("아직 저장하지 않은 묶음 이름");
    await kind.selectOption("expense");
    await search.fill("결과가 없는 업무 이름");
    await expect(summary).toContainText("검색 결과 0묶음");
    await map.getByRole("button", { name: "지도 조건 초기화" }).press("Enter");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await expect(kind).toHaveValue("all");
    await expect(section).toHaveValue("");
    await expect(group).toHaveValue("");
    await expect(month).toHaveValue("2030-04");
    await expect(board).toHaveAttribute("aria-selected", "true");
    await expect(summary).toHaveText(original);
    await expect(node(map, data.extra)).toBeVisible();
    await expect(name).toHaveValue("아직 저장하지 않은 묶음 이름");
  } finally {
    await db.close();
  }
});

test("archive dates, sorting and review filters preserve totals and the selected case", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 840 });
  const today = seoulToday();
  const open = { ...seedCase(false), title: "오늘 점검", dueOn: today };
  const undatedId = "98000000-0000-4000-8000-000000000083";
  const lateId = "98000000-0000-4000-8000-000000000084";
  const doneId = "98000000-0000-4000-8000-000000000085";
  const closed = seedCase(true);
  await scenario(page, "operator", [
    { ...open, id: undatedId, dutyId: undatedId, title: "미정 점검", dueOn: null },
    open, { ...open, id: lateId, dutyId: lateId, title: "지난 점검", dueOn: "2020-01-01" },
    closed, { ...closed, id: doneId, dutyId: doneId, title: "분류 완료", archiveClass: "general" },
  ]);
  await page.goto("/?view=common-staff-duties&dutyPanel=archive");
  const archive = page.getByRole("region", { name: "공유 업무 보관함", exact: true });
  const list = archive.getByRole("region", { name: "보관함 업무 목록" });
  const quick = archive.getByRole("group", { name: "진행 중 전체 기준 빠른 필터" });
  const sort = quick.getByRole("button", { name: "마감 빠른순" });
  const due = quick.getByRole("button", { name: "오늘 마감 1건" });
  const search = archive.getByRole("searchbox", { name: "업무 찾기" });
  await sort.click();
  await expect(list.getByRole("listitem")).toHaveText([/지난 점검/, /오늘 점검/, /미정 점검/]);
  await quick.getByRole("button", { name: "기한 지남 1건" }).click();
  await expect(list.getByRole("listitem")).toHaveText([/지난 점검/]);
  await quick.getByRole("button", { name: "마감 미정 1건" }).click();
  await expect(list.getByRole("listitem")).toHaveText([/미정 점검/]);
  await due.click();
  const opener = list.getByRole("button", { name: /오늘 점검/ });
  await opener.press("Enter");
  await archive.getByRole("button", { name: "보관함으로", exact: true }).click();
  await expect(opener).toBeFocused();
  await expect(due).toHaveAttribute("aria-pressed", "true");
  await search.fill("지난");
  await expect(list.getByRole("status")).toHaveText("업무 0건");
  await expect(quick).toContainText("진행 중 전체 3건");
  await archive.getByRole("button", { name: "초기화", exact: true }).click();
  await expect(search).toBeFocused();
  await expect(sort).toHaveAttribute("aria-pressed", "false");
  await expect(list.getByRole("status")).toHaveText("업무 3건");
  await archive.getByRole("button", { name: "완료 이력", exact: true }).click();
  const pending = archive.getByRole("button", { name: "검토 전 1건" });
  await pending.click();
  await expect(list.getByRole("listitem")).toHaveText([new RegExp(closed.title)]);
  await archive.getByRole("button", { name: /^상세 필터/ }).click();
  const classification = archive.getByRole("combobox", { name: "보관 구분", exact: true });
  await expect(classification).toHaveValue("pending");
  await classification.selectOption("general");
  await expect(pending).toHaveAttribute("aria-pressed", "false");
  await expect(list.getByRole("listitem")).toHaveText([/분류 완료/]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});
