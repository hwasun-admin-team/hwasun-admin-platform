import { expect, test, type Page } from "@playwright/test";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { syntheticStatementPdf } from "../document-support/inventory-evidence-fixtures";
import {
  goToReceiptConfirmation, openEvidenceFileManager, openInventoryEvidence, openReceiptWarning, pasteInventoryEvidence,
} from "../document-support/open-inventory-evidence";
import { syntheticReleaseStatement } from "../document-support/receiving-release-fixtures";

const heading = "물품명\t규격\t수량\t단위\t단가\t금액";
const firstTable = [heading, "검정 볼팬\t\t1\t개\t1000\t2000", "색연필\t12색\t3\t세트\t1100\t3300"].join("\n");
const secondTable = [heading, "공책\tA5\t4\t권\t1200\t4800"].join("\n");
const rows = (page: Page) => page.locator(".si-receipt-line");
const item = (page: Page, index = 0) => rows(page).nth(index).getByLabel("물품명", { exact: true });
const quantity = (page: Page, index = 0) => rows(page).nth(index).getByLabel("수량", { exact: true });
const result = (page: Page) => page.locator("#si-gpt-result");
const apply = (page: Page) => page.locator("#si-gpt-apply");
const activeId = (page: Page) => page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.activeDocumentId);

async function activity(page: Page) {
  return page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    return { reads: h.reads, ocr: h.ocrCalls, uploads: h.uploads.length, commands: h.calls.length, purchases: h.snapshot.operations.purchases.length };
  });
}
const idle = { reads: [], ocr: [], uploads: 0, commands: 0, purchases: 0 };

async function checkDraft(page: Page, id: string | null) {
  await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "review");
  expect(await activeId(page)).toBe(id);
  expect(await activity(page)).toEqual(idle);
}

async function openResult(page: Page, filename: string) {
  if (!await result(page).isVisible()) await page.locator("#si-gpt-open").click();
  await expect(result(page)).toBeEditable();
  await expect(page.locator("#si-gpt-source")).toContainText(filename);
}

async function selectDocument(page: Page, filename: string) {
  const file = page.getByRole("button", { name: filename + " 문서 선택", exact: true });
  if (!await file.isVisible()) await openEvidenceFileManager(page);
  await file.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.file?.name)).toBe(filename);
}

