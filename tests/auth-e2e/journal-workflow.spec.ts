import { test, expect, type Page } from "@playwright/test";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { goTo } from "../ui-navigation";
import { educationOrigin } from "./education-shared-fixture";
import type { JournalCommand, JournalRecord, JournalSnapshot } from "../../src/journal-model";

function server(staffRole:"education"|"education-lead"="education", weekly=false) {
  const returnedAt = new Map<number,string>();
  const records = new Map<number,JournalRecord>();
  const writes: {id:string; command:JournalCommand}[] = [];
  const keys = new Set<string>();
  const photos = new Map<string,Buffer>();
  let loseResponse = false, conflict = false, failPhoto = false;
  async function visit(page:Page, actor:"teacher"|"staff") {
    const service = rolePageRouteService(staffRole);
    service.policies.set("instructor", ["dashboard-instructor","education-programs","education-journal"]);
    service.policies.set("education", ["dashboard-staff","education-journal"]);
    service.policies.set("education-lead", ["dashboard-staff","education-journal","notifications"]);
    // The staff fixture derives category grants separately from personal pages.
    service.roleExceptions.set("education-lead", ["notifications"]);
    const api = await service.attach(page);
    const staff = actor==="staff";
    const course = api.operations.programs.find(p=>p.id===ids.program)!;
    const snapshot = ():JournalSnapshot => ({
      actorId:ids[actor],projectId:ids.project,canManage:staff,canReview:staff,canApprove:staff && staffRole!=="education-lead",
      programs:[{id:ids.program,instructorId:ids.instructor,assignmentRevision:3,revision:4,canWrite:true,
        data:{...course.data,title:"그림으로 쓰는 하루",instructorName:"예시 강사",notes:"",weekday:1,academicYear:2026,scheduleMode:weekly?"weekly":"specific_dates",sessionDates:weekly?[]:["2025-03-07","2025-03-14","2099-01-01"]},
        attendanceByDate:{"2025-03-07":5}}],
      instructors:[{id:ids.instructor,name:"예시 강사",linked:true}],
      journals:Array.from(records.values(),r=>({...r,canReview:staff,canApprove:staff && staffRole!=="education-lead"})),
    });
    await page.route(educationOrigin+"/rest/v1/rpc/portal_journal_snapshot", route=>route.fulfill({json:snapshot()}));
    if (staff) await page.route(educationOrigin+"/rest/v1/rpc/portal_staff_workflow_help_v1",route=>route.fulfill({json:[]}));
    await page.route(educationOrigin+"/rest/v1/rpc/portal_journal_notifications",route=>{
      const request=route.request();
      expect(request.method()).toBe("POST");
      expect(request.postDataJSON()).toEqual({p_project_id:ids.project,p_expected_actor_id:ids[actor]});
      const token=request.headers().authorization.replace(/^Bearer /i,"");
      expect(JSON.parse(Buffer.from(token.split(".")[1],"base64url").toString()).sub).toBe(ids[actor]);
      const items=Array.from(records.values())
        .filter(r=>r.status===(staff?"submitted":"returned"))
        .map(r=>({programId:r.programId,instructorId:r.instructorId,session:r.session,status:r.status,
          title:"그림으로 쓰는 하루",instructorName:"예시 강사",at:staff?r.submittedAt:returnedAt.get(r.session)}));
      return route.fulfill({json:{projectId:ids.project,actorId:ids[actor],items}});
    });
    await page.route(educationOrigin+"/storage/v1/object/**", async route=>{
      const request = route.request();
      expect(request.headers().authorization).toMatch(/^Bearer /);
      const path = new URL(request.url()).pathname.split("/portal-journal-photos/")[1];
      expect(path).toMatch(new RegExp("^"+[ids.project,ids.program,ids.instructor,"1",ids.teacher].join("/")+"/[a-f0-9-]+.jpg$"));
      if (request.method()==="POST") {
        const payload = request.postDataBuffer()!;
        const start = payload.indexOf(Buffer.from([255,216])), end = payload.lastIndexOf(Buffer.from([255,217]));
        expect(start).toBeGreaterThan(0);
        if (failPhoto) { failPhoto=false; return route.fulfill({status:400,json:{message:"unavailable"}}); }
        photos.set(path,payload.subarray(start,end+2));
        return route.fulfill({json:{Key:path}});
      }
      expect(request.method()).toBe("GET");
      return route.fulfill({body:photos.get(path),contentType:"image/jpeg"});
    });
    await page.route(educationOrigin+"/rest/v1/rpc/portal_journal_command",async route=>{
      const body=route.request().postDataJSON(), command = body.p_command as JournalCommand, id = body.p_request_id;
      expect(body.p_project_id).toBe(ids.project);
      expect(body.p_expected_actor_id).toBe(ids[actor]);
      expect(command).toMatchObject({programId:ids.program,instructorId:ids.instructor,assignmentRevision:3,programRevision:4});
      writes.push({id,command});
      if (keys.has(id)) return route.fulfill({json:snapshot()});
      if (conflict) { conflict=false; return route.fulfill({status:409,json:{code:"40001",message:"journal_revision"}}); }
      keys.add(id);
      const now=new Date().toISOString();
      const r:JournalRecord = records.get(command.session) ?? {programId:ids.program,instructorId:ids.instructor,
        session:command.session,revision:0,topic:"",content:"",photos:[null,null],status:"draft",updatedAt:now,
        submittedAt:null,approvedAt:null,reviewedAt:null,reason:null};
      expect(command.expectedRevision).toBe(r.revision);
      r.revision++;
      if (command.type==="save" || command.type==="save_submit") { r.topic=command.topic; r.content=command.content; r.photos=command.photos; r.sessionDate=command.sessionDate; }
      if (command.type==="submit" || command.type==="save_submit") { r.status="submitted"; r.submittedAt=now; r.reason=null; }
      if (command.type==="return") { r.status="returned"; r.reason=command.reason; returnedAt.set(command.session,now); }
      if (command.type==="review") { r.status="reviewed"; r.reviewedAt=now; }
      if (command.type==="approve") { r.status="approved"; r.approvedAt=now; }
      records.set(command.session,r);
      if (loseResponse) { loseResponse=false; return route.fulfill({status:503,json:{message:"lost response"}}); }
      return route.fulfill({json:snapshot()});
    });
    await loginAccessActor(page,actor);
    await goTo(page,"교육일지 작업실");
    if (!staff) {
      await expect(page.locator("[data-jp-week]")).toBeVisible();
      await expect(page.locator(".jw-editor")).toHaveCount(0);
      await page.locator("[data-jp-suggest]").first().click();
    }
    await expect(page.locator("#jw-session")).toBeVisible();
  }
  return {visit,records,writes,photos,lose:()=>{loseResponse=true;},collide:()=>{conflict=true;},failPhoto:()=>{failPhoto=true;}};
}
const ui = (page:Page) => ({
  topic:page.locator('[data-sj-field="topic"]'), content:page.locator('[data-sj-field="content"]'),
  message:page.locator("[data-jw-message]"), session:page.locator("#jw-session"), refresh:page.locator("[data-refresh]"),
  action:async(type:string)=>{
    if (type!=="save_submit" && (type!=="save" || await page.locator(".jw-edit-note").count())) page.once("dialog",d=>void d.accept());
    await page.locator(`[data-action="${type}"]`).click();
    await expect(page.locator(".jw-frame[inert]")).toHaveCount(0);
  },
});
const photo = {name:"test.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=","base64")};

