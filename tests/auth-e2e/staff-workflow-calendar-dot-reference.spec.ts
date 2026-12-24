import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { expandCalendarStage } from "./staff-workflow-fixture";
import type { WorkflowDetails } from "../../src/staff-workflow-model";
import { db } from "../staff-workflow-db-fixture";
import { call, connect, focusPanel, names, seedMap } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("calendar timeline follows a referenced DOT to its exact moved card and returns to the recipient stage", async ({ page }) => {
  test.setTimeout(90_000);
  const data = await seedMap();
  const source = data.extra, recipient = data.ledger;
  const title = "실제 지급자 확인";
  const other = "같은 키를 쓰던 별도 점검";
  const details = (id: string) => call<WorkflowDetails>("portal_staff_workflow_get_v1",id);
  const edit = (command: object) => call<{revision:number}>("portal_staff_workflow_command_v1",randomUUID(),command);
  const sourceStage = "prepare", movedStage = "run", recipientStage = "evidence";
  try {
    const initial = (await details(source)).case;
    const target = (await details(recipient)).case;
    const withDot = await edit({op:"editTimeline",action:"update",id:source,expectedRevision:initial.revision,stepKey:sourceStage,
      title:"명단 대조",estimatedMinutes:null,subtasks:[{key:"check",title,important:false,done:true}]});
    const withCollision = await edit({op:"editTimeline",action:"update",id:source,expectedRevision:withDot.revision,stepKey:movedStage,
      title:"검수 정리",estimatedMinutes:null,subtasks:[{key:"check",title:other,important:false,done:false}]});
    await call("portal_staff_workflow_dot_reference_save_v1",randomUUID(),source,sourceStage,"check",withCollision.revision,
      recipient,recipientStage,target.revision,false,null);
    await edit({op:"editTimeline",action:"moveDot",id:source,expectedRevision:withCollision.revision,
      stepKey:sourceStage,dotKey:"check",toStepKey:movedStage,position:1});
    const moved = (await details(source)).case.steps.find(s=>s.key === movedStage)?.subtasks?.find(d=>d.title === title);
    expect(moved?.key).toBeTruthy();
    expect(moved?.key).not.toBe("check");

    const map = await connect(page,"staff",workflowSqlService());
    await page.goto("/?view=common-staff-duties");
    const band = page.getByRole("button",{name:"업무 상세 보기 · " + names.ledger,exact:true});
    await band.first().click();
    const incoming = page.getByRole("dialog",{name:names.ledger,exact:true});
    await expandCalendarStage(incoming, recipientStage);
    const attached = incoming.getByRole("region",{name:"연결된 다른 업무"});
    await expect(attached).toHaveCount(1);
    await expect(attached).toContainText(title);
    await expect(attached).toContainText("원본 완료");
    await expect(attached).toContainText("이 단계에서 참고");
    await expect(attached).toContainText(names.extra + " › 검수 정리");
    await page.setViewportSize({width: 320, height: 800});
    await attached.getByRole("button", {name: "연결 관리"}).click();
    const dialog = page.getByRole("dialog", { name: "단계 연결", exact: true });
    const sources = dialog.getByRole("region", { name: "점 업무 원본 연결" });
    const option = sources.getByRole("button", { name: new RegExp(title) });
    await expect(option).toContainText("연결됨");
    await expect(sources.getByRole("button", { name: new RegExp(other) })).not.toContainText("연결됨");
    await expect.poll(() => dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    if (process.env.STAFF_WORKFLOW_SCREENSHOTS) await page.screenshot({path: join(process.env.STAFF_WORKFLOW_SCREENSHOTS, "relations-320.png")});
    await option.click();
    await expect(sources.getByRole("button", { name: "원본 연결 해제" })).toBeEnabled();
    await expect.poll(() => dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    if (process.env.STAFF_WORKFLOW_SCREENSHOTS) await page.screenshot({path: join(process.env.STAFF_WORKFLOW_SCREENSHOTS, "relations-confirm.png")});
    await sources.getByRole("button", { name: "다른 원본 선택" }).click();
    const otherOption = sources.getByRole("button", {name: new RegExp(other)});
    await otherOption.click();
    await sources.getByRole("button", {name: "이 단계에 원본 연결"}).click();
    await expect(otherOption).toContainText("연결됨");
    await expect(option).toContainText("연결됨");
    expect((await details(recipient)).case.steps).toEqual(target.steps);
    await otherOption.click();
    await sources.getByRole("button", {name: "원본 연결 해제"}).click();
    await expect(otherOption).toContainText("선택");
    await expect(option).toContainText("연결됨");
    expect((await details(source)).case.steps.find(s => s.key === movedStage)?.subtasks?.find(d => d.title === other)?.done).toBe(false);
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    await page.setViewportSize({width: 1149, height: 909});
    if (process.env.STAFF_WORKFLOW_SCREENSHOTS) {
      await attached.scrollIntoViewIfNeeded();
      await page.screenshot({path: join(process.env.STAFF_WORKFLOW_SCREENSHOTS, "relations-timeline.png")});
    }
    await attached.getByRole("button",{name:"원본 점 업무 열기",exact:true}).click();

    const movedNode = "duty:" + source + "/stage:" + movedStage + "/dot:" + moved!.key;
    await expect(incoming).toBeHidden();
    await expect(map.locator('button[data-node-id="' + movedNode + '"]')).toHaveAttribute("aria-pressed","true");
    await expect.poll(() => new URL(page.url()).searchParams.get("dutyMapNode")).toBe(movedNode);
    await focusPanel(map).getByRole("button",{name:"캘린더에서 열기",exact:true}).click();
    const outgoing = page.getByRole("dialog",{name:names.extra,exact:true}).getByRole("region",{name:"연결된 다른 업무"});
    await expect(outgoing).toHaveCount(1);
    await expect(outgoing).toContainText(title);
    await expect(outgoing).toContainText("다른 단계에서 참고");
    await expect(outgoing.getByRole("button", {name: "연결 관리"})).toHaveCount(0);
    await expect(outgoing).toContainText(names.ledger + " › " + target.steps.find(s=>s.key === recipientStage)!.title);
    await outgoing.getByRole("button",{name:"연결된 단계 열기",exact:true}).click();
    const targetNode = "duty:" + recipient + "/stage:" + recipientStage;
    await expect(map.locator('button[data-node-id="' + targetNode + '"]')).toHaveAttribute("aria-pressed","true");
    await expect.poll(() => new URL(page.url()).searchParams.get("dutyMapNode")).toBe(targetNode);
  } finally { await db.close(); }
});
