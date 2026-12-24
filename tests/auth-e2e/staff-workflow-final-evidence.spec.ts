import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { seoulToday } from "../../src/directory-presentation";
import { activeId, activeTitle, recordedAt, openCalendarRecord, openCalendarTool, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

test("an existing final task gains an expense classification and opens a prefilled stage request for a missing DOT original", async ({page}) => {
  const work = seedCase(false);
  work.dueOn = seoulToday();
  const dot = {key:"proof",title:"인수증 정리",evidenceHint:"수령 서명부",important:true,done:true};
  work.steps = [{...seedStep,subtasks:[dot]}];
  const file = {id:"98000000-0000-4000-8000-000000000077",caseId:activeId,stepKey:seedStep.key,kind:"material" as const,
    name:"수령대장.txt",size:3,mime:"text/plain",sha256:createHash("sha256").update("abc").digest("hex"),
    uploaderName:staffName,uploadedAt:recordedAt};
  const {cases} = await scenario(page, "staff", [work], {files:[file]});
  const drawer = await openCalendarRecord(page, activeTitle);
  await openCalendarTool(drawer, "지출·증빙");
  const expense = drawer.getByLabel("최종업무 지출 여부");
  await expect(expense).toHaveValue("");
  await expense.selectOption("true");
  await expect.poll(()=>cases.get(activeId)?.expenditure).toBe(true);
  await page.reload();
  await openCalendarRecord(page,activeTitle);
  await openCalendarTool(drawer, "지출·증빙");
  await expect(expense).toHaveValue("true");
  const ledger = drawer.locator(".workflow-final-evidence");
  await expect(ledger).toBeVisible();
  await expect(ledger).toContainText("원본 1건 · DOT 미첨부 1건");
  await expect(ledger).toContainText(file.name);
  await expect(ledger).toContainText(file.uploaderName);
  await ledger.getByRole("button",{name:dot.title+" 자료 요청"}).click();
  const request = page.getByRole("dialog", { name: "자료·도움 요청", exact: true });
  await expect(request.getByLabel("요청 내용")).toHaveValue(dot.title + " · " + dot.evidenceHint);
});
