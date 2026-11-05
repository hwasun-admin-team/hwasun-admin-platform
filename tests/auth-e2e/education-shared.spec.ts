import { expect, test, type Page } from "@playwright/test";
import { chooseProject, goTo, revealAccount } from "../ui-navigation";
import { seedEducationState } from "../../src/education-journal";
import { actors, mockSharedEducation, projects } from "./education-shared-fixture";

const workspace = (page: Page) => page.locator(".education-shared-workspace");
const action = (page: Page, name: string) => workspace(page).locator(`[data-shared-education-action="${name}"]`);
const notice = (page: Page) => page.locator("#education-shared-notice");
async function login(page: Page, name = "a") {
  await revealAccount(page);
  await page.getByLabel("이메일", { exact: true }).fill(`${name}@example.invalid`);
  await page.getByLabel("비밀번호", { exact: true }).fill("synthetic-shared-education-input");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
}
async function openShared(page: Page, projectId: string = projects.first, name = "a") {
  await login(page, name);
  await chooseProject(page, projectId);
  await goTo(page, "공동 교육일지 DEV");
  await expect(page.getByRole("heading", { name: "공동 교육일지 DEV", exact: true })).toBeVisible();
  await action(page, "refresh").click();
  await expect(workspace(page).locator("[data-shared-education-status]")).toBeVisible();
}

test("anonymous and nonmember shared education is gated and never imports browser practice records", async ({ page }) => {
  const api = await mockSharedEducation(page), local = seedEducationState();
  local.journals[0].versions[0].activity = "브라우저에만 남길 가상 기록 AUTO_IMPORT_MUST_NOT_HAPPEN";
  const raw = JSON.stringify(local);
  await page.addInitScript(value => localStorage.setItem("hwasun-education-dev-v1", value), raw);
  await page.goto("/?view=education-shared");
  await expect(page.getByRole("heading", { name: "공동 교육일지 DEV", exact: true })).toBeVisible();
  await expect(workspace(page).getByLabel("공동 활동 내용", { exact: true })).toHaveCount(0);
  expect(api.reads).toEqual([]);
  expect(api.attempts).toEqual([]);
  await login(page, "n");
  await expect(page.locator("#notice")).toContainText("회원 권한이 없습니다");
  await goTo(page, "공동 교육일지 DEV");
  await expect(workspace(page).getByLabel("공동 활동 내용", { exact: true })).toHaveCount(0);
  expect(api.reads).toEqual([]);
  expect(api.attempts).toEqual([]);
  await revealAccount(page);
  await page.getByRole("button", { name: "로그아웃", exact: true }).click();
  await openShared(page);
  await expect(workspace(page)).not.toContainText("AUTO_IMPORT_MUST_NOT_HAPPEN");
  expect(api.attempts).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("hwasun-education-dev-v1"))).toBe(raw);
  expect(api.unexpected).toEqual([]);
});