test.describe("GPT review only", () => {
  const price = (page: Page, index: number) => rows(page).nth(index).getByLabel("단가(선택)", { exact: true });
  const warning = (page: Page, index: number) => rows(page).nth(index).locator('[data-field="category"]')
    .getByRole("button", { name: (index + 1) + "행 원본 확인", exact: true });

  async function prepare(page: Page) {
    await openInventoryEvidence(page);
    const file = await syntheticReleaseStatement();
    await page.locator("#si-gpt-file").setInputFiles(file);
    await openResult(page, file.name);
    const id = await activeId(page);
    expect(id).toBeTruthy();
    return id;
  }


  for (const marker of ["미확인", "확인 필요"]) test("distinguishes a held cell from an unprinted price: " + marker, async ({ page }) => {
    const id = await prepare(page);
    await result(page).fill([
      heading, "공책\tA5\t2\t개\t미기재\t6000", "연필\tHB\t2\t개\t" + marker + "\t6000",
      "#대조 원본=2 상품합계=12000 결제=12000 운임포함=아니오",
    ].join("\n"));
    await apply(page).click();
    const totals = page.locator("#si-gpt-totals");
    const check = page.locator("#si-gpt-reviewed");
    const held = async () => {
      await expect(price(page, 1)).toHaveValue("");
      await expect(quantity(page, 1)).toHaveValue("2");
      await expect(warning(page, 1)).toHaveText("!");
      await expect(rows(page).nth(1).getByText("계산 단가")).toHaveCount(0);
      await expect(price(page, 1)).toHaveAttribute("placeholder", "미확인");
      await expect(price(page, 1)).toHaveAttribute("aria-invalid", "true");
      await expect(price(page, 1)).toHaveAccessibleDescription("GPT 단가 확인 필요");
      await expect(page.locator(".si-gpt-notices")).toContainText(marker);
      await expect(check).not.toBeChecked();
      await expect(page.getByRole("button", { name: "입고 확정 단계로" })).toBeDisabled();
    };
    await expect(price(page, 0)).toHaveValue("3000");
    await expect(rows(page).first().getByText("계산 단가")).toBeVisible();
    await expect(totals).toContainText("단가 자동 계산 1행");
    await held();
    await page.locator("#si-gpt-price-undo").click();
    await expect(price(page, 0)).toHaveValue("");
    await held();
    await page.locator("#si-gpt-price-preview").click();
    await page.locator("#si-gpt-price-fill").click();
    await expect(price(page, 0)).toHaveValue("3000");
    await held();
    await check.check();
    await expect(price(page, 1)).toHaveValue("");
    await expect(warning(page, 1)).toHaveText("!");
    await checkDraft(page, id);
  });

  for (const text of ["영수증 1행의 단가 확인 필요", "거래일: 2031-01-07 / 1행 단가 불명"]) {
    test("shows a document-level caution before confirmation: " + text, async ({ page }) => {
      const id = await prepare(page);
      const ambiguous = text.startsWith("영수증");
      await result(page).fill([
        heading, "공책\tA5\t2\t개\t3000\t6000", "연필\tHB\t2\t개\t미기재\t6000",
        text, "#대조 원본=2 상품합계=12000 결제=12000 운임포함=아니오",
      ].join("\n"));
      await expect(page.locator("#si-gpt-preview")).toContainText("주의 1건");
      await apply(page).click();
      const review = page.locator(".si-gpt-notices");
      await expect(review).toContainText(text);
      await expect(review).toContainText(ambiguous ? "대상 미지정" : "1행 · 단가 비워 둠");
      await expect(price(page, 0)).toHaveValue(ambiguous ? "3000" : "");
      await expect(price(page, 1)).toHaveValue(ambiguous ? "" : "3000");
      await expect(quantity(page)).toHaveValue("2");
      await expect(review.getByRole("checkbox")).not.toBeChecked();
      await expect(page.getByRole("button", { name: "입고 확정 단계로" })).toBeDisabled();
      await checkDraft(page, id);
    });
  }

  test("excludes the disputed price from automatic calculations, undo and reapplication", async ({ page }) => {
    const id = await prepare(page);
    const text = "확인 필요 | 1행 | 단가 | 2쪽 하단이 흐립니다.";
    await result(page).fill([
      heading, "검정 볼펜\t가는촉\t2\t개\t1000\t2000", "색연필\t12색\t2\t세트\t미기재\t3000",
      "", text, "#대조 원본=2 미판독=0 상품합계=5000 배송비=500 할인=100 결제=5400 운임포함=아니오",
    ].join("\n"));
    await expect(page.locator("#si-gpt-preview")).toContainText("주의 1건");
    await apply(page).click();
    await expect(page.locator(".si-gpt-notices")).toContainText(text);
    await expect(page.locator("#si-gpt-totals")).toContainText("5,400원");
    await expect(price(page, 0)).toHaveValue("");
    await expect(price(page, 1)).toHaveValue("1500");
    await page.locator("#si-gpt-price-undo").click();
    await expect(price(page, 1)).toHaveValue("");
    await page.locator("#si-gpt-price-preview").click();
    await page.locator("#si-gpt-price-fill").click();
    await expect(price(page, 0)).toHaveValue("");
    await expect(price(page, 1)).toHaveValue("1500");
    await expect(page.locator("#si-gpt-reviewed")).not.toBeChecked();
    await checkDraft(page, id);
  });

  test("fills exact missing prices on import and preserves manual edits on undo and reapply", async ({ page }) => {
    const id = await prepare(page);
    await result(page).fill([
      heading, "검정 볼펜\t가는촉\t2\t개\t미기재\t2000", "색연필\t12색\t2\t세트\t미기재\t3000",
      "#대조 원본=2 미판독=0 상품합계=5000 배송비=500 할인=100 결제=5400 운임포함=아니오",
    ].join("\n"));
    await expect(page.locator("#si-gpt-preview")).toContainText("품목 2행");
    await expect(rows(page)).toHaveCount(0);
    await apply(page).click();
    await expect(rows(page)).toHaveCount(2);
    const totals = page.locator("#si-gpt-totals");
    await expect(totals).toContainText("5,000원");
    await expect(totals).toContainText("5,400원");
    await expect(totals).toContainText("단가 자동 계산 2행");
    await expect(price(page, 0)).toHaveValue("1000");
    await expect(price(page, 1)).toHaveValue("1500");
    await expect(totals).not.toContainText("행 제외");

    await price(page, 0).fill("1200");
    await expect(rows(page).first().locator('[data-field="amount"]')).toContainText("차이 400원");
    await expect(warning(page, 0)).toHaveText("!");
    await page.locator("#si-gpt-price-undo").click();
    await expect(price(page, 0)).toHaveValue("1200");
    await expect(price(page, 1)).toHaveValue("");
    await expect(warning(page, 1)).toHaveText("!");
    await expect(totals).toContainText("1행 제외");
    await page.locator("#si-gpt-price-preview").click();
    await expect(price(page, 1)).toHaveValue("");
    await page.locator("#si-gpt-price-fill").click();
    await expect(price(page, 0)).toHaveValue("1200");
    await expect(price(page, 1)).toHaveValue("1500");
    await expect(totals).toContainText("단가 자동 계산 1행");
    await expect(totals).not.toContainText("행 제외");
    await checkDraft(page, id);
  });

  test("withholds exact division when the line amount includes freight", async ({ page }) => {
    const id = await prepare(page);
    await result(page).fill([
      heading, "공책\tA5\t2\t권\t미기재\t2500",
      "#대조 원본=1 미판독=0 상품합계=2000 배송비=500 할인=0 결제=2500 운임포함=예",
    ].join("\n"));
    await apply(page).click();
    await expect(price(page, 0)).toHaveValue("");
    await expect(warning(page, 0)).toHaveText("!");
    await expect(page.locator("#si-gpt-totals")).toContainText("단가 계산을 보류");
    await expect(page.locator("#si-gpt-price-preview, #si-gpt-price-undo")).toHaveCount(0);
    await checkDraft(page, id);
  });

  test("skips fractional prices and flags missing quantities and units for inline correction", async ({ page }) => {
    const id = await prepare(page);
    await result(page).fill([
      heading,
      "공책\tA5\t3\t권\t미기재\t1000",
      "수첩\tA6\t미확인\t권\t500\t1000",
      "지우개\t대형\t2\t미확인\t500\t1000",
      "볼펜\t검정\t2\t개\t미기재\t2000",
      "#대조 원본=4 미판독=0 상품합계=5000 배송비=미확인 할인=미확인 결제=미확인",
    ].join("\n"));
    await apply(page).click();
    await expect(rows(page)).toHaveCount(4);
    for (const i of [0, 1, 2]) await expect(warning(page, i)).toHaveText("!");
    await expect(price(page, 0)).toHaveValue("");
    await expect(price(page, 1)).toHaveValue("500");
    await expect(price(page, 2)).toHaveValue("500");
    await expect(price(page, 3)).toHaveValue("1000");
    await expect(quantity(page, 1)).toHaveValue("");
    await quantity(page, 1).fill("2");
    const unit = rows(page).nth(2).locator('[data-field="quantity"]').getByLabel("단위", { exact: true });
    await expect(unit).toBeEditable();
    await unit.fill("갑");
    await expect(unit).toHaveValue("갑");
    await expect(quantity(page, 2)).toHaveValue("2");
    await expect(warning(page, 0)).toHaveText("!");
    await checkDraft(page, id);
  });

  test("rejects malformed rows and wraps long names and specifications without losing text", async ({ page }) => {
    const id = await prepare(page);
    const malformed = heading + "\n공책\tA5\t3";
    await result(page).fill(malformed);
    await apply(page).click();
    await expect(page.locator("#si-gpt-error")).toBeVisible();
    await expect(result(page)).toHaveValue(malformed);
    await expect(rows(page)).toHaveCount(0);
    const name = "합성 교육용 색상별 양면 종이접기 활동 교재와 작품 보관용 투명 파일 묶음";
    const spec = "대형 가로형 투명 표지와 손잡이 내부 칸막이 및 이름표 보관 주머니 포함";
    await result(page).fill([heading, [name, spec, 2, "묶음", 1000, 2000].join("\t"), "색연필\t12색\t2\t세트\t1500\t3000"].join("\n"));
    await expect(page.locator("#si-gpt-preview")).toContainText("2행");
    await expect(page.locator("#si-gpt-error")).toHaveCount(0);
    await apply(page).click();
    await expect(rows(page)).toHaveCount(2);
    await expect(item(page)).toHaveValue(name);
    await expect(rows(page).first().getByLabel("규격(선택)", { exact: true })).toHaveValue(spec);
    await price(page, 0).focus();
    for (const [field, value] of [["name", name], ["spec", spec]]) {
      const text = rows(page).first().locator('[data-field="' + field + '"] .si-sheet-wrapped > span');
      await expect(text).toBeVisible();
      await expect(text).toHaveText(value);
      const lines = await text.evaluate(element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return new Set(Array.from(range.getClientRects(), rect => Math.round(rect.top))).size;
      });
      expect(lines).toBeGreaterThan(1);
    }
    await checkDraft(page, id);
  });
});

