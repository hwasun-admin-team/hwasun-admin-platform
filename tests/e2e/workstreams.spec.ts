import { goTo, openWorkspacePicker } from "../ui-navigation";
import { test, expect } from "@playwright/test";
test("manager guides developer, versions feedback and resolves decisions without shared writes", async ({
  page,
}) => {
  const writes: string[] = [];
  page.on("request", (r) => {
    if (["POST", "PATCH", "PUT", "DELETE"].includes(r.method()))
      writes.push(r.method());
  });
  await page.goto("/");
  const storage = await page.evaluate(() => JSON.stringify(localStorage));
  await expect(page.locator("#admin-menu-toggle")).toBeAttached();
  if (await page.locator("#admin-menu-toggle").isVisible()) {
    const picker = await openWorkspacePicker(page);
    await picker.selectOption("분야별 공동개발");
    await page.locator("#workspace-go").focus();
  } else {
    const legacy = page.locator(".admin-legacy-menu");
    await legacy.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(legacy).toHaveAttribute("open", "");
    const destination = legacy.getByRole("button", { name: "분야별 공동개발", exact: true });
    await destination.focus();
    await expect(destination).toBeFocused();
  }
  await page.keyboard.press("Enter");
  await page
    .getByLabel("가상 분야 담당", { exact: true })
    .selectOption("가상 담당자 C");
  await page
    .getByLabel("개발 가이드", { exact: true })
    .fill("가상 가이드 <img src=x>");
  await page
    .getByRole("button", { name: "가상 담당·가이드 저장", exact: true })
    .click();
  await expect(page.locator(".workstreams")).toContainText(
    "가상 가이드 <img src=x>",
  );
  await expect(page.locator(".workstreams img")).toHaveCount(0);
  await page.getByLabel("협업 역할 체험").selectOption("검토 참여자 체험");
  await expect(page.locator("#ws-guide")).toHaveCount(0);
  await page
    .getByLabel("분야 의견", { exact: true })
    .fill("가상 결재 순서 재확인");
  await page.locator("#ws-feedback").evaluate((form) => {
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    form.dispatchEvent(new Event("submit", { cancelable: true }));
  });
  await expect(
    page.locator(".workstreams li").filter({ hasText: "AREA-1-F1" }),
  ).toHaveCount(1);
  await page.getByLabel("협업 역할 체험").selectOption("분야 담당자 체험");
  await page.getByLabel("검토용 모의 버전", { exact: true }).fill("모의 v2");
  await page.getByLabel("막힌 사안", { exact: true }).fill("");
  await page
    .getByRole("button", { name: "가상 진행 기록", exact: true })
    .click();
  await expect(page.locator("[data-ws-blocked]")).toHaveText("1");
  await expect(page.locator(".workstreams")).toContainText(
    "이전 모의 버전 의견 — 재확인 필요",
  );
  await page.getByLabel("협업 역할 체험").selectOption("전체 관리자 체험");
  await page
    .getByLabel("관리자 모의 결정", { exact: true })
    .fill("가상 재제출 방식으로 진행");
  await page
    .getByRole("button", { name: "가상 결정 기록", exact: true })
    .click();
  await expect(page.locator("[data-ws-pending]")).toHaveText("0");
  await page
    .getByRole("button", { name: "물품 관리 분야 열기", exact: true })
    .click();
  await expect(page.getByLabel("가상 분야 담당", { exact: true })).toHaveValue(
    "가상 담당자 B",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).toBe(storage);
  expect(writes).toEqual([]);
  await page.reload();
  await goTo(page, "분야별 공동개발");
  await expect(page.getByLabel("가상 분야 담당", { exact: true })).toHaveValue(
    "가상 담당자 A",
  );
  await expect(page.locator("[data-ws-pending]")).toHaveText("1");
  await page
    .getByRole("button", { name: "전자결재 가상 화면 열기", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "전자결재 흐름 체험" }),
  ).toBeVisible();
});

test("new area uses simple defaults and unassigned guidance", async ({
  page,
}) => {
  await page.goto("/");
  await goTo(page, "분야별 공동개발");
  await page
    .getByText("새 가상 분야 만들기 (1. 이름 → 2. 담당 → 3. 가이드)", {
      exact: true,
    })
    .click();
  await page.getByLabel("새 분야 이름", { exact: true }).fill("가상 시설 관리");
  await page
    .getByRole("button", { name: "가상 분야 만들기", exact: true })
    .click();
  await expect(page.locator("[data-ws-total]")).toHaveText("4");
  await expect(page.locator(".workstreams")).toContainText(
    "전체 관리자가 담당자를 선택해야 합니다.",
  );
  await page
    .getByLabel("가상 분야 담당", { exact: true })
    .selectOption("가상 담당자 B");
  await page
    .getByRole("button", { name: "가상 담당·가이드 저장", exact: true })
    .click();
  await page.getByLabel("협업 역할 체험").selectOption("분야 담당자 체험");
  await expect(page.getByLabel("다음 할 일", { exact: true })).toHaveValue(
    "가이드를 읽고 첫 작업을 정리하세요",
  );
  await expect(page.locator(".workstreams")).toContainText(
    "실제 담당 지정·권한 부여·공용 저장이 아닙니다.",
  );
});
