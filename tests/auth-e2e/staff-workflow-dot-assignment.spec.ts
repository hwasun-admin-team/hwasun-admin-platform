import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { dotAssignmentChanged } from "../../src/workflow-dot-assignment-events";
import { seoulToday } from "../../src/directory-presentation";
import { workflowProcedures } from "../../src/staff-workflow-model";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import { setupCooperationDatabase } from "../staff-cooperation-db.fixture";
import { expandCalendarStage, openCalendarRecord, scenario } from "./staff-workflow-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";
import { applySetting, enterSetting } from "./staff-duty-editor-helper";

const pageUrl = "/?view=common-staff-duties";
const workTitle = "합성 체험학습 준비", dotTitle = "차량 계약 확인";
const note = "차량 계약 조건을 확인하고 확인서를 제출해 주세요.";
const submitted = { name: "합성-차량확인서.txt", mimeType: "text/plain", buffer: Buffer.from("Synthetic vehicle arrangement") };
const plansRpc = "portal_staff_workflow_dot_plans_v1";
type Service = ReturnType<typeof workflowSqlService>;

async function connectAccount(page: Page, role: "operator" | "staff" | "applicant", service: Service, bytes: Map<string, Buffer>) {
  const actor = ids[role];
  page.setDefaultTimeout(15_000);
  await scenario(page, role, []);
  await service.attachRpcs(page, actor, ["portal_staff_duty_list_v1", "portal_staff_workflow_list_v1", "portal_staff_workflow_get_v1",
    "portal_staff_workflow_command_v1", "portal_staff_workflow_flow_v1", plansRpc, "portal_staff_workflow_dot_plan_command_v1", "portal_staff_workflow_file_list_v1",
    "portal_staff_request_reminders_v1", "portal_staff_request_remind_v1", "portal_staff_results_v1", "portal_staff_dot_adjustments_v1",
    "portal_staff_recall_submission_v1", "portal_staff_evidence_access_v1", "portal_staff_workflow_dot_plan_file_prepare_v1", "portal_staff_workflow_file_commit_v1"]);
  await page.route("**/storage/v1/object/**", async route => {
    const req = route.request(), path = new URL(req.url()).pathname.split("/hwasun-staff-workflow/")[1];
    if (!path) return route.fallback();
    const jwt = req.headers().authorization.split(" ")[1];
    expect(JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString()).sub).toBe(actor);
    if (req.method() === "GET") {
      const allowed = await storageAccess(service, actor, path);
      return route.fulfill(allowed && bytes.has(path) ? { body: bytes.get(path)!, contentType: submitted.mimeType }
        : { status: 403, json: { message: "파일 열람 권한 없음" } });
    }
    expect(req.method()).toBe("POST");
    const body = req.postDataBuffer()!, type = req.headers()["content-type"];
    const form = type.includes("multipart") ? await new Response(new Uint8Array(body), { headers: { "content-type": type } }).formData() : null;
    const uploaded = form?.get("");
    const payload = uploaded && typeof uploaded !== "string" ? Buffer.from(await uploaded.arrayBuffer()) : body;
    expect(payload).toEqual(submitted.buffer);
    await service.run(actor, "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
      [path,actor,{ size: payload.length, mimetype: submitted.mimeType }]);
    bytes.set(path, payload);
    await route.fulfill({ json: { Id: path.split("/").pop(), Key: path } });
  });
  await page.goto(pageUrl);
}

function storageAccess(service: Service, actor: string, path: string) {
  return service.run<boolean>(actor, "select exists(select from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1) result", [path]);
}

async function inbox(page: Page, sent = false) {
  const box = page.getByRole("group", { name: "협조함", exact: true });
  const summary = box.locator(":scope > summary");
  await expect(summary).toBeVisible();
  if (await box.getAttribute("open") === null) await summary.click();
  await expect(box).toHaveAttribute("open", "");
  if (sent) await box.getByRole("button", { name: "보낸 요청", exact: true }).click();
  return box;
}

