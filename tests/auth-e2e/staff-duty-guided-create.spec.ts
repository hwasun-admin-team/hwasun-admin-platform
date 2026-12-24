import { expect, test } from "@playwright/test";
import { activeId, scenario } from "./staff-workflow-fixture";

test("단계 이동과 설정 취소, 사용법 닫기 후에도 작성한 점 업무와 일정이 유지된다", async ({ page }) => {
  const { commands } = await scenario(page, "staff", []);
  await page.getByRole("button", { name: "이 날짜에 업무 등록", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "새 업무", exact: true });
  const button = (name: string) => drawer.getByRole("button", { name, exact: true });
  await button("띠 업무").click();
  await drawer.getByLabel("업무 명", { exact: true }).fill("행사 준비");
  await button("업무 유형 사용법").click();
  await button("따라서 등록하기").click();
  await button("일정 수정").click();
  const date = drawer.getByLabel("마감일", { exact: true });
  const initial = await date.inputValue();
  await date.fill("2030-03-22");
  await page.keyboard.press("Escape");
  await expect(button("일정 수정")).toBeFocused();
  await button("진행 단계 만들기").click();
  const field = drawer.getByLabel("추가할 점 업무", { exact: true });
  await field.fill("신청 받기");
  await field.press("Enter");
  await button("진행").click();
  await field.fill("인원 확인");
  await field.press("Escape");
  await expect(button("업무 유형 사용법")).toBeFocused();
  await button("업무 유형 사용법").click();
  await button("따라서 등록하기").click();
  await button("진행 단계 확인").click();
  await button("마무리").click();
  const guide = drawer.getByRole("region", { name: "업무 유형 사용법" });
  await expect(guide).toContainText("신청 받기");
  await expect(guide).toContainText("인원 확인");
  expect(commands).toHaveLength(0);
  await button("업무 저장").click();
  await expect(drawer).toHaveCount(0);
  expect(commands).toHaveLength(1);
  expect(commands[0]).toMatchObject({
    task: { title: "행사 준비", dueOn: initial },
    steps: [{ subtasks: [{title: "신청 받기"}] }, { subtasks: [{title: "인원 확인"}] }, {title: "결과"}],
  });
});

for (const width of [1149, 320]) {
  for (const shape of ["띠 업무", "점 업무"]) {
    test(`등록 따라하기 · ${shape} 초안과 최종 제목을 한 번만 저장한다 (${width}px)`, async ({ page }, info) => {
      const bar = shape === "띠 업무";
      const narrow = width === 320;
      const example = bar ? "현장 체험학습 운영" : "버스 예약 확인하기";
      const title = narrow ? "다음학기현장체험학습운영팀과이동경로및탑승인원최종확인" : example;
      const revised = "12월 " + title;
      const item = bar ? "이동 경로 확인하기" : "탑승 인원 확인하기";
      await page.setViewportSize({ width, height: narrow ? 680 : 909 });
      if (narrow) await page.emulateMedia({ reducedMotion: "reduce" });
      const { commands } = await scenario(page, "staff", []);
      // A standalone duty uses a separate RPC with no workflow or steps.
      await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1", async route => {
        commands.push(route.request().postDataJSON().p_command);
        await route.fulfill({ json: { id: activeId, revision: 1 } });
      });
      await page.getByRole("button", { name: "이 날짜에 업무 등록", exact: true }).click();
      const editor = page.getByRole("dialog", { name: "새 업무", exact: true });
      const guide = editor.getByRole("region", { name: "업무 유형 사용법", exact: true });
      const button = (name: string) => guide.getByRole("button", { name, exact: true });
      const field = (name: string) => guide.getByRole("textbox", { name, exact: true });
      const mainTitle = editor.getByRole("textbox", { name: "업무 명", exact: true });
      const snapshot = async (step: string) => {
        for (const area of [editor, guide]) {
          expect(await area.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        }
        if (narrow) expect(await guide.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
        await page.screenshot({ path: info.outputPath("guided-" + step + ".png"), animations: "disabled" });
      };

      await editor.getByRole("button", { name: shape, exact: true }).click();
      if (narrow) await mainTitle.fill(title);
      await editor.getByRole("button", { name: "업무 유형 사용법" }).press("Enter");
      await button("따라서 등록하기").press("Enter");
      const useExample = guide.getByRole("button", { name: /예시 제목 사용/ });
      if (narrow) await expect(useExample).toBeHidden();
      else await useExample.press("Enter");
      await expect(field("따라하기 업무명")).toHaveValue(title);
      await page.evaluate(() => document.fonts.ready);
      await snapshot("title");
      await button(bar ? "진행 단계 만들기" : "체크 항목 정하기").press("Enter");
      const extra = field(bar ? "추가할 점 업무" : "추가할 체크 항목");
      await extra.fill(item);
      await snapshot("detail");
      await button("마무리").press("Enter");
      const finalTitle = field("최종 업무명");
      await expect(finalTitle).toHaveValue(title);
      await finalTitle.fill("");
      await expect(button("업무 저장")).toBeDisabled();
      await expect(editor.getByRole("button", { name: "저장", exact: true })).toBeDisabled();
      await finalTitle.fill(revised);
      await button("이전").press("Enter");
      await expect(extra).toHaveValue(item);
      await button("마무리").press("Enter");
      await expect(finalTitle).toHaveValue(revised);
      await expect(mainTitle).toHaveValue(revised);
      await snapshot("review");
      expect(commands).toEqual([]);

      await button("업무 저장").press("Enter");
      await expect(editor).toHaveCount(0);
      expect(commands).toHaveLength(1);
      if (bar) {
        expect(commands[0]).toMatchObject({
          op: "create", mode: "new", category: "general",
          task: { title: revised, calendar: { importance: "high" } },
          steps: [
            { title: "준비", subtasks: [{ title: item, done: false }] },
            { title: "진행" }, { title: "결과" },
          ],
        });
        expect(commands[0]).not.toHaveProperty("task.linkToStage");
      } else {
        expect(commands[0]).toMatchObject({
          op: "create", title: revised, calendar: { importance: "low" },
          structure: { checklist: [{ title: item, childKind: "dot" }] },
        });
        expect(commands[0]).not.toHaveProperty("linkToStage");
        expect(commands[0]).not.toHaveProperty("steps");
      }
    });
  }
}