test.describe("GPT clipboard review", () => {
  test.use({ serviceWorkers: "block" });

  type Probe = { text: string; writes: number; reads: number; queries: number; permission: PermissionState };
  type ClipboardWindow = Window & { probe: Probe };
  const clipboard = (page: Page) => page.evaluate(() => (window as unknown as ClipboardWindow).probe);
  const put = (page: Page, text: string, permission: PermissionState = "granted") =>
    page.evaluate(data => { Object.assign((window as unknown as ClipboardWindow).probe, data); }, { text, permission });
  const requestId = (text: string) => text.match(/^#대조[^\r\n]*\s요청=([a-f0-9]{8,16})(?=\s|$)/mu)?.[1];
  const reply = (id: string) => secondTable + "\n#대조 원본=1 미판독=0 상품합계=4800 배송비=0 할인=0 결제=4800 운임포함=아니오 요청=" + id;

  test.beforeEach(async ({ context, page }) => {
    // Popup navigation belongs to the browser context, not the opener's page routes.
    await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/]|localhost[:/])/i, route => route.abort());
    await context.route("https://chatgpt.com/**", route => {
      const request = route.request();
      if (!request.isNavigationRequest() || request.method() !== "GET" || request.postData()) return route.abort();
      return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Offline GPT stub</title>" });
    });
    await page.addInitScript(() => {
      const probe: Probe = { text: "", writes: 0, reads: 0, queries: 0, permission: "prompt" };
      (window as unknown as ClipboardWindow).probe = probe;
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
        async writeText(text: string) { probe.writes++; probe.text = text; },
        async readText() { probe.reads++; return probe.text; },
      } });
      Object.defineProperty(navigator, "permissions", { configurable: true, value: {
        async query({ name }: { name: string }) {
          if (name !== "clipboard-read") return { state: "prompt" };
          probe.queries++;
          return { state: probe.permission };
        },
      } });
    });
    await openInventoryEvidence(page);
  });

  async function attach(page: Page) {
    const file = await syntheticReleaseStatement();
    await page.locator("#si-gpt-file").setInputFiles(file);
    await expect.poll(() => page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.file?.name)).toBe(file.name);
    const id = await activeId(page);
    expect(id).toBeTruthy();
    return { id, name: file.name };
  }

  test("opens a generic ChatGPT request and copies the same request number without sharing evidence", async ({ page, context }) => {
    const { id, name } = await attach(page);
    await openResult(page, name);
    await result(page).fill("합성-비공개-입력");
    const opened = context.waitForEvent("page");
    await page.locator("#si-gpt-request-open").click();
    const popup = await opened;
    await expect(popup).toHaveTitle("Offline GPT stub");
    expect(await popup.evaluate(() => window.opener === null)).toBe(true);
    const url = new URL(popup.url());
    expect(url.origin + url.pathname).toBe("https://chatgpt.com/");
    expect(Array.from(url.searchParams.keys())).toEqual(["q"]);
    expect(url.hash).toBe("");
    const prompt = url.searchParams.get("q")!;
    const copied = await clipboard(page);
    expect(copied.writes).toBe(1);
    expect(requestId(copied.text)).toBeTruthy();
    expect(requestId(prompt)).toBe(requestId(copied.text));
    for (const text of [prompt, copied.text]) {
      expect(text).toContain(heading);
      expect(text).toContain("불확실한 숫자 칸은 반드시 비워");
      expect(text).toContain("확인 필요 | 1행 | 수량·단가 |");
      expect(text).toContain("단가가 원본에 없을 때만 ‘미기재’");
      for (const privateValue of [name, id!, "합성공급상점", "2031-04-09", "합성-비공개-입력", "검정 볼펜"]) {
        expect(text).not.toContain(privateValue);
      }
    }
    await popup.close();
    await expect(result(page)).toHaveValue("합성-비공개-입력");
    expect((await clipboard(page)).reads).toBe(0);
    expect(await activity(page)).toEqual(idle);
  });

  test("retains a free-text warning on clipboard import and asks for the original before acknowledgement", async ({ page }) => {
    const warning = "1행 수량과 단가가 불확실합니다.";
    await put(page, [secondTable, "#대조 상품합계=4800 운임포함=아니오", "", warning].join("\n"));
    await page.locator("#si-gpt-fetch").click();
    await expect(item(page)).toHaveValue("공책");
    await expect(quantity(page)).toHaveValue("");
    await expect(page.locator(".si-gpt-notices")).toContainText(warning);
    const ack = page.locator("#si-gpt-reviewed");
    await expect(ack).toBeDisabled();
    const { id } = await attach(page);
    await expect(ack).toBeEnabled();
    await expect(ack).not.toBeChecked();
    await expect(page.locator(".si-gpt-notices")).toContainText(warning);
    await expect(quantity(page)).toHaveValue("");
    await expect(page.getByRole("button", { name: "입고 확정 단계로" })).toBeDisabled();
    await checkDraft(page, id);
  });

  test("fetches an unnumbered reply directly into the attached PDF review", async ({ page }) => {
    const { id } = await attach(page);
    await put(page, secondTable);
    await page.locator("#si-gpt-fetch").click();
    await expect(item(page)).toHaveValue("공책");
    await expect(quantity(page)).toHaveValue("4");
    expect((await clipboard(page)).reads).toBe(1);
    await checkDraft(page, id);
  });

  test("fetches a provisional review before attachment and retains edits when the PDF arrives", async ({ page }) => {
    await put(page, secondTable);
    await page.locator("#si-gpt-fetch").click();
    await expect(item(page)).toHaveValue("공책");
    await checkDraft(page, null);
    await expect(page.getByRole("button", { name: "입고 확정 단계로" })).toBeDisabled();
    await item(page).fill("검수한 공책");
    await quantity(page).fill("7");
    const { id } = await attach(page);
    await expect(rows(page)).toHaveCount(1);
    await expect(item(page)).toHaveValue("검수한 공책");
    await expect(quantity(page)).toHaveValue("7");
    expect((await clipboard(page)).reads).toBe(1);
    await checkDraft(page, id);
  });

  test("offers manual paste into a provisional review if clipboard reading is blocked", async ({ page }) => {
    await page.evaluate(() => {
      navigator.clipboard.readText = async () => { throw new DOMException("Blocked", "NotAllowedError"); };
    });
    await page.locator("#si-gpt-fetch").click();
    await expect(page.locator("#si-gpt-error")).toContainText("클립보드");
    await expect(result(page)).toHaveValue("");
    await result(page).fill(secondTable);
    await apply(page).click();
    await expect(item(page)).toHaveValue("공책");
    await checkDraft(page, null);
  });

  for (const mode of ["prompt", "denied", "unrelated", "unnumbered", "matching"] as const) {
    test("checks clipboard permission and request number once on return: " + mode, async ({ page }) => {
      const { id } = await attach(page);
      // Control blur/focus explicitly so opening a native tab cannot race the listener.
      await page.evaluate(() => {
        Object.defineProperty(document, "hasFocus", { value: () => true });
        Object.defineProperty(window, "open", { value: () => ({ opener: window, location: { replace() {} } }) });
      });
      await page.locator("#si-gpt-request-open").click();
      const token = requestId((await clipboard(page)).text)!;
      expect(token).toBeTruthy();
      const other = (token[0] === "0" ? "1" : "0") + token.slice(1);
      const permission = mode === "prompt" || mode === "denied" ? mode : "granted";
      await put(page, mode === "unnumbered" ? secondTable : reply(mode === "unrelated" ? other : token), permission);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      expect(await clipboard(page)).toMatchObject({ queries: 0, reads: 0 });
      await page.evaluate(() => {
        window.dispatchEvent(new Event("blur"));
        window.dispatchEvent(new Event("focus"));
      });
      await expect.poll(() => clipboard(page)).toMatchObject({ queries: 1, reads: permission === "granted" ? 1 : 0 });
      if (mode === "matching") {
        await expect(page.locator("#si-gpt-return-hint")).toHaveCount(0);
        await expect(item(page)).toHaveValue("공책");
        await checkDraft(page, id);
      } else {
        await expect(page.locator("#si-gpt-return-hint")).toContainText(
          mode === "denied" ? "직접 붙여넣기" : "결과 가져오기");
        await expect(rows(page)).toHaveCount(0);
        await put(page, reply(token));
        await page.locator("#si-gpt-open").click();
        await page.locator("#si-gpt-open").click();
        await page.evaluate(() => {
          window.dispatchEvent(new Event("blur"));
          window.dispatchEvent(new Event("focus"));
        });
        expect((await clipboard(page)).queries).toBe(1);
        await expect(rows(page)).toHaveCount(0);
        expect(await activeId(page)).toBe(id);
        expect(await activity(page)).toEqual(idle);
      }
    });
  }
});