test("한 번에 제출한 뒤 응답이 끊겨도 사진과 일지를 중복 등록하지 않는다",async({page})=>{
  const api=server();
  await api.visit(page,"teacher");
  const t=ui(page);
  await t.topic.fill("완성한 수업");
  await t.content.fill("그림일기를 쓰고 발표했습니다.");
  await page.locator('[data-photo="0"]').setInputFiles(photo);
  await expect(page.locator(".jw-photo img")).toHaveCount(1);
  api.lose();
  await t.action("save_submit");
  await expect(t.message).toContainText("서버 응답");
  await t.action("save_submit");
  await expect(t.message).toContainText("제출 완료");
  expect(api.writes[0]).toEqual(api.writes[1]);
  expect(api.records.get(1)).toMatchObject({status:"submitted",revision:1,photos:[expect.any(String),null]});
  expect(api.photos.size).toBe(1);
});

test("a teacher saves one lesson and photo, returns, submits and responds to a reviewer",async({page,browser},info)=>{
  const api=server();
  await api.visit(page,"teacher");
  const t=ui(page);
  await t.topic.fill("나의 하루");
  await page.locator("[data-journal-guide]").click();
  await expect(page.locator(".jg-steps")).toContainText("수업 고르기");
  await page.screenshot({path:info.outputPath("teacher-help.png")});
  await page.keyboard.press("Escape");
  await expect(t.topic).toHaveValue("나의 하루");
  expect(api.writes).toHaveLength(0);
  await page.locator('[data-photo="0"]').setInputFiles(photo);
  await expect(page.locator(".jw-photo img")).toHaveCount(1);
  expect(api.photos.size).toBe(0);
  await t.action("save");
  await expect(t.message).toContainText("저장 완료");
  expect(api.photos.size).toBe(1);
  await expect(page.locator('[data-action="save_submit"]')).toBeDisabled();
  await expect(page.locator('[data-action="submit"]')).toHaveCount(0);
  await goTo(page,"안내"); await goTo(page,"교육일지 작업실");
  await page.locator('[data-jp-resume][data-jp-session="1"]').click();
  await expect(t.session).toHaveValue("1");
  await expect(t.topic).toHaveValue("나의 하루");
  await expect(page.locator(".jw-photo img")).toHaveAttribute("src",/^blob:/);
  await t.content.fill("수업 활동을 그림으로 남겼습니다.");
  page.once("dialog",d=>void d.dismiss());
  await t.session.selectOption("2");
  await expect(t.session).toHaveValue("1");
  await expect(page.locator('[data-action="save"]')).toBeHidden();
  await t.action("save_submit");
  expect(api.writes.map(row=>row.command.type)).toEqual(["save","save_submit"]);
  await expect(t.content).not.toBeEditable();
  await t.session.selectOption("2");
  await t.topic.fill("함께 그리기");
  await t.action("save");
  await expect(page.locator(".sj-preview-viewport .sj-session")).toHaveCount(2);
  await expect(page.locator(".sj-preview-viewport")).toContainText("나의 하루");
  await expect(page.locator(".sj-preview-viewport")).toContainText("5명");
  await t.session.selectOption("3");
  await expect(t.topic).not.toBeEditable();
  await goTo(page,"안내"); await goTo(page,"교육일지 작업실");
  await expect(page.locator(".jp-summary")).toContainText("2강 중 1강 제출");
  await expect(page.locator(".jp-circle")).toHaveAccessibleName("제출률 50%");
  await page.screenshot({path:info.outputPath("teacher-progress.png")});
  await page.locator('[data-jp-resume][data-jp-session="2"]').click();
  await expect(t.session).toHaveValue("2");
  const admin = await browser.newPage({baseURL:new URL(page.url()).origin});
  try {
    await api.visit(admin,"staff");
    const a=ui(admin);
    await admin.locator('[data-mode="instructors"]').click();
    await expect(admin.locator(".ja-list")).toContainText("예시 강사");
    await admin.locator('[data-mode="status"]').click();
    await expect(admin.locator('[data-filter="missing"] strong')).toHaveText("1");
    await admin.locator('[data-filter="submitted"]').click();
    await admin.locator(".ja-list [data-ja-return]").first().click();
    await expect(admin.locator(".jw-reason")).toBeVisible();
    await admin.locator(".jw-reason textarea").fill("활동을 한 줄 더 적어 주세요.");
    await expect(admin.locator('[data-action="return"]')).toBeDisabled();
    await admin.locator("[data-correction-field=content]").check();
    await expect(admin.locator(".jc-mark")).toHaveAttribute("data-correct-area","content");
    await a.action("return");
    await goTo(page,"안내"); await goTo(page,"교육일지 작업실");
    await expect(page.locator(".jp-circle")).toHaveAccessibleName("제출률 0%");
    await page.locator('[data-jp-progress="returned"]').press("Enter");
    await expect(page.locator("[data-jp-open]")).toHaveAttribute("data-jp-session","1");
    await page.locator("[data-jp-open]").click();
    await expect(t.session).toHaveValue("1");
    await expect(page.locator(".jw-editor")).toContainText("활동을 한 줄 더 적어 주세요.");
    await expect(page.locator(".jc-mark")).toHaveAttribute("data-correct-area","content");
    await t.content.fill("활동과 소감을 함께 적었습니다.");
    await t.action("save_submit");
    await expect(page.locator(".jc-mark, .jc-note")).toHaveCount(0);
    await a.refresh.click();
    await a.action("review"); await a.action("approve");
    await expect(admin.locator(".jw-badge")).toHaveText("승인 완료");
    await admin.evaluate(()=>{ window.print=()=>{ document.body.dataset.testPrint = document.querySelector(".sj-output")?.textContent || ""; }; });
    await admin.locator(".jw-paper").evaluate((d:HTMLDetailsElement)=>{d.open=true;});
    await admin.locator('[data-sj-print="single"]').click();
    await expect(admin.locator("body")).toHaveAttribute("data-test-print",/활동과 소감.*함께 그리기/s);
    await t.refresh.click();
    await expect(t.content).not.toBeEditable();
    expect(api.records.get(2)?.status).toBe("draft");
    await page.locator('[data-mode="week"]').click();
    await expect(page.locator(".jp-circle")).toHaveAccessibleName("제출률 50%");
  } finally { await admin.close(); }
});