test("a private stage DOT requires the proposed colleague’s consent before reassignment across three staff sessions", async ({ page: sender, browser }) => {
  test.setTimeout(180000);
  const workContext = await browser.newContext(), otherContext = await browser.newContext();
  const worker = await workContext.newPage(), other = await otherContext.newPage();
  const service = workflowSqlService(), bytes = new Map<string, Buffer>();
  const day = seoulToday(), due = dutyDateAdd(day, 2);
  const baseline = workflowProcedures.general, firstStep = baseline.steps[0];
  try {
    await setupCooperationDatabase();
    for (const name of [
      "20261222030139_staff_calendar_read_efficiency", "20261222064108_staff_dot_requester_detail",
      "20261223004448_staff_duty_occurrence", "20261223010815_staff_cooperation_guards",
      "20261223010830_staff_check_days", "20261223010843_staff_stage_daily",
      "20261223011613_staff_cooperation_own_completion", "20261223034121_staff_today_personal_history",
      "20261223041736_staff_dot_adjustments", "20261223045555_staff_dot_handoff_consent",
    ]) await db.exec(await readFile("supabase/migrations/" + name + ".sql","utf8"));
    // This external-account fixture supplies the project role lookup used by the real duty SQL.
    await db.exec(`create or replace function portal_private.role_page_role(uuid,uuid) returns text language sql stable as
      $$ select case $2 when '${ids.staff}'::uuid then 'admin' when '${ids.operator}'::uuid then 'education-lead' else 'education' end $$`);
    await db.query("insert into public.portal_projects values ($1)", [ids.project]);
    await db.query("insert into auth.users values($1),($2),($3)", [ids.operator, ids.staff, ids.applicant]);
    await db.query("insert into public.portal_memberships values($1,$2,'coordinator')", [ids.project, ids.operator]);
    await db.query("insert into public.portal_foundation_operators values($1,$2,true)", [ids.project, ids.operator]);
    await db.query("insert into public.portal_operator_records values($1,$2,'교육 담당 A','active')", [ids.project, ids.operator]);
    await db.query("insert into public.portal_access_accounts values($1,$2,'행정 담당 B','staff','active',false),($1,$3,'동료 C','staff','active',false)", [ids.project, ids.staff, ids.applicant]);
    await connectAccount(sender, "operator", service, bytes);
    await sender.getByRole("button", { name: "이 날짜에 업무 등록", exact: true }).click();
    const form = sender.getByRole("dialog", { name: "새 업무", exact: true });
    await form.getByRole("textbox", { name: "업무 명", exact: true }).fill(workTitle);
    await form.getByRole("button", { name: "띠 업무", exact: true }).click();
    await enterSetting(form, "budget");
    await form.getByRole("radio", { name: "지출 있음", exact: true }).check();
    await applySetting(form);
    await enterSetting(form, "classification");
    await form.getByRole("group", { name: "주관", exact: true }).getByRole("radio", { name: "팀 업무", exact: true }).check();
    await form.getByRole("group", { name: "주관 팀", exact: true }).getByRole("radio", { name: "교육팀", exact: true }).check();
    await applySetting(form);
    await enterSetting(form, "stages");
    await form.getByRole("button", { name: "새로 설계", exact: true }).click();
    await form.getByRole("button", { name: /^1단계 펼치기/ }).click();
    const plan = form.locator("[data-workflow-stage-plan]").first();
    await plan.locator(":scope > summary").click();
    await plan.getByRole("button", { name: /1단계 .* 추가/ }).click();
    await plan.getByRole("textbox", { name: /1단계 1번 .*명/ }).fill(dotTitle);
    await plan.getByRole("checkbox", { name: "1단계 1번 중요" }).check();
    await plan.getByRole("combobox", { name: /1단계 1번 .* 구분/ }).selectOption("repeat");
    await applySetting(form);
    const created = sender.waitForResponse(res => res.url().endsWith("/portal_staff_workflow_command_v1"));
    await form.getByRole("button", { name: "저장", exact: true }).click();
    const creation = await created;
    expect(creation.ok()).toBe(true);
    const initial = await creation.json() as { id: string };
    await expect(form).toBeHidden();
    const parent = await openCalendarRecord(sender, workTitle);
    const progress = parent.getByRole("progressbar", {name:"업무 진행률"});
    await expect(progress).toHaveAttribute("aria-valuenow","0");
    let stage = await expandCalendarStage(parent, firstStep.key);
    await expect(stage.getByRole("button",{name:firstStep.title + " 자료·도움 요청"})).toBeVisible();
    await expect(stage.getByRole("img", { name: "중요 점 업무" })).toBeVisible();
    const more = stage.getByRole("button",{name:"점 업무 더보기 · " + dotTitle});
    await more.click();
    await sender.getByRole("menuitem",{name:"협조 · " + dotTitle, exact:true}).click();
    await sender.getByRole("group",{name:"협조 방식",exact:true}).getByRole("button",{name:"일정·협조 배정"}).click();
    const editor = sender.getByRole("dialog",{name:"점 업무 일정·협조",exact:true});
    await editor.getByLabel("일정 구분").selectOption("period");
    await editor.getByLabel("시작일").fill(day);
    await editor.getByLabel("마감일").fill(due);
    await expect(editor.getByLabel("협조 담당자").getByRole("option",{name:"행정 담당 B · 행정팀"})).toBeAttached();
    await editor.getByLabel("협조 담당자").selectOption(ids.staff);
    await editor.getByLabel("협조 요청 내용").fill(note);
    await editor.getByRole("button",{name:"자료·도움 요청",exact:true}).click();
    await editor.getByRole("alertdialog").getByRole("button",{name:"계속 작성"}).click();
    await expect(editor.getByLabel("협조 요청 내용")).toHaveValue(note);
    await editor.screenshot({path:test.info().outputPath("점업무-일정과-협조.png")});
    await editor.getByRole("button",{name:"일정·협조 저장"}).click();
    await expect(editor).toBeHidden();
    await parent.getByRole("button",{name:"닫기",exact:true}).click();

    const planRead = "select public.portal_staff_workflow_dot_plans_v1($1,$2,$3,$4,$5,$6) result";
    const {rows} = await service.run<{rows:{id:string;dotKey:string}[]}>(ids.operator,planRead,[ids.project,ids.operator,"case",initial.id,null,null]);
    expect(rows).toHaveLength(1);
    await expect(service.run(ids.applicant,planRead,[ids.project,ids.applicant,"one",null,rows[0].id,null])).rejects.toThrow();
    await connectAccount(other,"applicant",service,bytes);
    const noRequests = await inbox(other);
    await expect(noRequests.getByText("받은 요청 중 처리할 항목이 없습니다.")).toBeVisible();
    await connectAccount(worker,"staff",service,bytes);
    const agenda = worker.locator(".shared-duty-calendar-agenda");
    await expect(agenda.getByRole("button",{name:"업무 상세 보기 · " + workTitle,exact:true})).toHaveCount(0);
    const calendarDot = worker.locator('[data-calendar-cell="' + day + '"] .shared-duty-calendar-swatch[data-inbox-identity="dot:' + rows[0].id + '"]');
    await expect(calendarDot.locator(".shared-calendar-dot-bulb").first()).toBeVisible();
    await expect(calendarDot.locator('[data-deadline-state="soon"]')).toBeVisible();
    await expect(agenda).toContainText("협조 마감");
    await expect(agenda).toContainText("D-2");
    const personalDay = dutyDateAdd(due, 7);
    const workerBox = await inbox(worker);
    await worker.emulateMedia({ reducedMotion: "reduce" });
    await workerBox.getByRole("button", { name: dotTitle, exact: true }).click();
    const locatedDot = worker.locator('[data-inbox-highlight]');
    await expect(locatedDot).toBeFocused();
    await expect(locatedDot).toHaveCSS("animation-name", "none");
    const workerSelection = worker.getByRole("region", { name: "협조 요청 상세", exact: true });
    await expect(workerSelection).toContainText(note);
    await workerSelection.getByRole("button", { name: "내 후속일 지정" }).click();
    await workerSelection.getByLabel("내 후속일", { exact: true }).fill(personalDay);
    await workerSelection.getByRole("button", { name: "후속일 저장" }).click();
    await workerSelection.getByRole("button", { name: "내 후속일 " + personalDay }).click();
    const reminder = agenda.getByRole("region", { name: "내 협조 후속 일정" });
    await expect(reminder.getByRole("button", { name: dotTitle })).toBeFocused();
    await worker.reload();
    await reminder.getByRole("button", { name: dotTitle }).click();

    const detail = worker.getByRole("dialog",{name:"점 업무 상세",exact:true});
    await expect(detail.getByText(note,{exact:true})).toBeVisible();
    const deadline = detail.getByText("협조 마감", { exact: true }).locator("+ dd");
    await expect(deadline).toContainText(due);
    await expect(deadline.locator(".duty-due-badge")).toHaveText("D-2");
    await expect(detail.getByText("협조 시작", { exact: true }).locator("+ dd")).toHaveText(day);
    await expect(detail.getByText("교육팀",{exact:true})).toBeVisible();
    await expect(detail.getByText("지출 있음",{exact:true})).toBeVisible();
    for (const width of [360,390,768,1109]) {
      await worker.setViewportSize({width,height:901});
      expect(await detail.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      if (width === 390 || width === 1109) await detail.screenshot({ path:test.info().outputPath("받은-협조-" + width + ".png") });
    }
    await detail.getByLabel("수행 내용").fill("합성 차량 예약을 확인했습니다.");
    await detail.getByRole("button",{name:"내용 제출"}).click();
    await expect(detail.getByText("수행 내용을 제출했습니다.")).toBeVisible();
    await detail.getByLabel("제출할 파일", {exact:true}).setInputFiles(submitted);
    await detail.getByRole("button",{name:"파일 제출"}).click();
    await expect(detail.getByRole("button",{name:submitted.name + " 다운로드"})).toBeVisible();
    await detail.getByRole("button",{name:"해당 업무 완료",exact:true}).click();
    await expect(detail.getByRole("button",{name:"완료 취소",exact:true})).toBeVisible();

    const stored = await service.run<{case:{ steps: {key:string; subtasks?:{key:string; done:boolean}[]}[] }}>(
      ids.operator, "select public.portal_staff_workflow_get_v1($1,$2,$3) result",[ids.project,ids.operator,initial.id]);
    expect(stored.case.steps.find(step => step.key === firstStep.key)?.subtasks).toContainEqual(expect.objectContaining({key:rows[0].dotKey,done:true,important:true}));
    await sender.reload();
    await openCalendarRecord(sender, workTitle);
    await expect(progress).toHaveAttribute("aria-valuenow","33");
    const factsPanel = parent.locator(".duty-detail-overview-body");
    await expect(progress).toBeVisible();
    await expect(factsPanel).toBeVisible();
    const ring = (await progress.boundingBox())!;
    const facts = (await factsPanel.boundingBox())!;
    expect(ring.x + ring.width).toBeLessThan(facts.x);
    expect(Math.min(ring.y + ring.height, facts.y + facts.height) - Math.max(ring.y, facts.y)).toBeGreaterThan(0);
    stage = await expandCalendarStage(parent, firstStep.key);
    await expect(stage.getByRole("button",{name:"점 업무 완료 취소 · " + dotTitle})).toBeVisible();
    const stageMore = stage.getByRole("button", {name: firstStep.title + " 단계 더보기", exact: true});
    await stageMore.press("Enter");
    const clip = stage.getByRole("button", {name: firstStep.title + " 첨부파일 1개", exact: true});
    await expect(clip).toBeVisible();
    await clip.focus();
    await clip.press("Enter");
    const shelf = stage.getByRole("region", {name: firstStep.title + " 단계 자료함", exact: true});
    await expect(shelf.getByRole("region", {name: "점 업무 · " + dotTitle, exact: true})
      .getByRole("button", {name: submitted.name + " 다운로드", exact: true})).toBeVisible();
    await shelf.getByRole("button", {name: firstStep.title + " 자료함 닫기", exact: true}).click();
    await expect(stageMore).toBeFocused();
    await parent.getByRole("button",{name:"닫기",exact:true}).click();
    const sent = await inbox(sender,true);
    await sent.getByRole("button", {name:"보낸 요청 필터"}).click();
    await sent.getByRole("button", {name:"완료 1건", exact:true}).click();
    const senderCalendar = sender.getByRole("region", { name: "업무 캘린더", exact: true });
    const senderScope = senderCalendar.getByRole("group", { name: "업무 범위", exact: true });
    await expect(senderScope.getByRole("button", { name: "내 업무", exact: true })).toHaveAttribute("aria-pressed", "true");
    const sentItem = sent.getByRole("button", { name: dotTitle, exact: true });
    await expect(sentItem).toHaveAccessibleDescription(/캘린더에서 이 점 업무 표시$/);
    await sentItem.click();
    await expect(senderScope.getByRole("button", { name: "공유 업무", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(senderCalendar.locator('[data-inbox-highlight][data-inbox-identity="dot:' + rows[0].id +
      '"][data-inbox-day="' + due + '"]')).toBeFocused();
    await expect(sender.locator('[data-shared-calendar-date="' + due + '"]')).toHaveAttribute("aria-pressed", "true");
    const senderSelection = sender.getByRole("region", { name: "협조 요청 상세", exact: true });
    const senderHeading = senderSelection.getByRole("heading", { name: dotTitle, exact: true });
    await expect(senderHeading).toBeVisible();
    await expect(senderSelection).toContainText(note);
    await senderSelection.getByRole("button", { name: "상세 닫기", exact: true }).click();
    await expect(senderSelection).toHaveCount(0);
    await expect(sentItem).toBeVisible();
    await expect(sentItem).toHaveAttribute("aria-pressed", "false");
    await sentItem.click();
    await senderSelection.getByRole("button", { name: "요청 열기", exact: true }).click();
    const owner = sender.getByRole("dialog",{name:"점 업무 상세",exact:true});
    await expect(owner.getByText("합성 차량 예약을 확인했습니다.",{exact:true})).toBeVisible();
    const downloadEvent = sender.waitForEvent("download");
    await owner.getByRole("button",{name:submitted.name + " 다운로드"}).click();
    const download = await downloadEvent;
    expect(await readFile((await download.path())!)).toEqual(submitted.buffer);

    const path = [...bytes.keys()][0];
    expect(await storageAccess(service,ids.applicant,path)).toBe(false);
    await worker.reload();
    const received = await inbox(worker);
    const sidebarSettings = worker.locator(".shared-calendar-sidebar-settings");
    await sidebarSettings.locator("summary").click();
    await sidebarSettings.getByLabel("완료 상태").selectOption("done");
    await sidebarSettings.getByRole("button", { name: "설정 닫기" }).click();
    await received.getByRole("button", { name: dotTitle, exact: true }).click();
    await workerSelection.getByRole("button", { name: "요청 열기", exact: true }).click();
    await detail.getByRole("button",{name:"완료 취소",exact:true}).click();
    await expect(detail.getByRole("button",{name:"해당 업무 완료",exact:true})).toBeVisible();
    await expect(owner.getByRole("button",{name:submitted.name + " 회수"})).toHaveCount(0);
    await detail.getByRole("button",{name:submitted.name + " 회수"}).click();
    await detail.getByRole("button",{name:"회수 확인",exact:true}).click();
    await expect(detail.getByRole("button",{name:submitted.name + " 다운로드"})).toHaveCount(0);
    expect(await storageAccess(service,ids.operator,path)).toBe(false);
    await detail.getByLabel("제출할 파일", {exact:true}).setInputFiles(submitted);
    await detail.getByRole("button",{name:"파일 제출"}).click();
    await expect(detail.getByRole("button",{name:submitted.name + " 다운로드"})).toBeVisible();
    const replacementPath=[...bytes.keys()].find(value => value !== path)!;
    expect(await storageAccess(service,ids.operator,replacementPath)).toBe(true);
    // Reassigning must not carry the old helper's reply or evidence.
    await expect(detail.getByRole("button", {name:"협조 배정 취소"})).toHaveCount(0);
    await detail.getByRole("button", {name:"제출 전체 회수"}).click();
    await detail.getByRole("button", {name:"회수 확인", exact:true}).click();
    await expect(detail.getByRole("button", {name:submitted.name + " 다운로드"})).toHaveCount(0);
    const refreshOwner = () => sender.evaluate(event => window.dispatchEvent(new Event(event)), dotAssignmentChanged);
    const refreshWorker = () => worker.evaluate(event => window.dispatchEvent(new Event(event)), dotAssignmentChanged);
    const offerDialog = other.getByRole("dialog",{name:"인계 요청 확인",exact:true});
    const reason = "해당일 외근으로 처리가 어렵습니다.";
    async function reviewOffer() {
      await other.reload();
      await (await inbox(other)).getByRole("button",{name:/인계 응답/}).click();
      await expect(offerDialog).toContainText(dotTitle);
      await expect(offerDialog).toContainText("행정 담당 B");
      await expect(offerDialog).not.toContainText(note);
      await expect(offerDialog).not.toContainText("담당 분야가 다릅니다.");
      await expect(service.run(ids.applicant,planRead,[ids.project,ids.applicant,"one",null,rows[0].id,null])).rejects.toThrow();
    }

    // An approval alone leaves the original assignee responsible. The colleague may refuse.
    await detail.getByText("일정·담당 조정",{exact:true}).click();
    await detail.getByRole("button",{name:"담당자 변경",exact:true}).click();
    const handoff = worker.getByRole("dialog", {name:"인계 요청",exact:true});
    await handoff.getByLabel("새 담당자 제안").selectOption(ids.applicant);
    await handoff.getByRole("button",{name:"담당 분야가 다릅니다."}).click();
    await handoff.getByRole("button",{name:"담당자 변경 요청 보내기"}).click();
    await expect(detail.getByRole("button",{name:"요청 철회"})).toBeVisible();
    await refreshOwner();
    await owner.getByRole("button",{name:"승인 후 수락 요청"}).click();
    await expect(owner.getByRole("button",{name:"인계 요청 철회"})).toBeVisible();
    await expect(owner.locator('.dot-person[data-role="assignee"]')).toContainText("행정 담당 B");
    await reviewOffer();
    await offerDialog.getByRole("button",{name:"거절",exact:true}).click();
    await expect(offerDialog.getByRole("button",{name:"거절 사유 보내기"})).toBeDisabled();
    await offerDialog.getByRole("textbox",{name:/거절 사유/}).fill(reason);
    await offerDialog.getByRole("button",{name:"거절 사유 보내기"}).click();
    await expect(offerDialog).toContainText("거절 사유를 전달했습니다.");
    await offerDialog.getByRole("button",{name:"닫기",exact:true}).click();
    await refreshWorker();
    await expect(detail).toContainText(reason);
    await expect(detail.getByRole("button",{name:"해당 업무 완료",exact:true})).toBeEnabled();
    await refreshOwner();
    await expect(owner).toContainText(reason);
    await expect(owner.getByRole("button",{name:"협조 배정 취소"})).toBeEnabled();
    // Even if the requester initiates the next change, assent must come from the colleague.
    await owner.getByRole("button",{name:"협조 배정 변경"}).click();
    await editor.getByLabel("협조 담당자").selectOption(ids.applicant);
    await editor.getByRole("button",{name:"인계 제안 보내기"}).click();
    await expect(editor).toBeHidden();
    await expect(owner.getByRole("button",{name:"인계 요청 철회"})).toBeVisible();
    await reviewOffer();
    await expect(offerDialog).not.toContainText(reason);
    await offerDialog.getByRole("button",{name:"인계 수락"}).click();
    await expect(offerDialog).toContainText("인계를 수락했습니다.");
    await offerDialog.getByRole("button",{name:"닫기",exact:true}).click();
    await worker.reload();
    await expect((await inbox(worker)).getByText("해당하는 협조 요청이 없습니다.")).toBeVisible();
    await expect(worker.locator("[data-inbox-reminder]")).toHaveCount(0);
    await expect(reminder).toHaveCount(0);
    expect(await storageAccess(service,ids.staff,replacementPath)).toBe(false);
    await other.reload();
    const reassigned = await inbox(other);
    await reassigned.getByRole("button", { name: dotTitle, exact: true }).click();
    await other.getByRole("region", { name: "협조 요청 상세", exact: true })
      .getByRole("button", { name: "요청 열기", exact: true }).click();
    const replacement = other.getByRole("dialog",{name:"점 업무 상세",exact:true});
    await expect(replacement.getByText(note,{exact:true})).toBeVisible();
    await expect(replacement).toContainText("행정 담당 B님에게서 이 점 업무를 이어받았습니다.");
    await expect(replacement).not.toContainText("담당 분야가 다릅니다.");
    await expect(replacement.getByRole("button",{name:submitted.name + " 다운로드"})).toHaveCount(0);
    await expect(replacement.getByRole("button",{name:"협조 배정 취소",exact:true})).toHaveCount(0);
    await expect(replacement.getByText("일정·담당 조정",{exact:true})).toBeVisible();
    await refreshOwner();
    await expect(owner.locator('.dot-person[data-role="assignee"]')).toContainText("동료 C");
    await owner.getByRole("button",{name:"협조 배정 취소",exact:true}).click();
    await owner.getByRole("button",{name:"배정 취소 확인",exact:true}).click();
    await expect(owner.getByRole("button",{name:"협조 배정 취소"})).toHaveCount(0);
    await other.reload();
    await expect((await inbox(other)).getByText("받은 요청 중 처리할 항목이 없습니다.")).toBeVisible();
    await sender.goto(pageUrl);
    await sender.getByRole("button", { name: "오늘", exact: true }).click();
    await openCalendarRecord(sender, workTitle);
    stage = await expandCalendarStage(parent, firstStep.key);
    await stage.getByRole("button",{name:"점 업무 더보기 · " + dotTitle}).click();
    await sender.getByRole("menuitem",{name:"협조 · " + dotTitle, exact:true}).click();
    await sender.getByRole("group",{name:"협조 방식",exact:true}).getByRole("button",{name:"일정·협조 배정"}).click();
    await editor.getByText("기본 계획 · 반복 회차 선택",{exact:true}).click();
    const nextWeek = dutyDateAdd(day,7);
    await editor.getByLabel("반복 회차 날짜").fill(nextWeek);
    await editor.getByRole("button",{name:"이 회차 열기"}).click();
    await expect(editor.getByLabel("일정 구분")).toHaveValue("undated");
    await editor.getByLabel("일정 구분").selectOption("day");
    await editor.getByLabel("업무 날짜").fill(nextWeek);
    await editor.getByLabel("이번 회차 지출").selectOption("expense");
    await editor.getByLabel("예산 출처").selectOption("교육청");
    await editor.getByLabel("결제 방식").selectOption("카드");
    const amount = editor.getByRole("textbox",{name:"지출 예정 금액(원, 선택)"});
    await amount.fill("137000");
    await expect(amount).toHaveValue("137,000");
    await editor.getByRole("button",{name:"일정·협조 저장"}).click();
    await expect(editor).toBeHidden();
    const schedules = await service.run<{rows: {occurrenceOn: string | null; startOn: string; dueOn: string; assigneeId: string | null}[]}>
      (ids.operator,planRead,[ids.project,ids.operator,"case",initial.id,null,null]);
    expect(schedules.rows).toHaveLength(2);
    expect(schedules.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({occurrenceOn:null,startOn:day,dueOn:due,assigneeId:null}),
      expect.objectContaining({occurrenceOn:nextWeek,startOn:nextWeek,dueOn:nextWeek,assigneeId:null,
        expenseOverride:{budgetSource:"교육청",paymentMethod:"카드",amount:137000}}),
    ]));
    expect(await service.run<boolean>(ids.operator,"select (public.portal_staff_workflow_get_v1($1,$2,$3)->>'workCompletedAt') is null result",[ids.project,ids.operator,initial.id])).toBe(true);
  } catch (error) {
    for (const [label, page] of [["sender", sender], ["worker", worker], ["other", other]] as const) {
      await test.info().attach(label + "-screen", { body: await page.locator("body").ariaSnapshot(), contentType: "text/plain" });
    }
    throw error;
  } finally {
    await Promise.all([workContext.close(), otherContext.close(), sender.goto("about:blank")]);
    await db.close();
  }
});