test("a pasted GPT table stays with its original PDF through review and one idempotent receipt", async ({ page }) => {
  await openInventoryEvidence(page);
  const file = await syntheticReleaseStatement();
  await page.locator("#si-gpt-file").setInputFiles(file);
  await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "upload");
  await expect(rows(page)).toHaveCount(0);
  const id = await activeId(page);
  expect(id).toBeTruthy();
  const original = await page.evaluateHandle(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.file);
  expect(await activity(page)).toEqual(idle);

  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (text: string) => { (window as Window & { copiedRequest?: string }).copiedRequest = text; },
    } });
  });
  await page.locator("#si-gpt-copy").click();
  const copied = await page.evaluate(() => (window as Window & { copiedRequest?: string }).copiedRequest);
  expect(copied).toContain(heading);
  expect(copied).toContain("https://hwasun-admin-review-20261103.parkjuha.chatgpt.site/?view=operations-inventory&inventory=receive");
  expect(copied).not.toContain(file.name);
  expect(copied).not.toContain("합성공급상점");

  await openResult(page, file.name);
  await expect(apply(page)).toBeDisabled();
  for (const invalid of ["표가 없는 답변입니다.", firstTable + "\n" + secondTable]) {
    await result(page).fill(invalid);
    await apply(page).click();
    await expect(page.locator("#si-gpt-error")).toBeVisible();
    await expect(result(page)).toHaveValue(invalid);
    await expect(rows(page)).toHaveCount(0);
    expect(await activeId(page)).toBe(id);
  }
  // Native paste into this editor must not also start the general spreadsheet import.
  await result(page).fill("");
  const acceptsPaste = await result(page).evaluate((element, text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    return element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, firstTable);
  if (acceptsPaste) await page.keyboard.insertText(firstTable);
  await expect(result(page)).toHaveValue(firstTable);
  await expect(page.locator("#si-gpt-error")).toHaveCount(0);
  await expect(rows(page)).toHaveCount(0);
  await apply(page).click();
  await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "review");
  await expect(rows(page)).toHaveCount(2);
  expect(await activeId(page)).toBe(id);
  expect(await page.evaluate(file => {
    const ui = (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui;
    return ui.documents.length === 1 && ui.file === file && ui.documents[0].file === file;
  }, original)).toBe(true);
  await original.dispose();
  await expect(item(page)).toHaveValue("검정 볼팬");
  await expect(item(page, 1)).toHaveValue("색연필");
  await expect(quantity(page)).toHaveValue("1");
  await item(page).fill("검정 볼펜");
  await quantity(page).fill("2");
  await page.locator("#oi-purchase-date").fill("2031-04-09");
  await page.locator("#oi-purchase-vendor").fill("합성공급상점");
  await expect(page.getByRole("button", { name: "입고 확정 단계로" })).toBeDisabled();
  await expect(rows(page).first().locator('[data-field="category"]').getByRole("button", { name: "1행 원본 확인" })).toHaveText("!");
  await openReceiptWarning(page, 1);
  await page.getByRole("checkbox", { name: /1행.*원본에도 규격 미기재/u }).click();
  await goToReceiptConfirmation(page);
  const post = page.getByRole("button", { name: "라벨 없이 입고 확정", exact: true });
  await expect(post).toBeDisabled();
  await page.locator("#oi-purchase-confirm").check();
  expect(await activity(page)).toEqual(idle);

  // A lost acknowledgement must not store a second file or create a second receipt.
  await page.evaluate(() => { (window as unknown as EvidenceWindow).evidenceHarness.flags.uncertain = true; });
  await post.click();
  await page.getByRole("button", { name: "같은 요청 결과 다시 확인" }).click();
  await expect(page.locator("#si-notice")).toContainText("입고를 확정했습니다");
  const saved = await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    return { calls: h.calls, upload: h.uploads[0], purchases: h.snapshot.operations.purchases, labels: h.pdfs.length };
  });
  expect(saved.calls).toHaveLength(2);
  expect(saved.calls[1]).toEqual(saved.calls[0]);
  expect(saved.calls[0].command).toMatchObject({
    type: "receive", date: "2031-04-09", vendor: "합성공급상점", evidenceId: "b3000000-0000-4000-8000-000000000001",
    lines: [
      { item: { name: "검정 볼펜", unit: "개" }, quantity: 2, unitPrice: 1000 },
      { item: { name: "색연필", unit: "세트", spec: "12색" }, quantity: 3, unitPrice: 1100 },
    ],
  });
  expect(saved.upload.name).toBe(file.name);
  expect(Buffer.from(saved.upload.bytes).equals(file.buffer)).toBe(true);
  expect(saved.purchases).toHaveLength(1);
  expect(saved.labels).toBe(0);
  await selectDocument(page, file.name);
  await expect(post).toHaveCount(0);
  await expect(page.locator("#si-gpt-apply:enabled")).toHaveCount(0);
  expect(await activity(page)).toEqual({ ...idle, uploads: 1, commands: 2, purchases: 1 });
});

