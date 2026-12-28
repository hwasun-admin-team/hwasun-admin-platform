import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import type { WorkflowCreate } from "../../src/staff-workflow-model";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, earlierId, material, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const copyId = "98000000-0000-4000-8000-000000000923";
const title = "교육 프로그램 교재비 집행 내역 및 월별 정산 증빙 자료 검토";

for (const path of ["detail", "direct", "compare", "compare-edit", "compare-daily"] as const) {
  test("자주 쓰는 띠 업무의 원본 보존과 새 업무명 · " + path, async ({ page }, info) => {
    const dailyMaterials = path === "compare-daily";
    const mobile = path === "direct" || path === "compare-edit" || dailyMaterials;
    const compare = path === "compare" || path === "compare-edit" || dailyMaterials;
    await page.setViewportSize(mobile ? { width: 320, height: 720 } : { width: 1149, height: 909 });
    const today = seoulToday(), dueOn = dutyDateAdd(today, -3);
    const proof = { key: "proof", title: "합성 증빙 검토", done: true, important: false };
    const budget = { ...proof, key: "budget", title: "사업별 예산 집행 계획서와 월별 사용 내역 대조", important: true,
      evidenceHint: "지난달 집행 계획서" };
    const quote = { ...proof, key: "quote", title: "견적서 취합" };
    const ledger = { ...proof, key: "ledger", title: "지출 대장 대조", evidenceHint: "지출 대장" };
    const report = { ...proof, key: "report", title: "성과 보고", evidenceHint: "[자료 등록 필요] 보고서" };
    const changed = { stage: "예산 대조 및 추가 증빙 확인", dot: "다음 분기 교재비 집행 계획서와 월별 사용 내역 대조",
      hint: "다음 분기 집행 계획서와 교재비 영수증" };
    const source = { ...seedCase(false), title, dueOn, revision: 4, category: "general" as const, basisVersion: "general-v1",
      steps: compare ? [
        { ...seedStep, key: "prepare", title: "준비", status: "done" as const, note: "지난 회차 메모", subtasks: [budget,quote,ledger] },
        { ...seedStep, key: "run", title: "진행", subtasks: [proof] },
        { ...seedStep, key: "evidence", title: "결과", subtasks: [report] },
      ] : [{ ...seedStep, status: "done" as const, note: "지난 회차 메모", subtasks: [proof] }] };
    const original = structuredClone(source);
    const prior = { ...source, id: earlierId, dutyId: earlierId, title: title + " (1)" };
    const overrides = new Map<string, Partial<SharedDuty>>();
    for (const id of [activeId, earlierId]) {
      overrides.set(id, { assignedAt: dueOn + "T08:00:00+09:00", assignedByMe: true, assignedByName: staffName,
        visibility: "private", revision: 2, structure: { section: "교육운영", workType: null, checklist: [] },
        calendar: { ...defaultSharedDutyCalendar, importance: "high" } });
    }
    const state = await scenario(page, "staff", mobile ? [source, prior] : [source], { calendarOverrides: overrides });
    const copies: WorkflowCreate[] = [];
    const uploaded: string[] = [];
    page.on("request", req => {
      if (req.url().endsWith("/rpc/portal_staff_workflow_dot_file_prepare_v1")) uploaded.push(req.postDataJSON().p_dot_key);
    });
    await page.route("**/rpc/portal_staff_calendar_copy_v1", route => {
      const body = route.request().postDataJSON();
      expect(body).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: ids.staff,
        p_source_id: activeId, p_source_revision: original.revision });
      const command: WorkflowCreate = body.p_command;
      copies.push(command);
      overrides.set(copyId, { ...overrides.get(activeId), assignedAt: today + "T08:00:00+09:00", revision: 1 });
      state.cases.set(copyId, { ...seedCase(false), id: copyId, dutyId: copyId, title: command.task.title,
        dueOn: today, year: command.year, category: command.category, basisVersion: command.basisVersion,
        steps: command.steps.map(step => ({ ...step, status: "pending", note: "", followUpOn: null })) });
      return route.fulfill({ json: { id: copyId, revision: 1 } });
    });

    const rail = page.getByRole("complementary", { name: "자주 쓰는 업무", exact: true });
    const expand = rail.getByRole("button", { name: "자주 쓰는 업무", exact: true });
    if (await expand.getAttribute("aria-expanded") === "false") await expand.click();
    const item = rail.locator('[data-calendar-quick-task="task:' + activeId + '"][data-shape="bar"]');
    await expect(item).toHaveAttribute("title", title);
    await item.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await item.click();
    const fan = rail.locator(".quick-fan");
    const finalName = path === "direct" ? title + " (2)" : "다음 분기 교재비 증빙 검토";
    if (path === "detail") {
      await fan.getByRole("button", { name: "업무 상세", exact: true }).click();
      const detail = page.getByRole("dialog", { name: title, exact: true });
      await expect(detail.getByRole("button", { name: "원본 수정", exact: true })).toBeVisible();
      await page.screenshot({path:info.outputPath("original.png")});
      await detail.getByRole("button", { name: "새 업무로 등록", exact: true }).press("Enter");
      await page.getByRole("dialog", { name: "업무 등록 확인", exact: true })
        .getByRole("button", { name: "상세 설정 후 새 업무 등록", exact: true }).press("Enter");
      const editor = page.getByRole("dialog", { name: "새 업무", exact: true });
      const field = editor.getByRole("textbox", { name: "업무 명", exact: true });
      await expect(field).toHaveValue(title + " (1)");
      await field.fill(title);
      await expect(field).toHaveAccessibleDescription("같은 이름이 있어 ‘" + title + " (1)’으로 저장됩니다.");
      await page.screenshot({path:info.outputPath("copy-name.png")});
      await field.fill(finalName);
      expect(copies).toHaveLength(0);
      await editor.getByRole("button", { name: "저장", exact: true }).click();
    } else if (compare) {
      const open = async () => fan.getByRole("button", { name: /에 복사$/ }).press("Enter");
      await open();
      const review = page.getByRole("dialog", { name: "업무 등록 확인", exact: true });
      await expect(review).toHaveClass(/favorite-review/);
      const input = (name: string) => review.getByRole("textbox", { name, exact: true });
      const stage = input("1단계 이름"), dot = input("1단계 점 업무 1 이름");
      const copy = review.getByRole("button", { name: "새 업무 바로 등록", exact: true });
      const edit = review.getByRole("button", { name: "상세 설정 후 새 업무 등록", exact: true });
      await expect(stage).toHaveValue("준비");
      await expect(dot).toHaveValue(budget.title);
      await expect(input("2단계 점 업무 1 이름")).toHaveValue(proof.title);
      await expect(input("3단계 이름")).toHaveValue("결과");
      if (!mobile) {
        expect(await review.evaluate(el => el.clientWidth)).toBeGreaterThan(760);
        await page.keyboard.press("Escape");
        await expect(review).toBeHidden();
        await expect(item).toBeFocused();
        await item.press("Enter");
        await open();
      }
      // Of five dots, drop the second (with a staged local upload) and the
      // last (the only dot in a required stage, with an old reminder).
      const take = (name:string) => review.getByRole("checkbox", { name:name+" 가져오기", exact:true });
      const takeQuote = take("1단계 점 업무 2");
      const takeReport = take("3단계 점 업무 1");
      await expect(review).toContainText("점 업무 5개");
      await expect(takeQuote).toBeChecked();
      await expect(takeQuote).toBeDisabled();
      await expect(dot).toBeDisabled();
      await review.getByRole("button",{name:"새 사본 구성 변경", exact:true}).press("Enter");
      if (!mobile) {
        await review.getByRole("button", { name:"모두 해제", exact:true }).press("Enter");
        await expect(review).toContainText("점 업무 0/5개");
        await expect(review.getByRole("checkbox", { name:/가져오기$/, checked:true })).toHaveCount(0);
        await review.getByRole("button", { name:"모두 선택", exact:true }).press("Enter");
        await expect(review.getByRole("checkbox", { name:/가져오기$/, checked:true })).toHaveCount(5);
      }
      await review.getByRole("button", { name:"1단계 점 업무 2 자료", exact:true }).press("Enter");
      await review.getByLabel("1단계 점 업무 2 새 파일", { exact:true }).setInputFiles(material);
      await expect(review).toContainText(material.name);
      await takeQuote.press("Space");
      await takeReport.press("Space");
      await expect(input("1단계 점 업무 2 이름")).toBeDisabled();
      await expect(review).toContainText("점 업무 3/5개");
      await expect(review.locator(".fr-feedback")).not.toContainText(/자료 등록 필요|새 파일/);
      await expect(input("1단계 점 업무 3 이름")).toHaveValue(ledger.title);
      await expect(copy).toBeEnabled();
      await input("새 업무명").fill(finalName);
      await expect(review.getByRole("heading", { name: finalName, exact: true })).toBeVisible();
      await stage.fill(changed.stage);
      await dot.fill(" ");
      await expect(copy).toBeDisabled();
      await expect(edit).toBeDisabled();
      await dot.fill(changed.dot);
      await expect(dot).toBeFocused();
      const row = (name: string) => review.locator(".favorite-row").filter({ has: page.getByRole("textbox", { name, exact: true }) });
      await expect(row("1단계 이름")).toContainText(changed.stage);
      await expect(row("1단계 점 업무 1 이름")).toContainText(changed.dot);
      await expect(row("2단계 점 업무 1 이름")).toContainText("기존과 동일");
      const changedMode = review.getByRole("button", { name: "새 사본 구성 변경", exact: true });
      await expect(changedMode).toHaveAttribute("aria-pressed", "true");
      await review.getByRole("button", { name: "원본 구성 그대로 복사", exact: true }).press("Enter");
      await expect(dot).toHaveValue(budget.title);
      await expect(dot).toBeDisabled();
      await expect(review).toContainText("보류한 초안");
      await expect(takeQuote).toBeChecked();
      await expect(takeReport).toBeChecked();
      await expect(review).toContainText("점 업무 5개");
      await changedMode.press("Enter");
      await expect(dot).toHaveValue(changed.dot);
      await expect(takeQuote).not.toBeChecked();
      await expect(takeReport).not.toBeChecked();
      await expect(review).toContainText("점 업무 3/5개");
      await review.getByRole("button", { name: "변경만 보기" }).press("Enter");
      await expect(takeQuote).toBeVisible();
      await expect(input("2단계 점 업무 1 이름")).toBeHidden();
      await review.getByRole("button", { name: "전체 보기" }).press("Enter");
      await expect(input("2단계 점 업무 1 이름")).toHaveValue(proof.title);
      await review.getByRole("button", { name: "1단계 점 업무 1 자료", exact: true }).press("Enter");
      const hint = input("1단계 점 업무 1 자료 안내");
      await expect(hint).toHaveValue(budget.evidenceHint);
      await hint.fill(changed.hint);
      const required = review.getByLabel("1단계 점 업무 1 자료 등록 필요", { exact: true });
      await required.press("Space");
      await expect(required).toBeChecked();
      if (dailyMaterials) {
        const options = review.getByRole("group",{name:"1단계 점 업무 1 자료 등록 설정",exact:true});
        const frequency = options.getByRole("combobox",{name:"등록 횟수",exact:true});
        const recipient = options.getByRole("combobox",{name:"등록 담당 · 알림",exact:true});
        await expect(frequency).toHaveValue("once");
        await expect(recipient).toHaveValue("assignee");
        await frequency.selectOption("date");
        await recipient.selectOption("owner");
        await expect(options).toContainText("일정·매일 반복");
        await expect(row("1단계 점 업무 1 이름").locator(".fr-out")).toContainText("날짜별 · 업무 담당자");
        await required.press("Space");
        await expect(options).toHaveCount(0);
        await expect(review.locator(".fr-feedback")).not.toContainText("자료 등록 필요");
        await required.press("Space");
        await expect(frequency).toHaveValue("date");
        await expect(recipient).toHaveValue("owner");
        await review.getByRole("button",{name:"원본 구성 그대로 복사",exact:true}).press("Enter");
        await expect(options).toHaveCount(0);
        await changedMode.press("Enter");
        await expect(frequency).toHaveValue("date");
        await expect(recipient).toHaveValue("owner");
        await options.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
        expect(await options.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
        await expect(recipient).toBeInViewport();
      }
      await expect(review.locator(".fr-feedback")).toContainText("자료 등록 필요 1건");
      await expect(hint).toHaveValue(changed.hint);
      expect(await review.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: info.outputPath("compare.png") });
      expect(copies).toHaveLength(0);
      if (path === "compare-edit") {
        await edit.press("Enter");
        const editor = page.getByRole("dialog", { name: "새 업무", exact: true });
        await expect(editor).toContainText("점 업무 3개");
        await expect(editor).not.toContainText(material.name);
        await expect(editor.getByRole("textbox", { name: "업무 명", exact: true })).toHaveValue(finalName);
        await editor.getByRole("button", { name: "저장", exact: true }).click();
      } else await copy.press("Enter");
    } else {
      await fan.getByRole("button", { name: /에 복사$/ }).click();
      const review = page.getByRole("dialog", { name: "업무 등록 확인", exact: true });
      await expect(review).toContainText(finalName);
      await page.screenshot({path:info.outputPath("mobile.png")});
      expect(await review.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect(copies).toHaveLength(0);
      await review.getByRole("button", { name: "새 업무 바로 등록", exact: true }).click();
    }
    await expect(page.getByRole("region", { name: "복사한 업무" })).toBeVisible();
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ op: "create", mode: "new", sourceCaseId: null,
      task: { title: finalName, assigneeId: ids.staff, visibility: "private", dueOn: today, calendar: { recurring: false } } });
    if (compare) {
      const steps = copies[0].steps;
      expect(steps.map(step => step.key)).toEqual(["prepare", "run", "evidence"]);
      expect(steps.map(step => step.title)).toEqual([changed.stage, "진행", "결과"]);
      expect(steps[0].subtasks).toEqual([{ ...budget, title: changed.dot, done: false,
        evidenceHint: (dailyMaterials ? "[자료 등록 필요][날짜별][요청자] " : "[자료 등록 필요] ") + changed.hint }, { ...ledger, done: false }]);
      expect(steps[1].subtasks).toEqual([{ ...proof, done: false }]);
      expect(steps[2].subtasks ?? []).toEqual([]);
      expect(uploaded).toEqual([]);
      expect(JSON.stringify(copies[0])).not.toContain(material.name);
    } else expect(copies[0].steps[0].subtasks).toEqual([{ ...proof, done: false }]);
    expect(copies[0].steps[0]).not.toHaveProperty("note");
    expect(state.commands).toEqual([]);
    expect(state.cases.get(activeId)).toEqual(original);
    expect(state.cases.get(copyId)?.title).toBe(finalName);
  });
}

