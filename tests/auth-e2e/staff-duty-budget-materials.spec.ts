import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { workflowProcedures, type WorkflowDetails } from "../../src/staff-workflow-model";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { asActor, db } from "../staff-workflow-db-fixture";
import { setupDotPlanDatabase } from "../staff-workflow-dot-plans-db.fixture";
import { call, day, seedOriginal } from "./staff-workflow-map-fixture";
import { scenario } from "./staff-workflow-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

const name = "예산 계획 및 운영 관리";
const copyTitle = name + " (1)";
const dot = {
  key: "compare",
  title: "사업별 예산 배정 확인",
  done: false,
  important: true,
  evidenceHint: "세부 예산안 대조",
};
const receipt = "합성 예산 배정 근거.txt",
  common = "합성 예산 계획 총괄표.txt";
const sourceDay = day.slice(0, 8) + "02",
  targetDay = day.slice(0, 8) + "25";

const stages = [...workflowProcedures.general.steps, { key: "review", title: "예산 정리", requirement: "optional" }];

async function resolvedStageMaterial(id: string) {
  const provider = ids.applicant;
  const request = await call<{ id: string }>("portal_staff_workflow_help_command_v1", randomUUID(), {
    op: "request",
    caseId: id,
    stepKey: "prepare",
    recipientId: provider,
    note: "항목별 계획을 확인해 주세요.",
    material: common,
  });
  const fileId = randomUUID(),
    bytes = Buffer.from("123");
  const { path } = await asActor<{ path: string }>(
    provider,
    "select public.portal_staff_workflow_help_file_prepare_v1($1,$2,$3,$4,$5,'material','prepare',$6,'text/plain',$7,$8) result",
    [
      ids.project,
      provider,
      id,
      request.id,
      fileId,
      common,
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
    id,
    fileId,
  ]);
  await asActor(provider, "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result", [
    ids.project,
    provider,
    randomUUID(),
    { op: "answer", id: request.id, note: "회신 자료입니다." },
  ]);
  await call("portal_staff_workflow_help_command_v1", randomUUID(), { op: "resolve", id: request.id });
  return fileId;
}

async function seedBudget(withDotFile: boolean) {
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
    "20261218012604_staff_workflow_dot_amount",
    "20261218012746_staff_workflow_dot_amount_check",
    "20261218030625_staff_duty_calendar_priority",
    "20261221064648_staff_calendar_copy",
    "20261228020300_staff_copy_selection",
  ])
    await db.exec(await readFile("supabase/migrations/" + migration + ".sql", "utf8"));
  await db.query("insert into public.portal_projects values ($1)", [ids.project]);
  await db.query("insert into auth.users values ($1),($2)", [ids.staff, ids.applicant]);
  await db.query(
    "insert into public.portal_access_accounts values($1,$2,'합성 담당','staff','active',false),($1,$3,'합성 협조','staff','active',false)",
    [ids.project, ids.staff, ids.applicant],
  );
  const plan = workflowProcedures.general;
  const { id } = await call<{ id: string }>("portal_staff_workflow_command_v1", randomUUID(), {
    op: "create",
    mode: "new",
    category: "general",
    basisVersion: plan.version,
    sourceCaseId: null,
    year: Number(day.slice(0, 4)),
    task: {
      op: "create",
      title: name,
      dueOn: sourceDay,
      visibility: "private",
      assigneeId: ids.staff,
      structure: { section: "예산·회계", workType: "primary", checklist: [] },
      calendar: { startOn: sourceDay, importance: "low", recurring: false, color: null },
    },
    steps: stages.map((step, index) => (index === 0 ? { ...step, subtasks: [dot] } : step)),
  });
  await call("portal_staff_workflow_command_v1", randomUUID(), {
    op: "setDotDone",
    id,
    stepKey: "prepare",
    dotKey: dot.key,
    expectedRevision: 1,
    done: true,
  });
  const originalFileId = withDotFile ? await seedOriginal(id, receipt, dot.key) : null;
  const stageFileId = await resolvedStageMaterial(id);
  for (const step of stages) {
    const { case: work } = await call<WorkflowDetails>("portal_staff_workflow_get_v1", id);
    await call("portal_staff_workflow_command_v1", randomUUID(), {
      op: "step",
      id,
      expectedRevision: work.revision,
      stepKey: step.key,
      status: "done",
      followUpOn: null,
      note: "지난 회차 메모",
    });
  }
  return { id, originalFileId, stageFileId };
}