test("a mobile coordinator creates a shared session and preserves return, resubmission and finalized versions", async ({ page }) => {
  const api = await mockSharedEducation(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?view=education-shared");
  await openShared(page);
  await expect(workspace(page).getByLabel("교육일지 체험 역할", { exact: true })).toHaveCount(0);
  await workspace(page).getByText("가상 공동 회차 추가", { exact: true }).click();
  const form = page.locator("#education-shared-session-form");
  await form.getByLabel("가상 프로그램", { exact: true }).fill("가상 공동 색 카드 수업");
  await form.getByLabel("학년도", { exact: true }).fill("2026");
  await form.getByLabel("예정 수업일", { exact: true }).fill("2026-11-05");
  await form.getByLabel("회차·교시 구분", { exact: true }).fill("오후 2교시");
  await form.getByLabel("가상 강사 별칭", { exact: true }).fill("가상 강사 B");
  await action(page, "create").click();
  await expect(notice(page)).toContainText("저장 영수증");
  await expect(page.getByLabel("공동 활동 내용", { exact: true })).toHaveValue("");
  await page.getByLabel("공동 활동 내용", { exact: true }).fill("가상 큰 색 카드를 분류했습니다.");
  await page.getByLabel("공동 다음 수업 준비", { exact: true }).fill("가상 카드 정리");
  await page.getByLabel("공동 실제 수업시간(분)", { exact: true }).fill("45");
  await action(page, "save").click();
  await expect(notice(page)).toContainText("저장 영수증");
  await action(page, "submit").click();
  await expect(workspace(page).locator("[data-shared-education-status]")).toContainText("검토 대기");
  await page.getByLabel("공동 검토 의견", { exact: true }).fill("가상 활동 설명을 보완해 주세요.");
  await action(page, "return").click();
  await expect(workspace(page).locator("[data-shared-education-status]")).toContainText("반려");
  const revised = "가상 큰 색 카드를 분류하고 다음 가상 활동 자료를 정리했습니다.";
  await page.getByLabel("공동 활동 내용", { exact: true }).fill(revised);
  await action(page, "save").click();
  await expect(notice(page)).toContainText("저장 영수증");
  await action(page, "submit").click();
  await expect(workspace(page).locator("[data-shared-education-status]")).toContainText("검토 대기");
  await action(page, "finalize").click();
  await expect(workspace(page).locator("[data-shared-education-status]")).toContainText("확정");
  await expect(page.locator("#education-shared-journal-form")).toHaveCount(0);
  const state = api.data.get(projects.first)!, lesson = state.sessions.find(lesson => lesson.program === "가상 공동 색 카드 수업")!;
  const journal = state.journals.find(journal => journal.sessionId === lesson.id)!;
  expect(journal.versions.map(version => version.activity)).toEqual(["가상 큰 색 카드를 분류했습니다.", revised]);
  expect(journal.events.map(event => event.action)).toEqual(["save", "submit", "return", "save", "submit", "finalize"]);
  expect(journal.events.every(event => event.actorId === actors.a)).toBe(true);
  expect(journal.finalizedVersion).toBe(2);
  await action(page, "refresh").click();
  await expect(workspace(page).locator("[data-shared-education-status]")).toContainText("확정");
  await expect(workspace(page)).toContainText(revised);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(api.unexpected).toEqual([]);
});

test("developer writes and submits but receives no enabled shared review controls", async ({ page }) => {
  const api = await mockSharedEducation(page, "developer");
  // Historical authorship is audit data; a developer can edit the project's
  // current draft even when another Auth user created its earlier version.
  api.data.get(projects.first)!.sessions[0].createdBy = actors.b;
  api.data.get(projects.first)!.journals[0].versions[0].createdBy = actors.b;
  api.data.get(projects.first)!.journals[0].events[0].actorId = actors.b;
  await page.goto("/?view=education-shared");
  await openShared(page);
  await page.getByLabel("공동 활동 내용", { exact: true }).fill("개발 역할이 작성한 가상 공동 활동입니다.");
  await action(page, "save").click();
  await expect(notice(page)).toContainText("저장 영수증");
  await action(page, "submit").click();
  await expect(workspace(page).locator("[data-shared-education-status]")).toContainText("검토 대기");
  await expect(workspace(page).locator('[data-shared-education-action="return"]:enabled')).toHaveCount(0);
  await expect(workspace(page).locator('[data-shared-education-action="finalize"]:enabled')).toHaveCount(0);
  expect(api.attempts.map(attempt => attempt.command.type)).toEqual(["saveJournal", "submitJournal"]);
  expect(api.data.get(projects.first)!.journals[0].versions.map(version => version.createdBy)).toEqual([actors.b, actors.a]);
  expect(api.unexpected).toEqual([]);
});

test("reviewer reviews submitted content without author controls or a synthetic role picker", async ({ page }) => {
  const api = await mockSharedEducation(page, "reviewer");
  api.setSubmitted();
  await page.goto("/?view=education-shared");
  await openShared(page);
  await expect(page.locator("#education-shared-journal-form")).toHaveCount(0);
  await expect(workspace(page).getByLabel("교육일지 체험 역할", { exact: true })).toHaveCount(0);
  await expect(workspace(page).locator('[data-shared-education-action="create"]:enabled')).toHaveCount(0);
  await expect(workspace(page).locator('[data-shared-education-action="save"]:enabled')).toHaveCount(0);
  await page.getByLabel("공동 검토 의견", { exact: true }).fill("가상 제출본을 확인했습니다.");
  await action(page, "finalize").click();
  await expect(workspace(page).locator("[data-shared-education-status]")).toContainText("확정");
  expect(api.attempts.map(attempt => attempt.command.type)).toEqual(["finalizeJournal"]);
  expect(api.data.get(projects.first)!.journals[0].versions).toHaveLength(1);
  expect(api.unexpected).toEqual([]);
});

test("a lost write response retries the same frozen request without duplicating the saved version", async ({ page }) => {
  const api = await mockSharedEducation(page, "developer");
  await page.goto("/?view=education-shared");
  await openShared(page);
  const activity = "응답 유실 후 같은 요청으로만 확인할 가상 공동 활동입니다.";
  await page.getByLabel("공동 활동 내용", { exact: true }).fill(activity);
  api.loseNextCommandResponse();
  await action(page, "save").click();
  await expect(notice(page)).toContainText("같은 요청");
  await expect(action(page, "retry")).toBeEnabled();
  expect(api.attempts).toHaveLength(1);
  expect(api.data.get(projects.first)!.journals[0].versions).toHaveLength(2);
  await expect(page.getByLabel("공동 활동 내용", { exact: true })).toHaveCount(0);
  await action(page, "retry").click();
  await expect(notice(page)).toContainText("저장 영수증");
  await expect(page.getByLabel("공동 활동 내용", { exact: true })).toHaveValue(activity);
  expect(api.attempts).toHaveLength(2);
  expect(api.attempts[1]).toEqual(api.attempts[0]);
  expect(api.data.get(projects.first)!.journals[0].versions).toHaveLength(2);
  expect(api.data.get(projects.first)!.journals[0].events.filter(event => event.action === "save")).toHaveLength(2);
  expect(api.unexpected).toEqual([]);
});

test("a CAS conflict preserves its original draft until the user reads and explicitly rebases", async ({ page }) => {
  const api = await mockSharedEducation(page, "developer");
  await page.goto("/?view=education-shared");
  await openShared(page);
  const activity = "최신 저장본과 대조할 가상 미저장 공동 초안입니다.";
  await page.getByLabel("공동 활동 내용", { exact: true }).fill(activity);
  api.concurrentSave("다른 참여자가 먼저 저장한 가상 활동입니다.");
  await action(page, "save").click();
  await expect(notice(page)).toContainText("충돌");
  await expect(page.getByLabel("공동 활동 내용", { exact: true })).toHaveValue(activity);
  expect(api.attempts[0].command).toMatchObject({ expectedJournalRevision: 1 });
  await action(page, "refresh").click();
  await expect(action(page, "rebase")).toBeVisible();
  await expect(page.getByLabel("공동 활동 내용", { exact: true })).toHaveValue(activity);
  await expect(workspace(page)).toContainText("다른 참여자가 먼저 저장한 가상 활동입니다.");
  await action(page, "rebase").click();
  expect(api.attempts).toHaveLength(1);
  await action(page, "save").click();
  await expect(notice(page)).toContainText("저장 영수증");
  expect(api.attempts[1].command).toMatchObject({ expectedJournalRevision: 2 });
  expect(api.attempts[1].requestId).not.toBe(api.attempts[0].requestId);
  expect(api.data.get(projects.first)!.journals[0].versions.map(version => version.activity)).toEqual(["첫 프로젝트 가상 수업 서버 초안", "다른 참여자가 먼저 저장한 가상 활동입니다.", activity]);
  expect(api.unexpected).toEqual([]);
});

test("project switches and failed logout hide private drafts and discard delayed education reads", async ({ page }) => {
  const api = await mockSharedEducation(page);
  await page.goto("/?view=education-shared");
  await openShared(page);
  const draft = "첫 계정 첫 프로젝트에서만 보일 가상 미저장 활동입니다.";
  await page.getByLabel("공동 활동 내용", { exact: true }).fill(draft);
  api.holdNextRead();
  await action(page, "refresh").click();
  await expect.poll(() => api.hasHeldRead()).toBe(true);
  await chooseProject(page, projects.second);
  api.releaseRead();
  await goTo(page, "공동 교육일지 DEV");
  await action(page, "refresh").click();
  await expect(page.getByLabel("공동 활동 내용", { exact: true })).toHaveValue("둘째 프로젝트 가상 수업 서버 초안");
  await expect(page.locator("body")).not.toContainText(draft);
  await expect(page.locator("body")).not.toContainText("첫 프로젝트 가상 수업 서버 초안");
  api.holdNextRead();
  await action(page, "refresh").click();
  await expect.poll(() => api.hasHeldRead()).toBe(true);
  api.failLogout();
  await revealAccount(page);
  await page.getByRole("button", { name: "로그아웃", exact: true }).click();
  await expect(page.locator("#notice")).toContainText("로그아웃 요청에 실패");
  api.releaseRead();
  await expect(page.locator("body")).not.toContainText("둘째 프로젝트 가상 수업 서버 초안");
  api.failLogout(false);
  await page.getByRole("button", { name: "로그아웃", exact: true }).click();
  await openShared(page, projects.other, "b");
  await expect(page.getByLabel("공동 활동 내용", { exact: true })).toHaveValue("다른 계정 가상 수업 서버 초안");
  await expect(page.locator("body")).not.toContainText(draft);
  await expect(page.locator("body")).not.toContainText("첫 프로젝트 가상 수업 서버 초안");
  await expect(page.locator("body")).not.toContainText("둘째 프로젝트 가상 수업 서버 초안");
  expect(api.unexpected).toEqual([]);
});

test("membership revocation hides shared records and does not revive discarded input after revalidation", async ({ page }) => {
  const api = await mockSharedEducation(page);
  await page.goto("/?view=education-shared");
  await openShared(page);
  const draft = "권한 상실 뒤 되살리면 안 되는 가상 미저장 활동입니다.";
  await page.getByLabel("공동 활동 내용", { exact: true }).fill(draft);
  api.revokeMembership();
  api.holdNextAuthUser();
  await action(page, "refresh").click();
  await expect.poll(() => api.hasHeldAuthUser()).toBe(true);
  await expect(page.getByLabel("공동 활동 내용", { exact: true })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(draft);
  expect(api.deniedEducationReads).toEqual([]);
  // Loading already hides private fields. Keep revocation in effect until the
  // service denies access and the application finishes its access-loss path.
  api.releaseAuthUser();
  await expect.poll(() => api.deniedEducationReads.length).toBe(1);
  await expect(page.locator("#notice")).toContainText("공동 교육 자료를 숨겼습니다");
  await expect(page.getByLabel("공동 활동 내용", { exact: true })).toHaveCount(0);
  api.revokeMembership(false);
  await revealAccount(page);
  await page.getByRole("button", { name: "공용 자료 다시 불러오기", exact: true }).click();
  await chooseProject(page, projects.first);
  await goTo(page, "공동 교육일지 DEV");
  await action(page, "refresh").click();
  await expect(page.getByLabel("공동 활동 내용", { exact: true })).toHaveValue("첫 프로젝트 가상 수업 서버 초안");
  await expect(page.locator("body")).not.toContainText(draft);
  expect(api.attempts).toEqual([]);
  expect(api.unexpected).toEqual([]);
});

test("membership restored before authorization completes preserves input because no access denial was observed", async ({ page }) => {
  const api = await mockSharedEducation(page);
  await page.goto("/?view=education-shared");
  await openShared(page);
  const draft = "권한 응답 전 일시적으로 숨겨 보관한 가상 미저장 활동입니다.";
  await page.getByLabel("공동 활동 내용", { exact: true }).fill(draft);
  const readsBefore = api.reads.length;
  api.revokeMembership();
  api.holdNextAuthUser();
  await action(page, "refresh").click();
  await expect.poll(() => api.hasHeldAuthUser()).toBe(true);
  await expect(page.getByLabel("공동 활동 내용", { exact: true })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(draft);
  expect(api.reads).toHaveLength(readsBefore);
  expect(api.deniedEducationReads).toEqual([]);
  // Restore before the education RPC reaches its membership check. The loading
  // state above cannot be used as evidence that the server observed access loss.
  api.revokeMembership(false);
  api.releaseAuthUser();
  await expect(page.getByLabel("공동 활동 내용", { exact: true })).toHaveValue(draft);
  await expect(notice(page)).toContainText("공동 교육 자료를 조회했습니다");
  await expect(page.locator("#notice")).not.toContainText("공동 교육 자료를 숨겼습니다");
  expect(api.deniedEducationReads).toEqual([]);
  expect(api.attempts).toEqual([]);
  expect(api.unexpected).toEqual([]);
});

test("an offline education refresh hides private input and restores it only after a successful same-scope read", async ({ page }) => {
  const api = await mockSharedEducation(page, "developer");
  await page.goto("/?view=education-shared");
  await openShared(page);
  const draft = "같은 계정·프로젝트의 연결 복구 후 이어 쓸 가상 미저장 초안입니다.";
  await page.getByLabel("공동 활동 내용", { exact: true }).fill(draft);
  api.failNextRead();
  await action(page, "refresh").click();
  await expect(page.getByLabel("공동 활동 내용", { exact: true })).toHaveCount(0);
  await expect(workspace(page)).toContainText("숨겨 보관");
  await expect(workspace(page)).not.toContainText(draft);
  expect(api.attempts).toEqual([]);
  await action(page, "refresh").click();
  await expect(page.getByLabel("공동 활동 내용", { exact: true })).toHaveValue(draft);
  expect(api.attempts).toEqual([]);
  await action(page, "save").click();
  await expect(notice(page)).toContainText("저장 영수증");
  expect(api.attempts).toHaveLength(1);
  expect(api.attempts[0].command).toMatchObject({ expectedJournalRevision: 1 });
  expect(api.data.get(projects.first)!.journals[0].versions).toHaveLength(2);
  expect(api.unexpected).toEqual([]);
});
