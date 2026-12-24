import { expect, test, type Locator, type Page } from "@playwright/test";
import { setupLedger } from "./office-ledger-fixture";

const workspace = (page: Page) => page.locator(".ol-app");
const button = (scope: Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });
const editor = (page: Page) => page.getByRole("dialog");
const field = (scope: Locator, label: string) => scope.getByLabel(label, { exact: true });
const title = "합성 공문 등록";
const draft = { title, owner: "담당", date: "2025-10-02", number: "합성-문서-045", direction: "수신", agency: "합성 기관", status: "접수" };

for (const [kind, create, sample] of [
  ["official", "공문 등록", "열람용 공문"],
  ["safety", "점검 등록", "열람용 점검"],
  ["volunteer", "봉사 등록", "열람용 봉사"],
] as const) {
  test(kind + " 문서 열람 직원은 자신에게 배정된 현재 기록만 확인한다", async ({ page }) => {
    const state = await setupLedger(page, kind, "staff");
    const app = workspace(page);
    await expect(button(app, new RegExp(sample))).toBeVisible({timeout:25000});
    const hidden = "다른 직원 전용 기록";
    state.seed({ ...state.records[0].values, title: hidden }, null);
    const calls = state.calls.length;
    await button(app, "새로고침").click();
    await expect.poll(() => state.calls.length).toBeGreaterThan(calls);
    await expect(app).not.toContainText(hidden);
    await expect(button(app, create)).toHaveCount(0);
    await button(app, new RegExp(sample)).click();
    await expect(editor(page)).toContainText(sample);
    await expect(button(editor(page), "수정")).toHaveCount(0);
    await expect(button(editor(page), "변경 이력")).toHaveCount(0);
    await button(editor(page), "닫기").click();
    expect(state.calls.every(op => op === "list")).toBe(true);
  });
}

test("차단된 계정으로 대장 주소를 열어도 데이터 요청을 보내지 않는다", async ({ page }) => {
  const state = await setupLedger(page, "official", "denied");
  await expect(page.locator("#role-page-access-gate")).toBeVisible();
  await expect(workspace(page)).toHaveCount(0);
  expect(state.calls).toEqual([]);
});

test("서버가 대장 권한을 회수하면 기존 기록과 상세 내용을 감춘다", async ({ page }) => {
  const state = await setupLedger(page, "safety", "staff");
  const app = workspace(page);
  await expect(app).toContainText("열람용 점검");
  state.setDenied(true);
  await button(app, "새로고침").click();
  await expect(app).toContainText("권한");
  await expect(app).not.toContainText("열람용 점검");
  await expect(app).not.toContainText("Synthetic private ledger diagnostic");
  await expect(editor(page)).toHaveCount(0);
});

for (const lost of [false, true]) {
  test((lost ? "저장 후 응답 유실" : "저장 전 연결 오류") + " 시 초안과 요청 번호를 유지하고 최초 판본을 한 번만 만든다", async ({ page }) => {
    const state = await setupLedger(page, "official");
    const app = workspace(page), dialog = editor(page);
    await button(app, "공문 등록").click();
    await dialog.getByRole("button",{name:/추가 정보/}).click();
    for (const [label, value] of [
      ["문서번호", draft.number], ["제목", title], ["상대 기관", draft.agency], ["담당자", draft.owner],
    ]) await field(dialog, label).fill(value);
    if (lost) state.loseNextReceipt();
    else state.failNextSave();
    await button(dialog, "저장").click();
    const retry = button(dialog, "다시 시도");
    await expect(retry).toBeVisible();
    await expect(field(dialog, "제목")).toHaveValue(title);
    await expect(dialog).not.toContainText("Synthetic private ledger diagnostic");
    expect(state.records).toHaveLength(lost ? 1 : 0);
    await retry.click();
    await expect(button(app, new RegExp(title))).toBeVisible();
    const saves = state.commands.filter(cmd => cmd.op === "save");
    expect(saves).toHaveLength(2);
    expect(saves[1]).toEqual(saves[0]);
    expect(state.records).toMatchObject([{ revision: 1, reason: "최초 등록", values: { title } }]);
  });
}

test("다른 담당자가 먼저 정정하면 입력한 제목을 유지하며 최신본과 비교한다", async ({ page }) => {
  const state = await setupLedger(page, "official");
  const app = workspace(page), dialog = editor(page);
  await expect(button(app, "공문 등록")).toBeEnabled();
  const saved = state.seed(draft);
  await button(app, "새로고침").click();
  await button(app, new RegExp(title)).click();
  await button(dialog, "수정").click();
  const input = field(dialog, "제목");
  const mine = "내가 입력한 제목", theirs = "다른 담당자가 바꾼 제목";
  await input.fill(mine);
  await dialog.getByLabel(/사유/).fill("제목의 띄어쓰기 정정");
  const agency = "다른 담당자가 정정한 기관";
  state.concurrentEdit(saved.id, { title: theirs, agency });
  await button(dialog, "저장").click();
  await button(dialog, "최신본 비교").click();
  await expect(dialog).toContainText(theirs);
  await expect(button(dialog, "최신본으로 전환")).toBeVisible();
  await button(dialog, "내 입력 검토").click();
  await expect(input).toHaveValue(mine);
  await expect(field(dialog, "상대 기관")).toHaveValue(agency);
  expect(state.records).toMatchObject([{ id: saved.id, revision: 2, values: { title: theirs } }]);
  expect(state.commands.filter(cmd => cmd.op === "save")).toHaveLength(1);
  await button(dialog, "저장").click();
  await expect(button(app, new RegExp(mine))).toBeVisible();
  expect(state.records).toMatchObject([{ id: saved.id, revision: 3, values: { title: mine, agency } }]);
});

test("발급 문서번호만 가져오고 작성 중인 내용과 발송 상태를 유지한다", async ({ page }) => {
  const state = await setupLedger(page, "official");
  const dialog = editor(page);
  await button(workspace(page), "공문 등록").click();
  await field(dialog, "수발신 구분").selectOption("발신");
  await field(dialog, "제목").fill(title);
  await field(dialog, "상대 기관").fill(draft.agency);
  await button(dialog, "발급 문서번호 찾기").click();
  const picker = dialog.locator(".ol-issued");
  const issued = button(picker, /행정팀2025-017.*합성 회신 기안/);
  await expect(issued).toBeVisible();
  await expect(picker).not.toContainText("미발급 기안");
  await expect(picker).not.toContainText("불러오지 않을 본문");
  await issued.click();
  await expect(field(dialog, "문서번호")).toHaveValue("행정팀2025-017");
  await expect(field(dialog, "처리 상태")).toHaveValue("발신 준비");
  await expect(field(dialog, "제목")).toHaveValue(title);
  await expect(field(dialog, "상대 기관")).toHaveValue(draft.agency);
  expect(state.draftCalls).toEqual(["portal_official_draft_read"]);
  expect(state.commands.every(cmd => cmd.op === "list")).toBe(true);
  expect(state.records).toHaveLength(0);
});