for (const withDotFile of [false, true])
  test(
    "예산 계획 4단계를 새 날짜에 복사하고 원본과 연결 자료 확인 · " + (withDotFile ? "점 첨부 포함" : "단계 공통 자료"),
    async ({ page }, info) => {
      await page.setViewportSize({ width: 1149, height: 909 });
      try {
        const source = await seedBudget(withDotFile);
        const { attachRpcs, run } = workflowSqlService();
        await page.route("**/rpc/portal_staff_duty_defaults_get_v1", (route) =>
          route.fulfill({ json: { role: "education", boardRoleId: "educator", overrides: [] } }),
        );
        await page.route("**/rpc/portal_staff_duty_board_get_v1", (route) => route.fulfill({ json: { board: null } }));
        await scenario(page, "staff", []);
        await attachRpcs(page, ids.staff, [
          "portal_staff_duty_list_v1",
          "portal_staff_duty_command_v1",
          "portal_staff_workflow_command_v1",
          "portal_staff_workflow_list_v1",
          "portal_staff_workflow_get_v1",
          "portal_staff_workflow_flow_v1",
          "portal_staff_workflow_stage_references_v1",
          "portal_staff_workflow_file_list_v1",
          "portal_staff_calendar_copy_v1",
          "portal_staff_calendar_origin_v1",
          "portal_staff_workflow_help_v1",
        ]);
        const paths: string[] = [];
        await page.route("**/storage/v1/object/**", async (route) => {
          const path = new URL(route.request().url()).pathname.split("/hwasun-staff-workflow/")[1];
          if (!path) return route.fallback();
          expect(route.request().method()).toBe("GET");
          const allowed = await run<boolean>(
            ids.staff,
            "select exists(select from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1) result",
            [path],
          );
          expect(allowed).toBe(true);
          paths.push(path);
          await route.fulfill({ body: Buffer.from("123"), contentType: "text/plain" });
        });
        // Keep every mutation inside the disposable database. No other creation, request
        // or completion command should accompany the copy or the file previews.
        const writes: string[] = [];
        page.on("request", (req) => {
          const rpc = new URL(req.url()).pathname.split("/").pop();
          if (rpc && /^(portal_staff_calendar_copy_v1|portal_staff_.*_command_v1)$/.test(rpc)) writes.push(rpc);
        });
        await page.reload();
        const rail = page.getByRole("complementary", { name: "자주 쓰는 업무", exact: true });
        await page.locator('[data-shared-calendar-date="' + targetDay + '"]').click();
        await rail.locator(".shared-calendar-quick-item").filter({ hasText: name }).click();
        await rail.getByRole("button", { name: /에 복사$/ }).click();
        const review = page.getByRole("dialog", { name: "업무 등록 확인" });
        await expect(review.locator("time")).toHaveAttribute("datetime", targetDay);
        await expect(review.getByRole("heading", { name: copyTitle, exact: true })).toBeVisible();
        await expect(review).toContainText("점 업무 1개");
        await expect(review).toContainText("단계 4개");
        await expect(review).toContainText("단계 자료 1건");
        if (withDotFile) await expect(review).toContainText("점 업무 자료 1건");
        else await expect(review).not.toContainText("점 업무 자료 1건");
        if (withDotFile) {
          await review.getByRole("button",{name:"새 사본 구성 변경", exact:true}).press("Enter");
          await review.getByRole("button", { name: "1단계 점 업무 1 자료", exact: true }).click();
          await review.getByLabel("1단계 점 업무 1 자료 등록 필요", { exact: true }).check();
        }
        expect(writes).toEqual([]);
        await page.screenshot({ path: info.outputPath("review.png") });
        await review.getByRole("button", { name: "새 업무 바로 등록" }).click();
        await page.getByRole("button", { name: "복사한 업무 열기" }).click();
        const drawer = page.getByRole("dialog", { name: copyTitle, exact: true });
        const guide = drawer.getByRole("group", { name: "다음 할 일" });
        await expect(guide).toContainText(dot.evidenceHint);
        await expect(guide).toContainText(dot.title);
        const shortcut = guide.getByRole("button", { name: /^단계 공통 자료 열기 · / });
        await expect(shortcut).toContainText(common);
        const preview = page.getByRole("dialog", { name: "받은 자료 미리보기" });
        if (withDotFile) await page.setViewportSize({ width: 320, height: 800 });
        expect(await guide.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        await page.screenshot({ path: info.outputPath("detail.png") });
        if (withDotFile) await shortcut.press("Enter");
        else await shortcut.click();
        const readOnly = preview.getByLabel("원본 내용");
        await expect(readOnly).toHaveValue("123");
        await expect(readOnly).not.toBeEditable();
        expect(paths).toContain([ids.project, source.id, source.stageFileId].join("/"));
        await page.keyboard.press("Escape");
        await expect(shortcut).toBeFocused();
        if (source.originalFileId) {
          await page.setViewportSize({ width: 1149, height: 909 });
          const materials = guide.getByRole("button", { name: "자료 1개 보기" });
          await materials.click();
          const companion = drawer.getByRole("complementary", { name: "점 업무 정보" });
          await expect(companion).toContainText(receipt);
          await page.screenshot({ path: info.outputPath("dot.png") });
          const [download] = await Promise.all([
            page.waitForEvent("download", { timeout: 10000 }),
            companion.getByRole("button", { name: receipt + " 다운로드" }).click(),
          ]);
          expect(download.suggestedFilename()).toBe(receipt);
          expect((await readFile(await download.path())).toString()).toBe("123");
          expect(paths).toContain([ids.project, source.id, source.originalFileId].join("/"));
          await page.keyboard.press("Escape");
          await expect(materials).toBeFocused();
        }
        const archive = drawer.locator(".calendar-copy-history");
        await archive.locator(":scope > summary").click();
        await archive.getByText(/단계와 점 업무 · 4\/4단계 완료/).click();
        await expect(
          archive.locator(".copy-archive-list li p").filter({ hasText: /^완료 · 사업별 예산 배정 확인/ }),
        ).toBeVisible();
        await archive.getByText(/단계·점 업무와 결과 자료 [12]개/).click();
        if (source.originalFileId)
          await expect(archive.getByRole("button", { name: receipt + " 다운로드" })).toBeVisible();
        await expect(archive.getByRole("button", { name: common + " 다운로드" })).toBeVisible();
        await archive.locator(":scope > summary").click();
        const stage = drawer.locator('[data-workflow-step="prepare"]');
        if (withDotFile) {
          // A linked file from the previous occurrence does not fulfill this occurrence's reminder.
          await expect(stage.locator(".workflow-dot-materials[data-material-pending] > summary")).toContainText("자료 등록 필요");
        }
        await stage.getByRole("button", { name: "준비 단계 더보기", exact: true }).click();
        await stage.getByRole("button", { name: "참고 자료 1건", exact: true }).click();
        const refs = stage.getByRole("region", { name: "준비 단계 참고 자료" });
        await expect(refs).toContainText(common);
        await refs.getByRole("button", { name: /^원본 보기 ·/ }).click();
        await expect(preview.getByLabel("수정본 내용")).toHaveValue("123");
        expect(paths).toContain([ids.project, source.id, source.stageFileId].join("/"));
        await preview.getByRole("button", { name: "닫기", exact: true }).click();
        await expect(drawer).toBeVisible();
        expect(writes).toEqual(["portal_staff_calendar_copy_v1"]);
        const { tasks: rows } = await run<{ tasks: { id: string; title: string; dueOn: string }[] }>(
          ids.staff,
          "select public.portal_staff_duty_list_v1($1,$2,'mine') result",
          [ids.project, ids.staff],
        );
        rows.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
        expect(rows).toMatchObject([
          { id: source.id, title: name, dueOn: sourceDay },
          { id: expect.any(String), title: copyTitle, dueOn: targetDay },
        ]);
        for (const row of rows) {
          const {
            case: { steps },
          } = await run<WorkflowDetails>(ids.staff, "select public.portal_staff_workflow_get_v1($1,$2,$3) result", [
            ids.project,
            ids.staff,
            row.id,
          ]);
          expect(steps.map((s) => s.key)).toEqual(["prepare", "run", "evidence", "review"]);
          expect(steps.flatMap((s) => s.subtasks ?? []).map((dot) => dot.done)).toEqual([row.id === source.id]);
          expect(steps[0].subtasks?.[0].evidenceHint).toBe(
            (withDotFile && row.id !== source.id ? "[자료 등록 필요] " : "") + dot.evidenceHint,
          );
          if (row.id !== source.id) expect(steps.every((s) => s.status === "pending" && !s.note)).toBe(true);
        }
        // Re-enter the saved copy and verify the reminder against a newly committed file.
        if (withDotFile) await seedOriginal(rows[1].id, "새 예산 근거.txt", dot.key);
        await page.reload();
        await page.locator('[data-shared-calendar-date="' + targetDay + '"]').click();
        await page
          .locator(".shared-duty-calendar-agenda")
          .getByRole("button", { name: "업무 상세 보기 · " + copyTitle, exact: true })
          .click();
        await expect(shortcut).toContainText(common);
        if (withDotFile) {
          const summary = stage.locator(".workflow-dot-materials[data-material-required]:not([data-material-pending]) > summary");
          await expect(summary).toContainText("새 자료 등록 완료");
          await expect(summary).toContainText("새 예산 근거.txt");
        } else {
          // Completion stays confined to the copy in the disposable Postgres database.
          const next = guide.locator("button.duty-next-primary");
          await expect(next).toHaveText("점 업무 완료");
          await next.press("Enter");
          for (const step of workflowProcedures.general.steps) {
            await expect(next).toHaveText("이 단계 완료");
            await expect(guide.locator("strong").first()).toHaveText(step.title);
            await next.press("Enter");
          }
          await expect(next).toHaveText("완료 확인");
          await next.press("Enter");
          await drawer.getByRole("button", { name: "완료 저장", exact: true }).click();
          await expect(drawer.getByRole("button", { name: "업무 상태 · 완료", exact: true })).toBeVisible();
          const loaded = (row: (typeof rows)[number]) =>
            run<WorkflowDetails>(ids.staff, "select public.portal_staff_workflow_get_v1($1,$2,$3) result", [
              ids.project,
              ids.staff,
              row.id,
            ]);
          const finished = await loaded(rows[1]),
            original = await loaded(rows[0]);
          expect(finished.workCompletedAt).toBeTruthy();
          expect(finished.case.steps[0].subtasks?.[0].done).toBe(true);
          expect(original.workCompletedAt).toBeNull();
          expect(original.case.steps.map((s) => s.note)).toEqual(Array(4).fill("지난 회차 메모"));
        }
      } finally {
        await db.close();
      }
    },
  );