test("switching PDFs isolates GPT drafts and cancelling a replacement preserves reviewed cells", async ({ page }) => {
  await openInventoryEvidence(page);
  const first = await syntheticReleaseStatement();
  const second = { name: "다른-합성-명세.pdf", mimeType: "application/pdf", buffer: Buffer.from(await syntheticStatementPdf()) };
  await page.locator("#si-gpt-file").setInputFiles(first);
  await openResult(page, first.name);
  await result(page).fill(firstTable);
  const firstId = await activeId(page);
  await page.locator("#si-gpt-file").setInputFiles(second);
  await selectDocument(page, second.name);
  await openResult(page, second.name);
  await expect(result(page)).toHaveValue("");
  const secondId = await activeId(page);
  expect(secondId).not.toBe(firstId);
  await result(page).fill(secondTable);
  await apply(page).click();
  await expect(item(page)).toHaveValue("공책");
  await item(page).fill("수정한 공책");
  await quantity(page).fill("7");
  await openResult(page, second.name);
  await result(page).fill(secondTable);
  await apply(page).click();
  await expect(page.locator("#si-notice")).toContainText("이미 적용한 GPT 표");
  await expect(item(page)).toHaveValue("수정한 공책");
  await expect(quantity(page)).toHaveValue("7");
  await openResult(page, second.name);
  await result(page).fill(firstTable);
  const cancel = page.waitForEvent("dialog").then(async dialog => {
    const type = dialog.type();
    await dialog.dismiss();
    return type;
  });
  await apply(page).click();
  expect(await cancel).toBe("confirm");
  await expect(rows(page)).toHaveCount(1);
  await expect(item(page)).toHaveValue("수정한 공책");
  await expect(quantity(page)).toHaveValue("7");
  expect(await activeId(page)).toBe(secondId);

  await selectDocument(page, first.name);
  await openResult(page, first.name);
  await expect(result(page)).toHaveValue(firstTable);
  expect(await activeId(page)).toBe(firstId);
  await apply(page).click();
  await expect(rows(page)).toHaveCount(2);
  await selectDocument(page, second.name);
  await expect(item(page)).toHaveValue("수정한 공책");
  await expect(quantity(page)).toHaveValue("7");
  expect(await activeId(page)).toBe(secondId);
  expect(await activity(page)).toEqual(idle);
});