test("photo failure, lost save response, conflict and mobile layout preserve the typed draft",async({page})=>{
  const api=server();
  await api.visit(page,"teacher");
  const t=ui(page);
  await page.setViewportSize({width:320,height:800});
  await expect(page.locator(".jw-frame")).toBeVisible();
  expect(await page.locator(".jw-frame").evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await t.topic.fill("나의 하루");
  await page.locator('[data-photo="0"]').setInputFiles(photo);
  await expect(page.locator(".jw-photo img")).toHaveCount(1);
  api.failPhoto(); await t.action("save");
  await expect(t.message).toContainText("업로드");
  expect(api.writes).toHaveLength(0);
  api.lose(); await t.action("save");
  await expect(t.message).toContainText("서버 응답");
  await t.action("save");
  await expect(t.message).toContainText("저장 완료");
  expect(api.writes[0]).toEqual(api.writes[1]);
  expect(api.photos.size).toBe(1);
  await page.locator('[data-remove="0"]').click();
  await t.content.fill("다른 기기와 충돌한 내용");
  api.collide(); await t.action("save_submit");
  await expect(t.message).toContainText("다른 곳");
  await expect(t.content).toHaveValue("다른 기기와 충돌한 내용");
  await expect(page.locator('[data-action="save_submit"]')).toBeDisabled();
  expect(api.records.get(1)?.photos[0]).toBeTruthy();
  page.once("dialog",d=>void d.accept());
  await t.refresh.click();
  await expect(page.locator(".jw-photo img")).toHaveCount(1);
  await expect(t.content).toHaveValue("");
});

test("a mobile teacher finishes both lessons and corrects only the session returned from a filtered review list",async({page,browser},info)=>{
  const api=server();
  await api.visit(page,"teacher");
  await page.setViewportSize({width:320,height:800});
  const t=ui(page);
  await expect(t.session).toHaveValue("1");
  await t.topic.fill("우리 동네 색 찾기");
  await t.content.fill("주변에서 찾은 색을 골라 색상표를 만들었습니다.");
  await page.locator('[data-photo="0"]').setInputFiles(photo);
  await expect(page.locator(".jw-photo img")).toBeVisible();
  await t.action("save_submit");
  expect(api.records.get(1)?.status).toBe("submitted");
  expect(api.writes).toHaveLength(1);
  await goTo(page,"안내");
  await expect(t.session).toHaveCount(0);
  await goTo(page,"교육일지 작업실");
  await page.locator('[data-mode="mine"]').click();
  await page.locator('[data-jp-open][data-jp-session="1"]').click();
  await expect(t.session).toHaveValue("1");
  await expect(t.topic).toHaveValue("우리 동네 색 찾기");
  await expect(t.content).toHaveValue("주변에서 찾은 색을 골라 색상표를 만들었습니다.");
  await expect(page.locator(".jw-photo img")).toHaveAttribute("src",/^blob:/);

  await page.locator('[data-pair-go="2"]').click();
  await expect(t.session).toHaveValue("2");
  await expect(t.topic).toHaveValue("");
  await t.topic.fill("우리 동네 풍경 그리기");
  await t.content.fill("색상표를 활용해 풍경을 그렸습니다.");
  await t.action("save_submit");
  expect(api.records.get(2)?.status).toBe("submitted");
  expect(api.records.get(1)?.status).toBe("submitted");
  expect(api.writes).toHaveLength(2);
  await page.locator('[data-pair-go="1"]').click();
  await expect(t.session).toHaveValue("1");
  const first=structuredClone(api.records.get(1));
  expect(first).toMatchObject({status:"submitted",revision:1,photos:[expect.any(String),null]});

  const admin=await browser.newPage({baseURL:new URL(page.url()).origin});
  try {
    await api.visit(admin,"staff");
    const a=ui(admin);
    const search=admin.locator('.journal-admin input[type="search"]');
    const submitted=admin.locator('[data-filter="submitted"]');
    const reason="발표 활동을 한 줄 추가해 주세요.";
    await admin.locator('[data-mode="status"]').click();
    await search.fill("예시 강사");
    await submitted.click();
    await expect(admin.locator(".ja-list tbody tr")).toHaveCount(2);
    await admin.getByRole("button",{name:/예시 강사.*2강 검토/}).click();
    await expect(a.session).toHaveValue("2");
    await admin.locator("[data-return]").click();
    await expect(admin.locator('[data-action="review"]')).toBeDisabled();
    await admin.locator("[data-correction-field=content]").check();
    await admin.locator("[data-correction-field=photo2]").check();
    await expect(admin.locator(".jc-mark")).toHaveCount(2);
    await admin.locator(".jw-reason textarea").fill(reason);
    await expect(admin.locator('[data-action="review"]')).toBeDisabled();
    await admin.locator(".jw-editor").screenshot({path:info.outputPath("review-fields.png")});
    await a.action("return");
    expect(api.records.get(2)).toMatchObject({status:"returned",reason:expect.stringContaining(reason)});
    await admin.locator("[data-back-status]").click();
    await expect(search).toHaveValue("예시 강사");
    await expect(submitted).toHaveAttribute("aria-pressed","true");
    await expect(admin.locator(".ja-list tbody tr")).toHaveCount(1);
    await expect(admin.locator(".ja-list tbody tr")).toContainText("1강");
    await expect(admin.locator('[data-filter="returned"] strong')).toHaveText("1");

    await t.refresh.click();
    await expect(t.session).toHaveValue("1");
    await expect(t.content).not.toBeEditable();
    await expect(page.locator("[data-correction]")).toBeVisible();
    expect(await page.locator(".jw-frame").evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await page.locator("[data-correction]").click();
    await expect(t.session).toHaveValue("2");
    await expect(page.locator(".jw-editor")).toContainText(reason);
    await expect(t.content).toHaveValue("색상표를 활용해 풍경을 그렸습니다.");
    const revised="색상표를 활용해 풍경을 그렸습니다. 각자 작품을 발표했습니다.";
    await expect(page.locator("[data-correct-area=content].jc-mark")).toHaveCSS("outline-color","rgb(229, 116, 24)");
    await expect(page.locator("[data-correct-area=photo2].jc-mark")).toHaveCount(1);
    await expect(page.locator("[data-correct-area=photo1].jc-mark")).toHaveCount(0);
    await expect(page.locator(".jc-note")).toContainText(reason);
    expect(await page.locator(".jw-frame").evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await page.locator(".jw-editor").screenshot({path:info.outputPath("correct-320.png")});
    await t.content.fill(revised);
    await t.action("save_submit");
    await expect(t.content).not.toBeEditable();
    expect(api.records.get(2)).toMatchObject({status:"submitted",content:revised,revision:3,reason:null});
    expect(api.records.get(1)).toEqual(first);
    expect(api.photos.size).toBe(1);
    await a.refresh.click();
    await expect(admin.locator(".ja-list tbody tr")).toHaveCount(2);
    await expect(admin.locator('[data-filter="returned"] strong')).toHaveText("0");
  } finally { await admin.close(); }
});

test("journal bells open the precise submitted and returned lesson, then clear on action",async({page,browser})=>{
  const api=server("education-lead");
  await api.visit(page,"teacher");
  await page.setViewportSize({width:320,height:800});
  const t=ui(page);
  await t.topic.fill("첫 시간의 초안");
  await t.action("save");
  const first=structuredClone(api.records.get(1));
  await t.session.selectOption("2");
  await t.topic.fill("나만의 색상표");
  await t.content.fill("좋아하는 색으로 표를 만들었습니다.");
  await t.action("save_submit");
  await t.session.selectOption("1");

  const admin=await browser.newPage({baseURL:new URL(page.url()).origin});
  const reason="발표 내용도 기록해 주세요.";
  const bell=(target:Page)=>target.locator(".admin-notification");
  async function openNotice(target:Page) {
    await target.bringToFront();
    await target.evaluate(()=>window.dispatchEvent(new Event("focus")));
    await expect(bell(target)).toHaveAttribute("data-stage-help-count","1");
    await bell(target).click();
    const isStaff=target===admin;
    if (isStaff) await expect(target).toHaveURL(url=>url.searchParams.get("view")==="notifications");
    else await expect(target.locator("[data-stage-notification-list]")).toHaveCount(0);
    const list=target.locator(isStaff?"main [data-journal-notices]":"dialog [data-journal-notices]");
    const link=list.locator("a");
    await expect(link).toHaveCount(1);
    await expect(link).toContainText("2강");
    await expect(link).toContainText("그림으로 쓰는 하루");
    await expect(link).toContainText(isStaff?"제출":"보완");
    await expect(link).not.toContainText(reason);
    await expect(link).not.toContainText("좋아하는 색");
    expect(await list.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await link.press("Enter");
    await expect(target).toHaveURL(({searchParams:p})=>p.get("view")==="education-journal" &&
      p.get("journalProgram")===ids.program && p.get("journalInstructor")===ids.instructor && p.get("journalLesson")==="2");
    await expect(ui(target).session).toHaveValue("2");
    await expect(ui(target).topic).toHaveValue("나만의 색상표");
  }
  try {
    await api.visit(admin,"staff");
    const a=ui(admin);
    // Lesson one has a draft and would normally win the resume selection.
    await expect(a.session).toHaveValue("1");
    await openNotice(admin);
    await admin.reload();
    await expect(a.session).toHaveValue("2");
    await admin.locator("[data-return]").click();
    await admin.locator("[data-correction-field=content]").check();
    await admin.locator(".jw-reason textarea").fill(reason);
    await a.action("return");
    await expect(bell(admin)).not.toHaveAttribute("data-stage-help-count",/\d+/);

    await expect(t.session).toHaveValue("1");
    await openNotice(page);
    await expect(page.locator(".jw-editor")).toContainText(reason);
    const revised="색상표를 완성한 뒤 각자 작품을 소개했습니다.";
    await t.content.fill(revised);
    await expect(bell(page)).toHaveAttribute("data-stage-help-count","1");
    await t.action("save_submit");
    await expect(bell(page)).not.toHaveAttribute("data-stage-help-count",/\d+/);

    await openNotice(admin);
    await expect(a.content).toHaveValue(revised);
    await a.action("review");
    await expect(bell(admin)).not.toHaveAttribute("data-stage-help-count",/\d+/);
    expect(api.records.get(2)?.status).toBe("reviewed");
    expect(api.records.get(1)).toEqual(first);
  } finally { await admin.close(); }
});

test("a new return opens from its popup, protects a dirty lesson and rejects an expired target",async({page}, info)=>{
  const api=server();
  await api.visit(page,"teacher");
  await page.setViewportSize({width:320,height:720});
  const t=ui(page);
  await t.topic.fill("아직 저장하지 않은 1강");
  await page.locator('[data-photo="0"]').setInputFiles(photo);
  await expect(page.locator(".jw-photo img")).toHaveCount(1);
  const at="2026-12-09T20:37:04Z";
  const target={programId:ids.program,instructorId:ids.instructor,session:2};
  api.records.set(2,{...target,revision:3,topic:"다른 회차",content:"수업 내용",photos:[null,null],
    status:"returned",reason:"발표도 추가",updatedAt:at,submittedAt:at,reviewedAt:null,approvedAt:null});
  let actor=ids.teacher as string;
  await page.route(educationOrigin+"/rest/v1/rpc/portal_journal_notifications",route=>route.fulfill({
    json:{projectId:ids.project,actorId:actor,items:[{...target,status:"returned",at,title:"같이 만드는 수업 ".repeat(8),instructorName:"예시 강사"}]},
  }));
  const resume=()=>page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await resume();
  const popup=page.locator(".jn-popup");
  await expect(popup).toContainText("보완 요청");
  await expect(popup.locator("time")).toContainText("05:37");
  await expect(popup).not.toContainText("발표도 추가");
  expect(await popup.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath("return-popup.png")});
  page.once("dialog",d=>void d.dismiss());
  await popup.locator("a").click();
  await expect(t.topic).toHaveValue("아직 저장하지 않은 1강");
  await expect(page.locator(".jw-photo img")).toHaveCount(1);
  const bell=page.locator("[data-journal-bell]");
  await bell.click();
  const list=page.locator("dialog [data-journal-notices]");
  await expect(list.locator("a")).toHaveCount(1);
  await page.screenshot({path:info.outputPath("journal-inbox.png")});
  actor=ids.staff;
  await resume();
  await expect(list.locator("a")).toHaveCount(0);
  await expect(list).toContainText("다시 시도");
  actor=ids.teacher;
  await list.getByRole("button",{name:"다시 시도"}).click();
  await expect(list.locator("a")).toHaveCount(1);
  await expect(popup).toHaveCount(0);
  api.records.delete(2);
  page.once("dialog",d=>void d.accept());
  await list.locator("a").click();
  await expect(page.locator("#structured-journal")).toContainText("알림의 교육일지를 열 수 없습니다");
  await expect(t.topic).toHaveCount(0);
  await page.getByRole("button",{name:"교육일지 목록으로"}).click();
  await expect(page.locator('[data-jp-week]')).toBeVisible();
  expect(new URL(page.url()).searchParams.has("journalLesson")).toBe(false);
});

test("selects the dated session, suggests the next saved lesson, and lists drafts, missing and future lessons",async({page},info)=>{
  const api=server();
  await api.visit(page,"teacher");
  const t=ui(page);
  await t.topic.fill("우리 동네");
  await t.action("save");
  await page.locator('[data-mode="week"]').click();
  await expect(page.locator("[data-jp-suggest]")).toHaveAttribute("data-jp-session","2");
  await expect(page.locator(".jw-tabs button")).toHaveText(["내 시간표","내 일지 목록","특강·활동 일지"]);
  await expect(page.locator(".jp-summary")).toContainText("2강 중 0강 제출");
  await expect(page.locator("[data-jp-progress=unwritten]")).toHaveAccessibleName("미작성 1강 목록 보기");
  await expect(page.locator("[data-jp-progress=scheduled]")).toHaveAccessibleName("수업 예정 1강 목록 보기");
  await page.locator("[data-jp-progress=draft]").press("Enter");
  await expect(page.locator('[data-mode="mine"]')).toHaveAttribute("aria-pressed","true");
  await expect(page.locator("[data-jp-filter]")).toBeFocused();
  await expect(page.locator("[data-jp-open]")).toHaveAttribute("data-jp-session","1");
  await page.locator("[data-jp-progress=unwritten]").click();
  await expect(page.locator("[data-jp-open]")).toHaveAttribute("data-jp-session","2");
  await page.locator("[data-jp-clear]").click();
  await page.locator('[data-mode="week"]').click();
  if (await page.locator("[data-jp-jump]").count()) await page.locator("[data-jp-jump]").click();
  await expect(page.locator("[data-jp-weekday]")).toHaveCount(7);
  await expect(page.locator("[data-jp-week] [data-jp-open]")).toHaveCount(1);
  await page.screenshot({path:info.outputPath("week.png"),fullPage:true});
  const target = page.locator("[data-jp-week] [data-jp-open]");
  const selected = await target.getAttribute("data-jp-session");
  await target.click();
  await expect(t.session).toHaveValue(selected!);
  await page.locator('[data-mode="week"]').click();
  await page.locator("[data-jp-suggest]").click();
  await expect(t.session).toHaveValue("2");
  await page.locator('[data-mode="mine"]').click();
  const filter=page.locator("[data-jp-filter]");
  await expect(page.locator("[data-jp-open]")).toHaveCount(3);
  await page.screenshot({path:info.outputPath("history.png"),fullPage:true});
  await filter.selectOption("scheduled");
  await expect(page.locator("[data-jp-open]")).toHaveAttribute("data-jp-session","3");
  await filter.selectOption("missing");
  await expect(page.locator("[data-jp-open]")).toHaveAttribute("data-jp-session","2");
  await filter.selectOption("draft");
  await page.locator("[data-jp-search]").fill("우ㄹ ㄷㄴ");
  await expect(page.locator("[data-jp-open]")).toHaveAttribute("data-jp-session","1");
  await page.setViewportSize({width:320,height:790});
  await page.screenshot({path:info.outputPath("history320.png"),fullPage:true});
  const guide=page.locator('.jg-guide[data-role="teacher"]');
  await page.locator("[data-journal-guide]").press("Enter");
  await expect(guide.locator(".jg-steps > li")).toHaveCount(4);
  await expect(guide).toContainText("내 일지 목록");
  await expect(guide).not.toContainText("담당자 지정 기준");
  expect(await guide.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath("teacher-guide-320.png")});
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-jp-search]")).toHaveValue("우ㄹ ㄷㄴ");
  expect(await page.locator(".jw-frame").evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await page.locator('[data-jp-open]').press("Enter");
  await expect(t.topic).toHaveValue("우리 동네");
  await t.topic.fill("다시 쓴 내용");
  page.once("dialog",d=>void d.dismiss());
  await page.locator('[data-action="save"]').click();
  expect(api.writes).toHaveLength(1);
  await t.action("save");
  await expect(t.message).toContainText("저장 완료");
  expect(api.records.size).toBe(1);
  expect(api.records.get(1)?.topic).toBe("다시 쓴 내용");
  await page.locator('[data-mode="week"]').click();
  await page.screenshot({path:info.outputPath("week320.png"),fullPage:true});
  expect(await page.locator(".jw-frame").evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
});

test("a recurring class proposes a date, protects a saved lesson and opens a third session with no configured limit",async({page},info)=>{
  const api=server("education",true);
  await api.visit(page,"teacher");
  const t=ui(page);
  const date=page.locator("[data-lesson-date]");
  await expect(date).toHaveValue("");
  await page.locator('[data-mode="week"]').click();
  await page.locator('[data-jp-move="-7"]').click();
  const first = page.locator("[data-jp-proposed]");
  await expect(first).toHaveCount(1);
  const day = (await first.getAttribute("data-jp-proposed"))!;
  await page.screenshot({path:info.outputPath("weekly.png"),fullPage:true});
  await first.click();
  await expect(date).toHaveValue(day);
  await date.fill("2026-03-02");
  await t.topic.fill("정규 수업 첫 시간");
  await t.content.fill("운동하기");
  await page.locator('[data-photo="0"]').setInputFiles(photo);
  await expect(page.locator(".jw-photo img")).toBeVisible();
  await t.action("save_submit");
  await expect(t.message).toContainText("제출 완료");
  expect(api.records.get(1)?.sessionDate).toBe("2026-03-02");
  await page.locator('[data-mode="week"]').click();
  await page.locator('[data-jp-suggest]').click();
  await expect(t.session).toHaveValue("2");
  await expect(date).toHaveValue("2026-03-09");
  await date.fill("2026-03-02");
  await expect(page.locator('[data-action="save"]')).toBeDisabled();
  await expect(page.locator('[data-open-duplicate]')).toBeVisible();
  await date.fill("2099-03-02");
  await expect(page.locator('[data-action="save"]')).toBeDisabled();
  await date.fill("2026-03-09");
  await t.topic.fill("실기 연습");
  await t.content.fill("몸풀기");
  await t.action("save_submit");
  await expect(t.message).toContainText("제출 완료");
  await expect(t.session.locator("option")).toHaveCount(3);
  await page.locator('[data-mode="week"]').click();
  await page.locator("[data-jp-suggest]").click();
  await expect(t.session).toHaveValue("3");
  await expect(date).toHaveValue("2026-03-16");
  await page.setViewportSize({width:320,height:850});
  await page.screenshot({path:info.outputPath("weekly320.png"),fullPage:true});
  expect(await page.locator(".jw-frame").evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
});
