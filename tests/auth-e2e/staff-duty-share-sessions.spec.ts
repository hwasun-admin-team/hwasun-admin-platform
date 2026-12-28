import { createHash, randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { SharedDutyList } from "../../src/shared-staff-duty-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { setupMaterialReviewDatabase } from "../staff-cooperation-db.fixture";
import { db } from "../staff-workflow-db-fixture";
import { applySetting, enterSetting } from "./staff-duty-editor-helper";
import { mockFeed } from "./staff-result-feed.fixture";
import { openCalendarRecord, openCalendarTool, scenario, staffName } from "./staff-workflow-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

const service = workflowSqlService();
const recipient = "합성 공유 직원";
const otherTeam = "합성 행정 직원";
type Actor = "operator" | "staff" | "applicant";
test.beforeAll(async () => {
  test.setTimeout(90_000);
  await setupMaterialReviewDatabase();
  await db.query("insert into public.portal_projects values ($1)", [ids.project]);
  await db.query("insert into auth.users values ($1),($2),($3),($4)", [ids.operator, ids.staff, ids.applicant, ids.teacher]);
  await db.query("insert into public.portal_memberships values ($1,$2,'coordinator')", [ids.project, ids.operator]);
  await db.query("insert into public.portal_foundation_operators values ($1,$2,true)", [ids.project, ids.operator]);
  for (const [actor, name] of [[ids.staff, staffName], [ids.applicant, recipient], [ids.teacher, otherTeam]]) {
    await db.query("insert into public.portal_access_accounts values ($1,$2,$3,'staff','active',false)", [ids.project, actor, name]);
  }
  await db.exec(`create or replace function portal_private.role_page_role(uuid,uuid) returns text language sql as $$
    select case when exists(select from public.portal_memberships where project_id=$1 and user_id=$2) then 'operator'
      when $2='${ids.teacher}' then 'admin' else 'education' end
  $$;`);
});
test.afterAll(() => db.close());

async function createDuty(title: string, visibility: "private" | "team" = "private") {
  return service.run<{ id: string }>(ids.staff, "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",
    [ids.project, ids.staff, randomUUID(), { op: "create", title, assigneeId: ids.staff, visibility, dueOn: seoulToday() }]);
}
async function readDuty(actor: Actor | "teacher", dutyId: string) {
  const list = await service.run<SharedDutyList>(ids[actor], "select public.portal_staff_duty_list_v1($1,$2,'mine') result", [ids.project, ids[actor]]);
  return list.tasks.find(task => task.id === dutyId);
}

async function session(page: Page, actor: Actor, dropShareReceipt = false) {
  const userId = ids[actor];
  await scenario(page, actor, []);
  const feed = await mockFeed(page, userId);
  const shares: unknown[] = [];
  await service.attachRpcs(page, userId, ["portal_staff_duty_list_v1"]);
  for (const rpc of ["portal_staff_duty_command_v1", "portal_staff_duty_share_v1", "portal_staff_duty_originals_v1"]) {
    await page.route("**/rest/v1/rpc/" + rpc, async route => {
      const params = route.request().postDataJSON();
      expect(params).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: userId });
      const original = rpc === "portal_staff_duty_originals_v1";
      const args = original ? [params.p_duty_id, params.p_op, params.p_file] : [params.p_request_id, params.p_command];
      const sql = "select public." + rpc + (original ? "($1,$2,$3,$4,$5)" : "($1,$2,$3,$4)") + " result";
      try {
        const json = await service.run(userId, sql, [ids.project, userId, ...args]);
        if (rpc === "portal_staff_duty_share_v1") {
          shares.push(params);
          if (dropShareReceipt && shares.length === 1) return route.fulfill({ status: 503, json: { message: "unavailable" } });
        }
        return route.fulfill({ json });
      } catch (error) {
        const { code, message } = error as { code: string; message: string };
        if (code !== "42501" && code !== "40001") throw error;
        return route.fulfill({ status: code === "42501" ? 403 : 409, json: { code, message } });
      }
    });
  }
  await page.reload();
  await expect(page.getByRole("region", { name: "업무 캘린더", exact: true })).toBeVisible();
  await expect.poll(() => !!feed()).toBe(true);
  if (actor === "operator") await page.getByRole("group", { name: "업무 범위", exact: true })
    .getByRole("button", { name: "공유 업무", exact: true }).click();
  // PGlite has no Realtime transport. Signal a window only when its own
  // authenticated revision really advanced, never on the sender's word.
  const revision = () => service.run<number>(userId, `select coalesce(max(revision),0)::int result
    from public.portal_staff_result_revisions where project_id=$1 and actor_id=$2`, [ids.project, userId]);
  let previous = await revision();
  return { shares, async signal() {
    const next = await revision();
    expect(next).toBeGreaterThan(previous);
    previous = next;
    feed()!();
  } };
}