test("the optional automatic reader and a GPT draft keep separate files, text and review rows", async ({ page }) => {
  await openInventoryEvidence(page);
  const file = await syntheticReleaseStatement();
  const automatic = { name: "자동판독-합성.pdf", mimeType: "application/pdf", buffer: Buffer.from(await syntheticStatementPdf()) };
  await page.locator("#oi-receipt-file").setInputFiles(automatic);
  await expect(item(page)).toHaveValue("SYNTHETIC_PDF_ITEM", { timeout: 15000 });
  const originalId = await activeId(page);
  await item(page).fill("자동판독 후 수정");
  await page.getByRole("button", { name: "1단계 증빙 준비", exact: true }).click();
  await page.locator("#si-gpt-file").setInputFiles(file);
  await openResult(page, file.name);
  await result(page).fill(secondTable);
  await apply(page).click();
  await expect(item(page)).toHaveValue("공책");
  await selectDocument(page, automatic.name);
  expect(await activeId(page)).toBe(originalId);
  await expect(item(page)).toHaveValue("자동판독 후 수정");
  await expect(quantity(page)).toHaveValue("3");
  await selectDocument(page, file.name);
  await expect(item(page)).toHaveValue("공책");
  expect(await activity(page)).toEqual({ ...idle, reads: [automatic.name] });
});

