import { expect, test } from "@playwright/test";
import { applySetting, editorSection, enterSetting } from "./staff-duty-editor-helper";
import { scenario } from "./staff-workflow-fixture";

for (const [width, shape, example, section] of [
  [1149, "띠 업무", "현장 체험학습 운영", editorSection.stages],
  [390, "점 업무", "버스 예약 확인하기", editorSection.parent],
  [320, "점 업무", "버스 예약 확인하기", editorSection.parent],
] as const) {
  test(`새 업무 사용법 · ${shape} 예시와 연결 설정이 초안을 보존한다 (${width}px)`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width === 390 ? 560 : 909 });
    if (width === 320) await page.emulateMedia({ reducedMotion: "reduce" });
    const { commands } = await scenario(page, width === 390 ? "operator" : "staff", []);
    await page.getByRole("button", { name: "이 날짜에 업무 등록", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "새 업무", exact: true });
    const title = editor.getByRole("textbox", { name: "업무 명", exact: true });
    const button = (name: string) => editor.getByRole("button", { name, exact: true });
    const toggle = button("업무 유형 사용법");
    const guide = editor.getByRole("region", { name: "업무 유형 사용법", exact: true });
    const topic = (name: string) => guide.getByRole("button", { name, exact: true });
    const checkWidth = async () => {
      for (const area of [editor, guide]) {
        expect(await area.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      }
    };

    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(guide).toBeHidden();
    await button(shape === "띠 업무" ? "점 업무" : "띠 업무").click();
    await toggle.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await topic("제목 예시").click();
    await button(shape).click();
    await expect(button(shape)).toHaveAttribute("aria-pressed", "true");
    const insert = topic(example + " 입력");
    await expect(insert).toBeVisible();
    await expect(title).toHaveValue("");
    await page.evaluate(() => document.fonts.ready);
    await checkWidth();
    await page.screenshot({ path: info.outputPath("shape-examples.png"), animations: "disabled" });
    await insert.press("Enter");
    await expect(title).toHaveValue(example);
    await expect(title).toBeFocused();

    const draft = width === 320
      ? "다음학기현장체험학습운영팀과이동경로및탑승인원최종확인과신청서제출"
      : "현장 체험학습 운영팀과 이동 경로 및 탑승 인원 최종 확인";
    await title.fill(draft);
    if (width === 320) expect(await title.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    if (await toggle.getAttribute("aria-expanded") === "false") await toggle.press("Enter");
    await topic("제목 예시").click();
    await expect(guide).toContainText(example);
    await expect(insert).toHaveCount(0);
    const compare = topic(example + " 비교");
    await compare.press("Enter");
    const choice = guide.getByRole("group", { name: "업무명 변경 확인" });
    await expect(choice).toContainText(draft);
    await expect(topic("기존 제목 유지")).toBeFocused();
    if (width === 320) expect(await choice.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
    await checkWidth();
    await page.screenshot({ path: info.outputPath("shape-choice.png"), animations: "disabled" });
    await topic("기존 제목 유지").press("Enter");
    await expect(compare).toBeFocused();
    await expect(choice).toBeHidden();
    await compare.click();
    await topic("예시로 변경").press("Escape");
    await expect(compare).toBeFocused();
    await expect(choice).toBeHidden();
    await expect(title).toHaveValue(draft);
    await topic("다음 활용").press("Enter");
    await expect(guide).toContainText(shape === "띠 업무" ? "점 업무 추가" : "체크 항목 추가");
    await expect(guide).toContainText(shape === "띠 업무" ? "완료 업무 찾기" : "기존 업무 복사");
    await checkWidth();
    await topic("다음 활용").press("Escape");
    await expect(guide).toBeHidden();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(toggle).toBeFocused();
    await expect(editor.getByRole("alertdialog")).toHaveCount(0);
    await expect(title).toHaveValue(draft);

    await toggle.press("Space");
    await topic("연결 방법").press("Enter");
    await topic("연결 전").click();
    await expect(guide).toContainText("날짜가 같아도");
    await expect(guide.getByText("준비 단계", { exact: true })).toBeHidden();
    await topic("연결 후").click();
    await expect(guide.getByText("준비 단계", { exact: true })).toBeVisible();
    await expect(title).toHaveValue(draft);
    if (width === 320) expect(await guide.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
    await checkWidth();
    await page.screenshot({ path: info.outputPath("shape-links.png"), animations: "disabled" });
    await topic("연결 설정 열기").press("Enter");
    const settings = editor.getByRole("region", { name: section + " 설정", exact: true });
    await expect(settings.getByRole("heading", { name: section, exact: true })).toBeFocused();
    if (shape === "점 업무") {
      const picker = settings.getByRole("group", { name: "상위 업무 연결" });
      await expect(picker).toContainText("연결할 수 있는 진행 중 업무가 없습니다.");
    } else await expect(settings.getByRole("heading", { name: "이 업무의 단계", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(topic("연결 설정 열기")).toBeFocused();
    await topic("연결 설정 열기").click();
    await settings.getByRole("button", { name: "초안 적용", exact: true }).click();
    await expect(topic("연결 설정 열기")).toBeFocused();
    await expect(title).toHaveValue(draft);
    await expect(button(shape)).toHaveAttribute("aria-pressed", "true");
    await topic("제목 예시").click();
    await compare.click();
    await topic("예시로 변경").press("Enter");
    await expect(title).toHaveValue(example);
    await expect(title).toBeFocused();
    await expect(title).toBeInViewport({ ratio: 1 });
    await expect(guide).toBeHidden();
    await expect(button(shape)).toHaveAttribute("aria-pressed", "true");

    if (shape === "띠 업무") {
      await enterSetting(editor, "schedule");
      await editor.getByLabel("시작일", { exact: true }).fill("2026-12-07");
      await editor.getByLabel("마감일", { exact: true }).fill("2026-12-11");
      await applySetting(editor);
      await button("점 업무").click();
      await expect(editor.getByText("시작일과 마감일에만 점이 보여요")).toBeVisible();
      await expect(editor.locator(".dsg-week .dsg-dot")).toHaveCount(2);
      await button("띠 업무").click();
      await expect(editor.locator(".dsg-week .dsg-bar")).toHaveCount(1);
      await expect(title).toHaveValue(example);
    }
    expect(commands).toEqual([]);
  });
}