async function share(page: Page, title: string, name = recipient) {
  const drawer = await openCalendarRecord(page, title);
  await drawer.getByRole("button", { name: "업무 공유", exact: true }).click();
  const form = page.getByRole("dialog", { name: "업무 공유", exact: true });
  await form.getByRole("checkbox", { name: new RegExp(name) }).check();
  await form.getByRole("button", { name: "공유하기", exact: true }).click();
  return form;
}
async function edit(drawer: Locator) {
  await drawer.getByRole("button", { name: "기본 정보 변경", exact: true }).click();
  return drawer.page().getByRole("dialog", { name: "업무 수정", exact: true });
}
async function withdraw(drawer: Locator, name = recipient) {
  const editor = await edit(drawer);
  await enterSetting(editor, "people");
  const coworker = editor.getByRole("checkbox", { name: new RegExp(name) });
  await expect(coworker).toBeChecked();
  await coworker.uncheck();
  await applySetting(editor);
  await editor.getByRole("button", { name: "저장", exact: true }).click();
  await editor.getByRole("button", { name: "담당자 변경하고 저장", exact: true }).click();
  await expect(editor).toHaveCount(0);
}

test("열린 두 계정에서 비공개 업무 공유를 회수하면 상세와 원본 열람도 종료된다", async ({ page, browser }) => {
  test.setTimeout(100_000);
  const other = await browser.newContext();
  const peer = await other.newPage();
  const title = "합성 비공개 파일 점검";
  const { id } = await createDuty(title);
  const contents = Buffer.from("Synthetic file.");
  const file = { id: randomUUID(), name: "합성 첨부.txt", mime: "text/plain",
    size: contents.length, sha256: createHash("sha256").update(contents).digest("hex") };
  const originals = (op: string, meta: object) => service.run<{ path: string }>(ids.staff,
    "select public.portal_staff_duty_originals_v1($1,$2,$3,$4,$5) result", [ids.project, ids.staff, id, op, meta]);
  const { path } = await originals("prepare", file);
  await service.run(ids.staff, "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-duty',$1,$2,$3) returning true result",
    [path, ids.staff, { size: file.size, mimetype: file.mime }]);
  await originals("commit", { id: file.id });
  const mayRead = (actor: "teacher" | "applicant") => service.run<boolean>(ids[actor],
    "select exists(select from storage.objects where bucket_id='hwasun-staff-duty' and name=$1) result", [path]);
  let allowBytes!: () => void;
  const held = new Promise<void>(resolve => { allowBytes = resolve; });
  let reads = 0;
  const downloads: string[] = [];
  try {
    const [, receiver] = await Promise.all([session(page, "staff"), session(peer, "applicant")]);
    const calendarItem = peer.getByRole("button", { name: "업무 상세 보기 · " + title });
    await expect(calendarItem).toHaveCount(0);
    const form = await share(page, title);
    await expect(form).toHaveCount(0);
    await service.run(ids.staff, "select public.portal_staff_evidence_access_v1($1,$2,'duty',$3,$4,'set','selected',$5,0) result",
      [ids.project, ids.staff, id, file.id, [ids.applicant]]);
    expect(await readDuty("teacher", id)).toBeUndefined();
    expect(await mayRead("teacher")).toBe(false);
    await receiver.signal();
    const drawer = await openCalendarRecord(peer, title);
    peer.on("download", download => downloads.push(download.suggestedFilename()));
    await peer.route("**/storage/v1/object/**", async route => {
      expect(new URL(route.request().url()).pathname.endsWith("/hwasun-staff-duty/" + path)).toBe(true);
      if (!await mayRead("applicant")) return route.fulfill({ status: 403, json: { message: "denied" } });
      if (++reads === 2) await held;
      return route.fulfill({ body: contents, contentType: file.mime });
    });
    await openCalendarTool(drawer, "업무 원본 첨부");
    const download = drawer.getByRole("button", { name: file.name });
    const firstDownload = peer.waitForEvent("download");
    await download.click();
    const saved = await (await firstDownload).createReadStream();
    const bytes: Buffer[] = [];
    for await (const chunk of saved) bytes.push(chunk);
    expect(Buffer.concat(bytes)).toEqual(contents);
    expect(downloads).toEqual([file.name]);
    const request = peer.waitForRequest(req => req.url().endsWith(path));
    await download.click();
    const storageUrl = (await request).url();
    await expect.poll(() => reads).toBe(2);
    await withdraw(page.getByRole("dialog", { name: title, exact: true }));
    expect(await readDuty("applicant", id)).toBeUndefined();
    expect(await mayRead("teacher")).toBe(false);
    // Bytes authorized before withdrawal must pass another live check before saving.
    allowBytes();
    await expect(drawer.getByText(/파일을 받을 수 없습니다/)).toBeVisible();
    expect(await peer.evaluate(async url => (await fetch(url)).status, storageUrl)).toBe(403);
    await receiver.signal();
    await expect(drawer).toHaveCount(0);
    await expect(peer.getByText(/열람 권한이 변경되어 상세 화면을 닫았습니다/)).toBeVisible();
    await expect(calendarItem).toHaveCount(0);
    await expect(peer.getByText(title, { exact: true })).toHaveCount(0);
    expect(downloads).toEqual([file.name]);
  } finally { allowBytes(); await other.close(); }
});

