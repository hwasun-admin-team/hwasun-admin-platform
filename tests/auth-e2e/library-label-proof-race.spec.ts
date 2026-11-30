import { expect, test } from "@playwright/test";
import { loginAccessActor } from "../account-access-route-fixture";
import { goTo } from "../ui-navigation";
import { bookTitle, libraryFixture } from "./library-fixture";

test("keeps a delayed QR proof scoped to the last selected physical copy", async ({ page }) => {
  const service = await libraryFixture(page);
  service.books[1].verified = true;

  let allowQrModule!: () => void;
  const qrModuleReady = new Promise<void>(resolve => { allowQrModule = resolve; });
  await page.route("**/src/library-print-qr.ts*", async route => {
    await qrModuleReady;
    await route.continue();
  });

  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: "QR 라벨", exact: true }).click();
  const first = page.getByRole("checkbox", { name: `도서 번호 1 ${bookTitle} 라벨 선택` });
  const second = page.getByRole("checkbox", { name: `도서 번호 2 ${bookTitle} 라벨 선택` });
  await first.check();
  await second.check();

  const review = page.getByRole("region", { name: "실제 도서 인쇄 대조" });
  const firstProof = review.getByRole("listitem").filter({ hasText: "도서 번호 1 ·" });
  const secondProof = review.getByRole("listitem").filter({ hasText: "도서 번호 2 ·" });
  try {
    await firstProof.getByRole("button", { name: "연결 QR 확인" }).click();
    await expect(firstProof.getByRole("status")).toHaveText("QR 준비 중…");
    await first.uncheck();
    await first.check();
    await secondProof.getByRole("button", { name: "연결 QR 확인" }).click();
    await expect(secondProof.getByRole("status")).toHaveText("QR 준비 중…");
  } finally {
    allowQrModule();
  }

  await expect(secondProof.getByRole("img", { name: "도서 번호 2에 연결된 실제 도서 QR" })).toHaveAttribute("src", /^data:image\/png/);
  await expect(firstProof.getByRole("button")).toHaveAttribute("aria-expanded", "false");
  await expect(firstProof.getByRole("img")).toHaveCount(0);
  expect(service.commands).toHaveLength(0);
});