test("a table entered first cannot post without evidence and a page paste cannot overwrite pending input", async ({ page }) => {
  await openInventoryEvidence(page);
  await page.locator("#si-gpt-open").click();
  await result(page).fill(firstTable);
  await expect(apply(page)).toBeEnabled();
  const file = await syntheticReleaseStatement();
  await page.locator("#si-gpt-file").setInputFiles(file);
  const id = await activeId(page);
  await openResult(page, file.name);
  await expect(result(page)).toHaveValue(firstTable);
  await pasteInventoryEvidence(page, secondTable);
  await expect(result(page)).toHaveValue(firstTable);
  await expect(rows(page)).toHaveCount(0);
  await page.locator("#si-gpt-clear").click();
  await expect(apply(page)).toBeDisabled();
  await page.locator("#si-gpt-open").click();
  await pasteInventoryEvidence(page, secondTable);
  await expect(item(page)).toHaveValue("공책");
  expect(await activeId(page)).toBe(id);
  expect(await activity(page)).toEqual(idle);
});

test("explicit OCR on an attached original can be replaced and restored without changing its file or metadata", async ({ page }) => {
  await openInventoryEvidence(page);
  const file = { name: "추가-판독.pdf", mimeType: "application/pdf", buffer: Buffer.from(await syntheticStatementPdf()) };
  await page.locator("#si-gpt-file").setInputFiles(file);
  const id = await activeId(page);
  expect(await activity(page)).toEqual(idle);
  await page.locator("#si-gpt-ocr").click();
  await expect(item(page)).toHaveValue("SYNTHETIC_PDF_ITEM", { timeout: 15000 });
  await page.locator("#oi-purchase-vendor").fill("편집한 공급처");
  await page.locator("#oi-purchase-date").fill("2031-04-12");
  await quantity(page).fill("6");
  await openResult(page, file.name);
  await result(page).fill(secondTable);
  await expect(page.getByRole("button", { name: "입고 확정 단계로" })).toBeDisabled();
  page.once("dialog", dialog => dialog.accept());
  await apply(page).click();
  await expect(item(page)).toHaveValue("공책");
  await expect(quantity(page)).toHaveValue("4");
  await expect(page.locator("#oi-purchase-vendor")).toHaveValue("편집한 공급처");
  await expect(page.locator("#oi-purchase-date")).toHaveValue("2031-04-12");
  expect(await activeId(page)).toBe(id);
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#si-restore").click();
  await expect(item(page)).toHaveValue("SYNTHETIC_PDF_ITEM");
  await expect(quantity(page)).toHaveValue("6");
  expect(await activeId(page)).toBe(id);
  expect(await activity(page)).toEqual({ ...idle, reads: [file.name] });
});