test("두 계정이 같은 업무를 수정하면 늦은 저장은 초안을 유지하며 덮어쓰지 않는다", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const other = await browser.newContext();
  const manager = await other.newPage();
  try {
    const title = "합성 동시 편집";
    const { id } = await createDuty(title);
    const [owner] = await Promise.all([session(page, "staff"), session(manager, "operator")]);
    const local = await edit(await openCalendarRecord(page, title));
    const remote = await edit(await openCalendarRecord(manager, title));
    const draft = local.getByRole("textbox", { name: "업무 명", exact: true });
    await draft.fill("저장 전 합성 초안");
    await remote.getByRole("textbox", { name: "업무 명", exact: true }).fill("먼저 저장된 합성 업무");
    await remote.getByRole("button", { name: "저장", exact: true }).click();
    await expect(remote).toHaveCount(0);
    const checked = page.waitForResponse(response => response.url().endsWith("portal_staff_duty_list_v1"));
    await owner.signal();
    await checked;
    const save = local.getByRole("button", { name: "저장", exact: true });
    await expect(draft).toHaveValue("저장 전 합성 초안");
    await save.click();
    await expect(local.getByText(/다른 창이나 직원이 먼저 저장했습니다/)).toBeVisible();
    await expect(save).toBeDisabled();
    await expect(draft).toHaveValue("저장 전 합성 초안");
    expect(await readDuty("staff", id)).toMatchObject({ title: "먼저 저장된 합성 업무", revision: 2 });
  } finally { await other.close(); }
});

test("응답이 끊긴 전체 공유를 회수 후 재시도해도 이전 접수 기록만 확인한다", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const other = await browser.newContext();
  const manager = await other.newPage();
  try {
    const title = "합성 재전송 확인";
    const { id } = await createDuty(title, "team");
    const [owner, sender] = await Promise.all([session(page, "staff"), session(manager, "operator", true)]);
    expect(await readDuty("teacher", id)).toBeUndefined();
    const form = await share(manager, title, otherTeam);
    await expect(form.getByText("결과 확인 필요", { exact: true })).toBeVisible();
    expect(await readDuty("teacher", id)).toMatchObject({ assignmentRole: "coassignee", visibility: "team" });
    await owner.signal();
    await expect(page.locator(".shared-duty-calendar-agenda")).toContainText(otherTeam);
    await withdraw(await openCalendarRecord(page, title), otherTeam);
    expect(await readDuty("teacher", id)).toBeUndefined();
    await form.getByRole("button", { name: "1명 다시 시도" }).click();
    await expect(form).toHaveCount(0);
    await expect(manager.getByText(/전체 공유 요청 1건의 저장 기록을 확인했습니다/)).toBeVisible();
    expect(sender.shares).toHaveLength(2);
    expect(sender.shares[1]).toEqual(sender.shares[0]);
    expect(await readDuty("teacher", id)).toBeUndefined();
    expect(await readDuty("applicant", id)).toMatchObject({ visibility: "team" });
    expect(await readDuty("staff", id)).toMatchObject({ coAssignees: [], revision: 2, visibility: "team" });
    await expect(manager.getByText(/공동 담당자로 추가했습니다/)).toHaveCount(0);
  } finally { await other.close(); }
});

test("담당 이관 뒤 도착한 이전 담당자의 저장은 거절되고 캘린더 탐색은 다시 열린다", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const other = await browser.newContext();
  const manager = await other.newPage();
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  try {
    const title = "합성 담당 이관";
    const { id } = await createDuty(title);
    await Promise.all([session(page, "staff"), session(manager, "operator")]);
    const local = await edit(await openCalendarRecord(page, title));
    const remote = await edit(await openCalendarRecord(manager, title));
    await local.getByRole("textbox", { name: "업무 명", exact: true }).fill("이관 전에 쓴 제목");
    const command = "**/rest/v1/rpc/portal_staff_duty_command_v1";
    await page.route(command, async route => {
      await pending;
      await route.fallback();
    });
    const request = page.waitForRequest(command);
    await local.getByRole("button", { name: "저장", exact: true }).click();
    expect((await request).postDataJSON().p_command).toMatchObject({ id, op: "editDetails", expectedRevision: 1 });
    await enterSetting(remote, "people");
    await remote.getByRole("combobox", { name: "대표 담당자" }).selectOption(ids.applicant);
    await applySetting(remote);
    await remote.getByRole("button", { name: "저장", exact: true }).click();
    await remote.getByRole("button", { name: "담당자 변경하고 저장", exact: true }).click();
    await expect(remote).toHaveCount(0);
    const rejected = page.waitForResponse(command);
    release();
    expect((await rejected).status()).toBe(403);
    await expect(local).toHaveCount(0);
    await expect(page.getByRole("alert").filter({ hasText: "이 업무를 처리할 권한이 없습니다." })).toBeVisible();
    await expect(page.getByText(title, { exact: true })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "공유 업무 지도", exact: true })).toBeEnabled();
    expect(await readDuty("staff", id)).toBeUndefined();
    expect(await readDuty("applicant", id)).toMatchObject({ title, assigneeId: ids.applicant, revision: 2 });
  } finally { release(); await other.close(); }
});
