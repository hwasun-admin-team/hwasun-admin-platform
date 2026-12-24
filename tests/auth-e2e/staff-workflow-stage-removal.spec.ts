import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { workflowProcedures } from "../../src/staff-workflow-model";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import { setupDotPlanDatabase } from "../staff-workflow-dot-plans-db.fixture";
import { activeId, activeTitle, material, openCalendarRecord, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";
import { call, createCase, seedOriginal } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("a saved standard stage can become optional and be removed with pending DOTs after explicit confirmation", async ({page}) => {
  test.setTimeout(120_000);
  const title = "합성 지출 기준 확인";
  const day = seoulToday();
  const service = workflowSqlService();
  try {
    await setupDotPlanDatabase();
    for (const migration of [
      "20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
      "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
      "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall",
      "20261208061000_staff_duty_trash", "20261210060000_staff_duty_trash_legacy_links",
      "20261210103000_staff_duty_personal_trash",
      "20261210103100_staff_workflow_dot_progress", "20261210103300_staff_duty_band_scope",
      "20261214034413_staff_workflow_stage_references",
    ]) {
      const sql = await readFile("supabase/migrations/" + migration + ".sql", "utf8");
      await db.exec(migration.endsWith("_dot_progress") ? sql.replaceAll("\r\n", "\n") : sql);
    }
    await db.query("insert into public.portal_projects values ($1)", [ids.project]);
    await db.query("insert into auth.users values($1)", [ids.staff]);
    await db.query("insert into public.portal_access_accounts values($1,$2,'교육 담당','staff','active',false)", [ids.project,ids.staff]);
    const dots = ["견적 수합", "담당자 확인"].map((title,i) => ({key:"check-" + i,title,important:false,done:false}));
    const procedure = workflowProcedures.general;
    const {id} = await call<{id:string}>("portal_staff_workflow_command_v1", randomUUID(), {
      op:"create", category:"general", mode:"new", year:Number(day.slice(0,4)), basisVersion:procedure.version, sourceCaseId:null,
      task:{op:"create", title, assigneeId:ids.staff, dueOn:day, visibility:"private",
        calendar:{startOn:day, importance:"high", recurring:false, color:null}},
      steps:procedure.steps.map(step => step.key === "prepare" ? {...step,subtasks:dots} : step),
    });
    const sourceCaseId = await createCase("지난 회차");
    const fileId = await seedOriginal(sourceCaseId,"합성 참고 자료.txt");
    await call("portal_staff_workflow_stage_references_v1", id, randomUUID(), {op:"link",files:[{stepKey:"prepare",sourceCaseId,fileId}]});
    await page.setViewportSize({width:360,height:780});
    await scenario(page,"staff",[]);
    await service.attachRpcs(page,ids.staff,[
      "portal_staff_duty_list_v1", "portal_staff_workflow_list_v1", "portal_staff_workflow_get_v1",
      "portal_staff_workflow_command_v1", "portal_staff_workflow_file_list_v1", "portal_staff_workflow_flow_v1",
      "portal_staff_workflow_stage_references_v1", "portal_staff_duty_trash_v1", "portal_staff_duty_restore_v1",
    ]);
    await page.reload();
    const drawer = await openCalendarRecord(page,title);
    const step = (key:string) => drawer.locator('[data-workflow-step="' + key + '"]');
    const dialog = page.getByRole("dialog",{name:"단계 삭제 확인",exact:true});
    for (const [key,label] of [["prepare","준비"], ["run","진행"], ["evidence","결과"]]) {
      const row = step(key);
      const toggle = row.getByRole("switch",{name:label+" 필수 단계"});
      const more = row.getByRole("button",{name:label+" 단계 더보기",exact:true});
      const remove = row.getByRole("button",{name:label+" 단계 삭제",exact:true});
      await expect(toggle).toBeChecked();
      await more.click();
      await expect(row.getByRole("button",{name:"단계 정보 · "+label,exact:true})).toBeVisible();
      await expect(remove).toHaveCount(0);
      await row.getByRole("button",{name:label+" 단계 삭제 안내",exact:true}).click();
      const guide = page.getByRole("dialog",{name:"단계 삭제 안내"});
      await expect(guide).toContainText(key === "evidence" ? "다른 단계를 먼저 추가" : "‘필수’를 눌러 ‘선택’으로");
      await expect(guide.getByRole("button")).toHaveCount(1);
      await guide.getByRole("button",{name:"닫기"}).click();
      await expect(toggle).toBeChecked();
      await expect(more).toBeFocused();
      await toggle.press("Space");
      await expect(toggle).not.toBeChecked();
      await more.press("Enter");
      await expect(remove).toBeEnabled();
      expect(await drawer.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await remove.press("Enter");
      if (key === "evidence") {
        const notice = page.getByRole("dialog",{name:"단계 삭제 안내"});
        await expect(notice).toContainText("다른 단계를 먼저 추가하세요.");
        await expect(notice.getByRole("button",{name:"휴지통으로 이동"})).toHaveCount(0);
        await notice.getByRole("button",{name:"닫기",exact:true}).click();
        await expect(more).toBeFocused();
        await expect(row).toBeVisible();
        continue;
      }
      if (key === "prepare") {
        await expect(dialog).toContainText("함께 삭제되는 점 업무 2건");
        await expect(dialog.getByRole("listitem")).toHaveText(dots.map(dot => dot.title));
        await expect(dialog).toContainText("참고 자료 1건의 원본은 유지");
        await expect(dialog.getByRole("button",{name:"취소"})).toBeFocused();
        await dialog.getByRole("button",{name:"취소"}).click();
        await expect(more).toBeFocused();
        await expect(row.getByText(dots[0].title,{exact:true}).first()).toBeVisible();
        await more.click();
        await remove.click();
      }
      await dialog.getByRole("button",{name:"휴지통으로 이동"}).click();
      await expect(row).toHaveCount(0);
    }
    const original = await service.run<{id:string}[]>(ids.staff,"select public.portal_staff_workflow_file_list_v1($1,$2,$3) result",
      [ids.project,ids.staff,sourceCaseId]);
    expect(original).toContainEqual(expect.objectContaining({id:fileId}));
    const trash = await service.run<{items:{id:string; title:string}[]}>(ids.staff,"select public.portal_staff_duty_trash_v1($1,$2) result",
      [ids.project,ids.staff]);
    expect(trash.items.map(item => item.title).sort()).toEqual(["준비","진행"]);
    await service.run(ids.staff,"select public.portal_staff_duty_restore_v1($1,$2,$3) result",
      [ids.project,ids.staff,trash.items.find(item => item.title === "준비")!.id]);
    const restored = await service.run<{case:{steps:unknown[]}}>(ids.staff,"select public.portal_staff_workflow_get_v1($1,$2,$3) result",
      [ids.project,ids.staff,id]);
    expect(restored.case.steps).toMatchObject([{key:"prepare",requirement:"optional",subtasks:dots},{key:"evidence"}]);
  } finally { await db.close(); }
});

test("optional stages explain why evidence, past progress or completed DOTs prevent removal", async ({page}) => {
  const work = seedCase(false);
  work.dueOn = seoulToday();
  const optional = {...seedStep,requirement:"optional" as const};
  work.steps = [
    {...optional,title:"첨부 단계",key:"file"},
    {...optional,title:"완료 기록",key:"done",subtasks:[{key:"signed",title:"서명",done:true,important:false}]},
    {...optional,title:"시작 단계",key:"active",status:"active"},
  ];
  const {commands} = await scenario(page,"staff",[work],{files:[{
    id:randomUUID(), caseId:activeId, stepKey:"file", kind:"material", name:material.name, mime:material.mimeType,
    size:material.buffer.length, sha256:createHash("sha256").update(material.buffer).digest("hex"),
    uploaderName:staffName, uploadedAt:recordedAt,
  }]});
  const drawer = await openCalendarRecord(page,activeTitle);
  for (const [title,reason] of [["첨부 단계","첨부 자료가 있는"],["완료 기록","완료한 점 업무"],["시작 단계","진행 기록이 있는"]]) {
    const more = drawer.getByRole("button",{name:title+" 단계 더보기",exact:true});
    await more.click();
    await drawer.getByRole("button",{name:title+" 단계 삭제",exact:true}).click();
    const notice = page.getByRole("dialog",{name:"단계 삭제 안내"});
    await expect(notice).toContainText(reason);
    await expect(notice.getByRole("button")).toHaveCount(1);
    await notice.getByRole("button",{name:"닫기"}).click();
    await expect(more).toBeFocused();
  }
  expect(commands).toHaveLength(0);
});