test("blocked clipboard access offers a manual request and switching institutions clears the unsubmitted response", async ({ page }) => {
  await openInventoryEvidence(page);
  const file = await syntheticReleaseStatement();
  await page.locator("#si-gpt-file").setInputFiles(file);
  await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true }); });
  await page.locator("#si-gpt-copy").click();
  const template = page.locator("#si-gpt-request textarea");
  await expect(template).toHaveValue(new RegExp(heading));
  await expect(template).not.toBeEditable();
  await openResult(page, file.name);
  await result(page).fill(firstTable);
  await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    h.scope = { ...h.scope!, projectId: "b1000000-0000-4000-8000-000000000002" };
    h.workspace.refreshPermissions();
  });
  await page.locator("#si-tab-receive").click();
  await page.locator("#si-gpt-open").click();
  await expect(result(page)).toHaveValue("");
  await expect(apply(page)).toBeDisabled();
  await expect(page.locator("body")).not.toContainText(file.name);
  expect(await activeId(page)).toBeNull();
  expect(await activity(page)).toEqual(idle);
});

test("a disputed quantity and price leave the review empty even if they add up, and review never confirms receipt", async ({ page }) => {
  await openInventoryEvidence(page);
  const file = await syntheticReleaseStatement();
  const primary = await page.locator("#si-evidence-heading").boundingBox();
  const optional = await page.locator("#si-gpt-choose").boundingBox();
  expect(primary && optional && primary.y < optional.y).toBe(true);
  await page.locator("#si-gpt-file").setInputFiles(file);
  await openResult(page, file.name);
  const text = "1행 수량과 단가가 불확실합니다.";
  await result(page).fill(secondTable + "\n\n" + text);
  await apply(page).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(quantity(page)).toHaveValue("");
  await expect(rows(page).first().getByLabel("단가(선택)", { exact: true })).toHaveValue("");
  const notice = page.locator(".si-gpt-notices");
  await expect(notice).toContainText(text);
  await expect(notice).toContainText("1행 · 수량·단가 비워 둠");
  const check = notice.getByRole("checkbox");
  const advance = page.getByRole("button", { name: "입고 확정 단계로" });
  await page.locator("#oi-purchase-date").fill("2031-04-09");
  await page.locator("#oi-purchase-vendor").fill("합성공급상점");
  await quantity(page).fill("2");
  await expect(advance).toBeDisabled();
  await check.check();
  await expect(advance).toBeEnabled();
  await quantity(page).fill("3");
  await expect(check).not.toBeChecked();
  await expect(advance).toBeDisabled();
  await check.check();
  await advance.click();
  await expect(page.locator("#oi-purchase-confirm")).not.toBeChecked();
  await expect(page.getByRole("button", { name: "라벨 없이 입고 확정", exact: true })).toBeDisabled();
  expect(await activity(page)).toEqual(idle);
});

test("free notes added to the same sheet cannot be silently treated as a duplicate or follow another original", async ({ page }) => {
  await openInventoryEvidence(page);
  const file = await syntheticReleaseStatement();
  const next = { ...file, name: "두번째-증빙.pdf" };
  await page.locator("#si-gpt-file").setInputFiles([file, next]);
  await selectDocument(page, file.name);
  await openResult(page, file.name);
  await result(page).fill(secondTable);
  await apply(page).click();
  const text = "※ 일부 수량의 확인이 필요합니다. <strong>검수</strong>";
  const notice = page.locator(".si-gpt-notices");
  await openResult(page, file.name);
  await result(page).fill(secondTable + "\n\n" + text);
  page.once("dialog", dialog => dialog.accept());
  await apply(page).click();
  await expect(notice).toContainText(text);
  await expect(notice).toContainText("대상 미지정");
  await expect(quantity(page)).toHaveValue("4");
  await page.locator("#oi-purchase-date").fill("2031-04-09");
  await page.locator("#oi-purchase-vendor").fill("합성공급상점");
  await expect(page.getByRole("button", { name: "입고 확정 단계로" })).toBeDisabled();
  await selectDocument(page, next.name);
  await expect(notice).toHaveCount(0);
  await selectDocument(page, file.name);
  await expect(notice).toContainText(text);
  await expect(notice.getByRole("checkbox")).not.toBeChecked();
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#si-restore").click();
  await expect(notice).toHaveCount(0);
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#si-restore").click();
  await expect(notice).toContainText(text);
  expect(await activity(page)).toEqual(idle);
});
