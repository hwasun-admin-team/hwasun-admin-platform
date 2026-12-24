import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test, expect } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { asActor, db } from "../staff-workflow-db-fixture";
import { setupDotPlanDatabase } from "../staff-workflow-dot-plans-db.fixture";
import { call, createCase } from "./staff-workflow-map-fixture";
import { expandCalendarStage, openCalendarRecord, scenario } from "./staff-workflow-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";
import { applySetting, enterSetting } from "./staff-duty-editor-helper";

test("a new plan links a received answer to a specific stage and preserves the original through reload and unlink", async ({
  page,
}) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(15000);
  const actor = ids.staff,
    provider = ids.applicant;
  const bytes = Buffer.from("11월 자조모임 신청 안내입니다.");
  const name = "자조모임 안내문.txt";
  const title = "12월 자조모임";
  const snap = async (label: string) => {
    if (process.env.STAFF_WORKFLOW_SCREENSHOTS)
      await page.screenshot({ path: join(process.env.STAFF_WORKFLOW_SCREENSHOTS, "received-" + label + ".png") });
  };
  try {
    await setupDotPlanDatabase();
    for (const migration of [
      "20261207111900_staff_duty_original_attachments",
      "20261207112100_staff_workflow_dot_plan_files",
      "20261207130000_staff_stage_help_targets",
      "20261207130001_staff_stage_help_original_scope",
      "20261208012029_staff_evidence_access",
      "20261208012104_staff_submission_recall",
      "20261210103300_staff_duty_band_scope",
      "20261214034413_staff_workflow_stage_references",
    ])
      await db.exec(await readFile("supabase/migrations/" + migration + ".sql", "utf8"));
    await db.query("insert into public.portal_projects values ($1)", [ids.project]);
    await db.query("insert into auth.users values($1),($2)", [actor, provider]);
    await db.query(
      "insert into public.portal_access_accounts values($1,$2,'교육 담당','staff','active',false),($1,$3,'접수 담당','staff','active',false)",
      [ids.project, actor, provider],
    );
    const source = await createCase("11월 자조모임");
    const reply = await call<{ id: string }>("portal_staff_workflow_help_command_v1", randomUUID(), {
      op: "request",
      caseId: source,
      stepKey: "prepare",
      recipientId: provider,
      note: "참여자 안내문을 부탁드립니다.",
      material: "자조모임 안내문",
    });
    const fileId = randomUUID();
    const { path } = await asActor<{ path: string }>(
      provider,
      "select public.portal_staff_workflow_help_file_prepare_v1($1,$2,$3,$4,$5,'material','prepare',$6,'text/plain',$7,$8) result",
      [
        ids.project,
        provider,
        source,
        reply.id,
        fileId,
        name,
        bytes.length,
        createHash("sha256").update(bytes).digest("hex"),
      ],
    );
    await asActor(
      provider,
      "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
      [path, provider, { size: bytes.length, mimetype: "text/plain" }],
    );
    await asActor(provider, "select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result", [
      ids.project,
      provider,
      source,
      fileId,
    ]);
    await asActor(provider, "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result", [
      ids.project,
      provider,
      randomUUID(),
      { op: "answer", id: reply.id, note: "안내문 보내드립니다." },
    ]);
    await scenario(page, "staff", []);
    const service = workflowSqlService();
    await service.attachRpcs(page, actor, [
      "portal_staff_duty_list_v1",
      "portal_staff_workflow_list_v1",
      "portal_staff_workflow_get_v1",
      "portal_staff_workflow_command_v1",
      "portal_staff_workflow_help_v1",
      "portal_staff_workflow_help_command_v1",
      "portal_staff_workflow_file_list_v1",
      "portal_staff_workflow_material_library_v1",
      "portal_staff_workflow_stage_references_v1",
    ]);
    await page.route("**/storage/v1/object/**", async (route) => {
      if (!route.request().url().endsWith(fileId)) return route.fallback();
      const canRead = await service.run<boolean>(
        actor,
        "select exists(select from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1) result",
        [path],
      );
      await route.fulfill(canRead ? { body: bytes, contentType: "text/plain" } : { status: 403, body: "" });
    });
    await page.setViewportSize({ width: 1149, height: 909 });
    await page.reload();
    await page.getByRole("button", { name: "이 날짜에 업무 등록", exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "새 업무", exact: true });
    await drawer.getByLabel("업무 명", { exact: true }).fill(title);
    await enterSetting(drawer, "stages");
    await drawer.getByRole("button", { name: "새로 설계", exact: true }).click();
    const area = drawer.getByRole("region", { name: "받은 자료 추천" });
    await area.locator(".swr-browser > summary").click();
    await expect(area.getByText(name, { exact: true })).toBeVisible();
    await expect(area).toContainText("접수 담당");
    await area.getByLabel("자료를 연결할 단계").selectOption("run");
    for (const width of [320, 360, 1149]) {
      await page.setViewportSize({ width, height: 909 });
      await area.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await snap(String(width));
      expect(await drawer.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
    await area.getByRole("button", { name: "원본 보기·수정" }).click();
    await page.getByRole("button", { name: "원본을 이 단계에 연결" }).click();
    await expect(area.getByRole("button", { name: "연결됨" })).toBeDisabled();
    await area.getByRole("button", { name: "최신본 요청", exact: true }).click();
    await area.getByRole("button", { name: "요청 담기" }).click();
    await applySetting(drawer);
    await drawer.getByRole("button", { name: "저장", exact: true }).click();
    await drawer.getByRole("button", { name: "저장하고 요청 보내기" }).click();
    await expect(drawer).toBeHidden({ timeout: 12000 });
    const next = await service.run<string>(
      actor,
      "select id result from public.portal_staff_workflow_list_v1($1,$2) root, lateral jsonb_to_recordset(root->'cases') as c(id uuid,title text) where title=$3",
      [ids.project, actor, title],
    );
    const inbox = await service.run<Array<{ recipientId: string; caseId: string; stepKey: string }>>(
      provider,
      "select public.portal_staff_workflow_help_v1($1,$2,null,null) result",
      [ids.project, provider],
    );
    expect(inbox.filter((r) => r.caseId === next)).toMatchObject([{ recipientId: provider, stepKey: "run" }]);
    await page.reload();
    const view = await openCalendarRecord(page, title);
    const step = await expandCalendarStage(view, "run");
    await expect(step.locator(".workflow-stage-notes")).toHaveCount(0);
    await step.getByRole("button", { name: "진행 단계 더보기", exact: true }).click();
    await step.getByRole("button", { name: "참고 자료 1건", exact: true }).click();
    await expect(step.getByRole("button", { name: "참고 자료 1건", exact: true })).toBeHidden();
    await expect(step.locator(".workflow-stage-notes")).toBeFocused();
    await expect(step.getByRole("region", {name:"단계 메모", exact:true})).toBeVisible();
    const saved = step.getByRole("region", { name: "진행 단계 참고 자료", exact: true });
    await expect(saved).toContainText(name);
    await saved.getByRole("button", { name: /^원본 보기 ·/ }).click();
    const preview = page.getByRole("dialog", { name: "받은 자료 미리보기" });
    await expect(preview.getByLabel("수정본 내용")).toHaveValue(bytes.toString());
    await snap("preview");
    await preview.getByRole("button", { name: "닫기", exact: true }).click();
    await saved.getByRole("button", { name: name + " 단계 연결 해제" }).click();
    await expect(saved).not.toContainText(name);
    expect(
      await service.run(actor, "select public.portal_staff_workflow_stage_references_v1($1,$2,$3,null,$4) result", [
        ids.project,
        actor,
        next,
        { op: "list" },
      ]),
    ).toMatchObject({ items: [] });
    expect(
      await service.run(
        actor,
        "select exists(select from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1) result",
        [path],
      ),
    ).toBe(true);
    await saved.getByRole("button", { name: "받은 자료 찾기" }).click();
    await saved.getByRole("button", { name: "이 단계에 연결", exact: true }).click();
    await saved.getByRole("button", { name: "단계에 적용" }).click();
    await expect(saved.getByRole("button", { name: name + " 단계 연결 해제" })).toBeVisible();
    const notes = step.getByRole("button", { name: "단계 메모·참고 자료" });
    await notes.click();
    await expect(saved).toBeHidden();
    await notes.click();
    await expect(saved.getByRole("button", { name: name + " 단계 연결 해제" })).toBeVisible();
    expect(
      await service.run(actor, "select public.portal_staff_workflow_stage_references_v1($1,$2,$3,null,$4) result", [
        ids.project,
        actor,
        next,
        { op: "list" },
      ]),
    ).toMatchObject({ items: [{ stepKey: "run", file: { id: fileId } }] });
  } finally {
    await db.close();
  }
});
