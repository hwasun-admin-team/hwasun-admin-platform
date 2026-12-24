import { goTo, openWorkspacePicker } from "../ui-navigation";
import { expect, test } from "@playwright/test";
test("fictional expense rejection/resubmission/approval is page-only and has no uploads or payment", async ({
  page,
}, info) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (["POST", "PATCH", "PUT", "DELETE"].includes(request.method()))
      writes.push(request.url());
  });
  await page.goto("/");
  const storage = await page.evaluate(() => JSON.stringify(localStorage));
  await goTo(page, "전자결재 체험");
  await expect(
    page.getByRole("heading", { name: "전자결재 흐름 체험" }),
  ).toBeVisible();
  await expect(page.locator(".approval-demo")).toContainText(
    "실제 결재가 아닙니다",
  );
  await page
    .getByLabel("가상 문서 제목", { exact: true })
    .fill("가상 예산 초안");
  await page
    .getByRole("button", { name: "저장된 초안 모의 제출", exact: true })
    .click();
  await expect(page.locator("#approval-notice")).toContainText(
    "먼저 가상 초안을 저장",
  );
  await page
    .getByRole("button", { name: "가상 초안 저장", exact: true })
    .click();
  await page
    .getByRole("button", { name: "저장된 초안 모의 제출", exact: true })
    .click();
  await expect(page.locator("[data-demo-status]")).toContainText("승인 대기");
  await expect(page.locator('[data-demo-count="승인 대기"]')).toContainText(
    "2",
  );
  await expect(page.locator("#approval-form")).toHaveCount(0);
  await page
    .getByLabel("체험 화면", { exact: true })
    .selectOption("검토자 체험");
  await page.getByRole("button", { name: "모의 반려", exact: true }).click();
  await expect(page.locator("#approval-notice")).toContainText("반려 사유");
  await page
    .getByLabel("반려 사유 / 검토 의견", { exact: true })
    .fill("가상 수량을 추가해 주세요");
  await page.getByRole("button", { name: "모의 반려", exact: true }).click();
  await expect(page.locator('[data-demo-count="반려"]')).toContainText("1");
  await page
    .getByLabel("체험 화면", { exact: true })
    .selectOption("작성자 체험");
  await page
    .getByLabel("가상 지출 목적·내역", { exact: true })
    .fill("가상 카드 10묶음입니다");
  await page
    .getByRole("button", { name: "가상 초안 저장", exact: true })
    .click();
  await page
    .getByRole("button", { name: "저장된 초안 모의 제출", exact: true })
    .click();
  await page
    .getByLabel("체험 화면", { exact: true })
    .selectOption("검토자 체험");
  await page
    .getByRole("button", { name: "모의 승인", exact: true })
    .evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
  await expect(page.locator("[data-demo-status]")).toContainText("승인");
  await expect(
    page.locator(".approval-layout li").filter({ hasText: "모의 승인" }),
  ).toHaveCount(1);
  await expect(page.locator('[data-demo-count="승인"]')).toContainText("1");
  await expect(page.locator(".approval-print")).toContainText("가상 예산 초안");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).toBe(storage);
  expect(writes).toEqual([]);
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await page.screenshot({
    path: `test-results/approval-${info.project.name}.png`,
    fullPage: true,
  });
  await page.reload();
  await goTo(page, "전자결재 체험");
  await expect(page.getByLabel("가상 문서 제목", { exact: true })).toHaveValue(
    "가상 색 카드 구입",
  );
});
test("new lesson supports keyboard, escaped text, photo placeholder and A4-only print layout", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#admin-menu-toggle")).toBeAttached();
  if (await page.locator("#admin-menu-toggle").isVisible()) {
    const picker = await openWorkspacePicker(page);
    await picker.selectOption("전자결재 체험");
    await page.locator("#workspace-go").focus();
  } else {
    const legacy = page.locator(".admin-legacy-menu");
    await legacy.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(legacy).toHaveAttribute("open", "");
    const destination = legacy.getByRole("button", { name: "전자결재 체험", exact: true });
    await destination.focus();
    await expect(destination).toBeFocused();
  }
  await page.keyboard.press("Enter");
  await page
    .getByRole("button", { name: "가상 교육일지 만들기", exact: true })
    .click();
  await page
    .getByLabel("가상 문서 제목", { exact: true })
    .fill("가상 교육일지 <img src=x>");
  await page
    .getByLabel("가상 활동 내용", { exact: true })
    .fill("가상 활동 설명");
  await page
    .getByLabel("가상 관찰 기록", { exact: true })
    .fill("가상 관찰 설명");
  await page.locator("#approval-form").evaluate((form) => {
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    form.dispatchEvent(new Event("submit", { cancelable: true }));
  });
  await expect(page.locator(".approval-item")).toHaveCount(3);
  await expect(page.locator(".approval-print")).toContainText(
    "가상 교육일지 <img src=x>",
  );
  await expect(page.locator(".approval-demo img")).toHaveCount(0);
  await expect(page.locator(".demo-photo")).toContainText("실제 사진 없음");
  let printCalls = 0;
  await page.exposeFunction("printFixture", () => printCalls++);
  await page.evaluate(() => {
    window.print = () => {
      void (
        window as unknown as { printFixture: () => Promise<void> }
      ).printFixture();
    };
  });
  await page
    .getByRole("button", { name: "가상 문서 인쇄", exact: true })
    .click();
  await expect.poll(() => printCalls).toBe(1);
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("navigation", { name: "주 메뉴" })).toBeHidden();
  await expect(page.locator(".approval-layout")).toBeHidden();
  await expect(page.locator(".demo-watermark")).toBeVisible();
  await expect(page.locator(".approval-print")).toContainText(
    "실제 업무/증빙 사용 금지",
  );
});