test("좁은 화면에서도 원본 수정과 새 등록을 구분하고 변경을 취소할 수 있다", async ({page}, info) => {
  await page.setViewportSize({width:320, height:720});
  const today = seoulToday();
  const source = {...seedCase(false), title, dueOn:today};
  const { commands } = await scenario(page,"staff",[source], {
    calendarOverrides: new Map([[activeId, {assignedAt:today+"T08:00:00+09:00", assignedByMe:true,
      calendar:{...defaultSharedDutyCalendar, importance:"high" as const}}]]),
  });
  const rail=page.getByRole("complementary",{name:"자주 쓰는 업무",exact:true});
  const expand=rail.getByRole("button",{name:"자주 쓰는 업무",exact:true});
  if(await expand.getAttribute("aria-expanded")==="false") await expand.click();
  const item=rail.locator('[data-calendar-quick-task="task:'+activeId+'"]');
  await item.evaluate(el=>el.scrollIntoView({block:"center", behavior:"instant"}));
  await item.click();
  await rail.getByRole("button",{name:"업무 상세",exact:true}).click();
  const detail=page.getByRole("dialog",{name:title,exact:true});
  await expect(detail.getByRole("button",{name:"새 업무로 등록",exact:true})).toBeInViewport();
  expect(await detail.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath("mobile-original.png")});
  await detail.getByRole("button",{name:"원본 수정",exact:true}).click();
  const editor=page.getByRole("dialog",{name:"업무 수정",exact:true});
  await expect(editor.getByRole("button",{name:"원본 저장",exact:true})).toBeVisible();
  await editor.getByRole("textbox",{name:"업무 명",exact:true}).fill("저장하지 않을 변경");
  await editor.getByRole("button",{name:"닫기",exact:true}).click();
  await expect(page.getByRole("button",{name:"원본 저장하고 닫기",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"저장 없이 닫기",exact:true}).click();
  await expect(detail).toBeVisible();
  await detail.getByRole("button",{name:"새 업무로 등록",exact:true}).click();
  await page.getByRole("dialog", { name:"업무 등록 확인", exact:true })
    .getByRole("button", { name:"상세 설정 후 새 업무 등록", exact:true }).click();
  const fresh=page.getByRole("dialog",{name:"새 업무",exact:true});
  await expect(fresh.getByRole("textbox",{name:"업무 명",exact:true})).toHaveValue(title+" (1)");
  expect(await fresh.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  expect(commands).toEqual([]);
});
