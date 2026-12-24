import { test, expect, type Page } from "@playwright/test";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { goTo } from "../ui-navigation";
import { educationOrigin } from "./education-shared-fixture";
import type { JournalCommand, JournalRecord, JournalSnapshot } from "../../src/journal-model";

function server() {
  const records = new Map<number,JournalRecord>();
  const writes: {id:string; command:JournalCommand}[] = [];
  const keys = new Set<string>();
  const photos = new Map<string,Buffer>();
  let loseResponse = false, conflict = false, failPhoto = false;
  async function visit(page:Page, actor:"teacher"|"staff") {
    const service = rolePageRouteService();
    service.policies.set("instructor", ["dashboard-instructor","education-programs","education-journal"]);
    service.policies.set("education", ["dashboard-staff","education-journal"]);
    const api = await service.attach(page);
    const staff = actor==="staff";
    const course = api.operations.programs.find(p=>p.id===ids.program)!;
    const snapshot = ():JournalSnapshot => ({
      actorId:ids[actor],projectId:ids.project,canManage:staff,canReview:staff,canApprove:staff,
      programs:[{id:ids.program,instructorId:ids.instructor,assignmentRevision:3,revision:4,canWrite:true,
        data:{...course.data,title:"그림으로 쓰는 하루",instructorName:"예시 강사",notes:"",sessionDates:["2025-03-07","2025-03-14","2099-01-01"]},
        attendanceByDate:{"2025-03-07":5}}],
      instructors:[{id:ids.instructor,name:"예시 강사",linked:true}],
      journals:Array.from(records.values(),r=>({...r,canReview:staff,canApprove:staff})),
    });
    await page.route(educationOrigin+"/rest/v1/rpc/portal_journal_snapshot", route=>route.fulfill({json:snapshot()}));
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
      if (command.type==="save") { r.topic=command.topic; r.content=command.content; r.photos=command.photos; }
      if (command.type==="submit") { r.status="submitted"; r.submittedAt=now; r.reason=null; }
      if (command.type==="return") { r.status="returned"; r.reason=command.reason; }
      if (command.type==="review") { r.status="reviewed"; r.reviewedAt=now; }
      if (command.type==="approve") { r.status="approved"; r.approvedAt=now; }
      records.set(command.session,r);
      if (loseResponse) { loseResponse=false; return route.fulfill({status:503,json:{message:"lost response"}}); }
      return route.fulfill({json:snapshot()});
    });
    await loginAccessActor(page,actor);
    await goTo(page,"교육일지 작업실");
    await expect(page.locator("#jw-session")).toBeVisible();
  }
  return {visit,records,writes,photos,lose:()=>{loseResponse=true;},collide:()=>{conflict=true;},failPhoto:()=>{failPhoto=true;}};
}
const ui = (page:Page) => ({
  topic:page.locator('[data-sj-field="topic"]'), content:page.locator('[data-sj-field="content"]'),
  message:page.locator("[data-jw-message]"), session:page.locator("#jw-session"), refresh:page.locator("[data-refresh]"),
  action:async(type:string)=>{
    if (type!=="save") page.once("dialog",d=>void d.accept());
    await page.locator(`[data-action="${type}"]`).click();
    await expect(page.locator(".jw-frame[inert]")).toHaveCount(0);
  },
});
const photo = {name:"test.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=","base64")};

test("a teacher saves one lesson and photo, returns, submits and responds to a reviewer",async({page,browser})=>{
  const api=server();
  await api.visit(page,"teacher");
  const t=ui(page);
  await t.topic.fill("나의 하루");
  await page.locator('[data-photo="0"]').setInputFiles(photo);
  await expect(page.locator(".jw-photo img")).toHaveCount(1);
  expect(api.photos.size).toBe(0);
  await t.action("save");
  await expect(t.message).toContainText("저장 완료");
  expect(api.photos.size).toBe(1);
  await expect(page.locator('[data-action="submit"]')).toBeDisabled();
  await goTo(page,"안내"); await goTo(page,"교육일지 작업실");
  await expect(t.session).toHaveValue("1");
  await expect(t.topic).toHaveValue("나의 하루");
  await expect(page.locator(".jw-photo img")).toHaveAttribute("src",/^blob:/);
  await t.content.fill("수업 활동을 그림으로 남겼습니다.");
  page.once("dialog",d=>void d.dismiss());
  await t.session.selectOption("2");
  await expect(t.session).toHaveValue("1");
  await t.action("save"); await t.action("submit");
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
    await admin.locator(".ja-list tbody button").first().click();
    await admin.locator("[data-return]").click();
    await admin.locator(".jw-reason textarea").fill("활동을 한 줄 더 적어 주세요.");
    await a.action("return");
    await goTo(page,"안내"); await goTo(page,"교육일지 작업실");
    await expect(t.session).toHaveValue("1");
    await expect(page.locator(".jw-editor")).toContainText("활동을 한 줄 더 적어 주세요.");
    await t.content.fill("활동과 소감을 함께 적었습니다.");
    await t.action("save"); await t.action("submit");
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
  api.collide(); await t.action("save");
  await expect(t.message).toContainText("다른 곳");
  await expect(t.content).toHaveValue("다른 기기와 충돌한 내용");
  await expect(page.locator('[data-action="save"]')).toBeDisabled();
  expect(api.records.get(1)?.photos[0]).toBeTruthy();
  page.once("dialog",d=>void d.accept());
  await t.refresh.click();
  await expect(page.locator(".jw-photo img")).toHaveCount(1);
  await expect(t.content).toHaveValue("");
});
