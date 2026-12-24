import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { mockDotReceipt } from "./dot-receipt.fixture";
import type { DotAdjustment } from "../../src/staff-dot-adjustments";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { dotAssignmentHref } from "../../src/workflow-dot-assignment-events";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, managerName, recordedAt, scenario, seedStep, staffName } from "./staff-workflow-fixture";

const peer = { id: ids.applicant, name: "동료 C", team: "교육팀" };
const original = {
  id: "a1000000-0000-4000-8000-000000000002", caseId: activeId, stepKey: seedStep.key, dotKey: "sample",
  name: "교육운영지원업무점검확인서_원본.txt", uploadedAt: recordedAt, uploaderName: managerName,
  kind: "material", size: 18, mime: "text/plain", sha256: "1".repeat(64),
};
const adjustment: DotAdjustment = {
  id: "a1000000-0000-4000-8000-000000000003", kind: "transfer", status: "pending", senderId: ids.operator,
  senderName: managerName, candidateId: peer.id, candidateName: peer.name, reviewerName: staffName,
  startOn: null, dueOn: null, message: "", reason: "접수 담당자가 바뀌었습니다.", createdAt: recordedAt,
  decidedAt: null, canReview: true,
};

async function start(page: Page, width: number, mode: "worker" | "reviewer" | "candidate", fields: {
  adjustment?: DotAdjustment; response?: string; sharedFiles?: typeof original[];
} = {}, withReceipt = false) {
  await page.setViewportSize({ width, height: 909 });
  const review = mode === "reviewer";
  const plan = {
    id: "a1000000-0000-4000-8000-000000000001", caseId: activeId, dutyId: activeId,
    caseTitle: "교육 운영", stepKey: seedStep.key, stepTitle: "진행", dotTitle: "교육 자료 목록 확인", dotKey: "sample",
    occurrenceOn: null, startOn: "2026-12-23", dueOn: "2026-12-24", requestedBy: review
      ? { id: ids.staff, name: staffName } : { id: ids.operator, name: managerName },
    requesterId: review ? ids.staff : ids.operator, requesterName: review ? staffName : managerName,
    assigneeId: review ? ids.operator : ids.staff, assigneeName: review ? managerName : staffName,
    note: "자료가 모두 준비되면 알려 주세요.", response: "", done: false,
    canManage: true, canWork: true, revision: 4,
    metadata: { ...emptyDutyMetadata, leadTeam: "교육팀", expenditure: false },
    files: [], sharedFiles: [original], ...fields,
  };
  const commands: Record<string, unknown>[] = [];
  await scenario(page, "staff", [], {
    dotPlanRpc: async (route, rpc) => {
      expect(rpc).toBe("portal_staff_workflow_dot_plans_v1");
      return route.fulfill({ json: { rows: route.request().postDataJSON().p_mode === "one" ? [plan] : [] } });
    },
  });
  await page.route("**/rest/v1/rpc/portal_staff_dot_adjustments_v1", async route => {
    const { p_command: cmd, p_expected_actor_id, p_request_id } = route.request().postDataJSON();
    if (cmd.op === "notices") return route.fulfill({ json: {rows: []} });
    expect(p_expected_actor_id).toBe(ids.staff);
    expect(cmd.id).toBe(plan.id);
    if (cmd.op === "candidates") return route.fulfill({ json: { rows: [peer] } });
    expect(p_request_id).toBeTruthy();
    expect(cmd.expectedRevision).toBe(plan.revision);
    commands.push(cmd);
    if (cmd.op === "replaceOffer") {
      expect(plan.adjustment?.status).toBe("offered");
      expect(cmd.adjustmentId).toBe(plan.adjustment?.id);
      plan.adjustment = {...plan.adjustment!,id:"a1000000-0000-4000-8000-000000000009",
        candidateId:cmd.candidateId,candidateName:peer.name,status:review?"offered":"pending",
        offeredAt:review?recordedAt:null,reason:cmd.reason};
    } else if (cmd.op === "propose") {
      plan.adjustment = { ...adjustment, senderId: ids.staff, senderName: staffName, reviewerName: managerName,
        kind: cmd.kind, reason: cmd.reason, candidateId: cmd.candidateId, candidateName: cmd.candidateId ? peer.name : null,
        startOn: cmd.startOn, dueOn: cmd.dueOn, canReview: false };
    } else {
      expect(cmd.op).toBe("decide");
      expect(cmd.adjustmentId).toBe(plan.adjustment?.id);
      const offered = cmd.action === "approve" && plan.adjustment?.kind === "transfer";
      plan.adjustment = { ...plan.adjustment!, canReview: offered, message: cmd.message,
        decidedAt: offered ? null : recordedAt, ...(offered && {offeredAt:recordedAt,offeredByName:staffName}),
        status: offered ? "offered" : cmd.action === "approve" ? "approved" : cmd.action === "decline" ? "declined" : "withdrawn" };
    }
    plan.revision++;
    return route.fulfill({ json: { id: plan.id } });
  });
  const receipt = withReceipt ? await mockDotReceipt(page, plan, ids.staff) : undefined;
  await page.goto("/" + dotAssignmentHref(plan.id));
  const dialog = page.getByRole("dialog", { name: "점 업무 상세", exact: true });
  const panel = dialog.getByRole("region", { name: "협조 조정" });
  const button = (name: string) => dialog.getByRole("button", {name, exact:true});
  await expect(dialog.getByRole("heading", { name: plan.dotTitle, exact:true })).toBeVisible();
  const shot = async (info: TestInfo, state: string) => {
    for (const view of [dialog, dialog.locator(".workflow-dot-detail"), ...(await panel.all())]) {
      expect(await view.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
    await dialog.screenshot({ path: info.outputPath(state + "-" + width + ".png") });
  };
  return { plan, commands, dialog, panel, button, shot, receipt };
}

for (const mode of ["reviewer","worker"] as const) {
  test(mode+" · 후보를 바꾸면 이전 제안을 닫고 새 동료가 수락하기 전까지 기존 담당을 유지한다",async({page},info)=>{
    const direct=mode==="reviewer";
    const senderId=direct?ids.operator:ids.staff;
    const {panel,button,commands,plan,shot}=await start(page,direct?1149:320,mode,{
      adjustment:{...adjustment,status:"offered",offeredAt:recordedAt,canReview:direct,
        senderId, senderName:direct?managerName:staffName, reviewerName:direct?staffName:managerName,
        candidateId:"a1000000-0000-4000-8000-000000000016",candidateName:"이전 후보"}
    });
    await button(direct?"다른 동료에게 제안":"다른 동료 추천").click();
    await panel.getByLabel("새 담당자 제안").selectOption(peer.id);
    await expect(panel).toContainText("이전 후보님에게 철회를 알립니다");
    const replace=button(direct?"철회 후 수락 요청":"철회 후 검토 요청");
    await expect(replace).toBeDisabled();
    if(direct) await panel.getByRole("checkbox").check();
    else await panel.getByLabel("요청 사유 (필수)").fill("출장 일정 중복");
    await replace.scrollIntoViewIfNeeded();
    await shot(info,"reoffer");
    await replace.click();
    await expect(panel).toContainText(direct?"동료 수락 대기":"검토 중");
    await expect(replace).toHaveCount(0);
    expect(commands).toEqual([{op:"replaceOffer",candidateId:peer.id,reason:direct?"":"출장 일정 중복",
      adjustmentId:adjustment.id,id:plan.id,expectedRevision:4}]);
    expect(plan.assigneeId).toBe(senderId);
  });
}

for (const width of [320, 1149]) {
  test("관리자인 수신자도 동료에게 즉시 넘기지 않고 원본 전달을 확인하고 요청·철회한다 " + width, async ({page}, info) => {
    const { panel, dialog, plan, commands, button, shot, receipt } = await start(page, width, "worker", {}, true);
    for (const name of ["일정 변경", "협조 배정 변경", "협조 배정 취소"]) await expect(button(name)).toHaveCount(0);
    await expect(button("해당 업무 완료")).toHaveAccessibleDescription(new RegExp(plan.dotTitle));
    await expect(button("어려움")).toBeVisible();
    await expect(dialog.locator(".dot-adjust-fallback")).toHaveCount(0);
    await shot(info, "recipient");
    await button("어려움").press("Enter");
    await expect.poll(() => receipt?.actions).toEqual(["beginDifficulty"]);
    const modal = page.getByRole("dialog", {name:"인계 요청",exact:true});
    const send = modal.getByRole("button", {name:"담당자 변경 요청 보내기"});
    await button("인계 요청").press("Enter");
    await expect(modal.getByRole("heading", {name:"인계 요청"})).toBeFocused();
    await modal.getByLabel("새 담당자 제안").selectOption(peer.id);
    await expect(modal).toContainText("동료가 수락할 때까지");
    await expect(modal).toContainText("수락 후 요청 내용과 원본 파일 1개");
    await expect(modal).toContainText(original.name);
    await expect(modal).toContainText(managerName);
    await expect(send).toBeDisabled();
    await modal.getByRole("button", {name:"담당 분야가 다릅니다."}).click();
    const reason = modal.getByLabel("요청 사유 (필수)");
    await expect(reason).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await expect(dialog).toBeVisible();
    // The drawer consumes the deep link on initial load. Open the same assignment again.
    if (width === 1149) await page.goto("/" + dotAssignmentHref(plan.id));
    await button("어려움").press("Enter");
    await button("인계 요청").press("Enter");
    await expect(reason).toHaveValue("담당 분야가 다릅니다.");
    await expect(modal.getByLabel("새 담당자 제안")).toHaveValue(peer.id);
    expect(await modal.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await modal.screenshot({path:info.outputPath("transfer-" + width + ".png")});
    expect(commands).toHaveLength(0);
    await send.click();
    await expect(modal).toHaveCount(0);
    await expect(panel).toContainText("검토 중");
    expect(commands[0]).toMatchObject({op:"propose",kind:"transfer",candidateId:peer.id,reason:"담당 분야가 다릅니다.",dueOn:null});
    expect(plan.assigneeId).toBe(ids.staff);
    await button("요청 철회").click();
    await button("철회 확인").click();
    await expect(panel).toContainText("철회");
    expect(commands[1]).toMatchObject({op:"decide",action:"withdraw"});
    expect(plan.assigneeId).toBe(ids.staff);
  });
}

test("알림의 인계·연장 바로가기는 내 진행 중 업무에서 입력창만 열고 자동 전송하지 않는다", async ({page}, info) => {
  const { dialog, button, commands, receipt, plan } = await start(page,320,"worker",{},true);
  await expect(dialog.locator(".dot-finish[data-receipt-working]")).toHaveCount(0);
  Object.assign(receipt!.row,{seenAt:recordedAt,decidedAt:recordedAt,decision:"working"});
  const url = "/" + dotAssignmentHref(plan.id) + "&dotAction=";
  for (const [action,title] of [["schedule","일정 연장 요청"], ["transfer","인계 요청"]]) {
    await page.goto(url + action);
    const popup = page.getByRole("dialog", {name:title,exact:true});
    await expect(popup).toBeVisible();
    await expect(page).not.toHaveURL(/dotAssignment=|dotAction=/);
    await popup.getByRole("button", {name:"닫기"}).click();
    await expect(dialog.locator(".dot-finish[data-receipt-working]")).toBeVisible();
    await expect(button("해당 업무 완료")).toHaveCSS("background-color","rgb(163, 71, 9)");
  }
  await dialog.screenshot({path:info.outputPath("receipt-working-dot.png")});
  await page.goto(url+"schedule&dotAction=transfer");
  await expect(dialog.locator(".dot-finish[data-receipt-working]")).toBeVisible();
  await expect(page.locator("dialog.dot-adjust-modal")).toHaveCount(0);
  receipt!.row.canRespond = false;
  await page.goto(url+"transfer");
  await expect(dialog.locator(".wr-panel")).toBeVisible();
  await expect(page.locator("dialog.dot-adjust-modal")).toHaveCount(0);
  await expect(dialog.locator(".dot-finish[data-receipt-working]")).toHaveCount(0);
  expect(commands).toEqual([]);
  expect(receipt!.actions).toEqual([]);
});

test("부채꼴에서 일정 연장 초안을 보존하고 회차가 바뀌면 다시 노출하지 않는다", async ({page}) => {
  const { button, commands, receipt, plan } = await start(page, 320, "worker", {}, true);
  await button("어려움").press("Enter");
  await button("일정 연장").press("Enter");
  const modal = page.getByRole("dialog", {name:"일정 연장 요청",exact:true});
  const end = modal.getByLabel("희망 종료일");
  const reason = modal.getByLabel("요청 사유 (필수)");
  await end.fill("2026-12-26");
  await reason.fill("자료 도착이 늦어졌습니다.");
  await modal.getByRole("button", {name:"닫기"}).click();
  await button("일정 연장").press("Enter");
  await expect(end).toHaveValue("2026-12-26");
  await expect(reason).toHaveValue("자료 도착이 늦어졌습니다.");
  await page.keyboard.press("Escape");
  receipt!.row.turnAt = "2026-12-23T03:00:00Z";
  await page.goto("/" + dotAssignmentHref(plan.id));
  await button("어려움").press("Enter");
  await button("일정 연장").press("Enter");
  await expect(end).toHaveValue("2026-12-24");
  await expect(reason).toHaveValue("");
  expect(commands).toHaveLength(0);
});

test("제출한 내용이 있으면 담당자 변경을 막고 일정 조정은 날짜 검증 후 제안만 한다", async ({page}) => {
  const { panel, button, plan, commands } = await start(page, 320, "worker", {response:"확인 중입니다."});
  await panel.getByText("일정·담당 조정", {exact:true}).click();
  await button("담당자 변경").click();
  const transfer = page.getByRole("dialog", {name:"인계 요청",exact:true});
  await expect(transfer).toContainText("회수한 뒤");
  await transfer.getByRole("button", {name:"닫기"}).click();
  await button("일정 조정").click();
  const modal = page.getByRole("dialog", {name:"일정 연장 요청",exact:true});
  await modal.getByRole("button", {name:"다른 일정과 겹칩니다."}).click();
  const send = modal.getByRole("button", {name:"일정 조정 요청 보내기"});
  await expect(send).toBeDisabled();
  await modal.getByLabel("희망 시작일").fill("2026-12-25");
  await expect(send).toBeDisabled();
  await modal.getByLabel("희망 종료일").fill("2026-12-26");
  await send.click();
  await expect(panel).toContainText("검토 중");
  expect(commands[0]).toMatchObject({op:"propose",kind:"schedule",candidateId:null,startOn:"2026-12-25",dueOn:"2026-12-26"});
  expect(plan.dueOn).toBe("2026-12-24");
  expect(plan.response).toBe("확인 중입니다.");
});

test("검토자가 전달할 파일을 확인해 승인해도 기존 담당자는 그대로이고 동료 수락 전까지 철회할 수 있다", async ({page}, info) => {
  const { panel, button, plan, commands, shot } = await start(page, 1149, "reviewer", {adjustment});
  for (const name of ["일정 변경", "협조 배정 변경", "협조 배정 취소", "승인 후 수락 요청", "반려하기"]) await expect(button(name)).toBeDisabled();
  await expect(panel).toContainText(original.name);
  await panel.getByRole("checkbox").check();
  await button("승인 후 수락 요청").scrollIntoViewIfNeeded();
  await shot(info, "review");
  await button("승인 후 수락 요청").click();
  await expect(panel).toContainText("동료 수락 대기");
  await expect(panel).toContainText(peer.name + "님이 수락할 때까지 " + managerName + "님이 계속 담당합니다.");
  await expect(button("승인 후 수락 요청")).toHaveCount(0);
  for (const name of ["일정 변경", "협조 배정 변경", "협조 배정 취소"]) await expect(button(name)).toBeDisabled();
  expect(commands[0]).toMatchObject({action:"approve"});
  expect(plan.assigneeId).toBe(ids.operator);
  await shot(info, "review-offered");
  await button("인계 요청 철회").click();
  await button("철회 확인").click();
  await expect(panel).toContainText("철회");
  await expect(button("협조 배정 변경")).toBeEnabled();
  expect(commands[1]).toMatchObject({action:"withdraw"});
  expect(plan.assigneeId).toBe(ids.operator);
});

test("동료 응답을 기다리는 기존 담당자는 제출 보류와 완료 안내를 확인하고 직접 철회할 수 있다", async ({page}, info) => {
  const { panel, button, plan, commands, shot } = await start(page, 320, "worker", {
    adjustment: {...adjustment,senderId:ids.staff,senderName:staffName,reviewerName:managerName,
      canReview:false,status:"offered",offeredAt:recordedAt,offeredByName:managerName,initiatedByReviewer:true,reason:""},
    response:"점검 자료를 첨부했습니다.",
  });
  await expect(panel).toContainText("요청자 " + managerName + "님의 인계 제안");
  await expect(panel).toContainText("수락이 보류되었습니다.");
  await expect(button("해당 업무 완료")).toBeEnabled();
  await expect(button("해당 업무 완료")).toHaveAccessibleDescription(/인계 요청이 종료됩니다/);
  await expect(button("담당자 변경")).toHaveCount(0);
  await button("인계 요청 철회").scrollIntoViewIfNeeded();
  await shot(info, "worker-offered");
  await button("인계 요청 철회").press("Enter");
  await button("철회 확인").press("Enter");
  await expect(panel).toContainText("철회");
  expect(plan.assigneeId).toBe(ids.staff);
  expect(commands[0]).toMatchObject({action:"withdraw"});
});

for (const mode of ["worker","reviewer"] as const) {
  test("거절 사유와 기존 담당을 확인한 뒤 다른 조정 요청이 가능하다 · " + mode, async ({page}, info) => {
    const review = mode === "reviewer";
    const reason = "같은 시간에 다른 일정이 있습니다.";
    const { panel, button, plan, shot } = await start(page, 320, mode, {
      adjustment:{...adjustment,status:"refused",canReview:false,offeredAt:recordedAt,
        senderId:review ? ids.operator : ids.staff,senderName:review ? managerName : staffName,
        reviewerName:review ? staffName : managerName,offeredByName:review ? staffName : managerName,
        decidedAt:recordedAt,declineReason:reason},
    });
    await expect(panel).toContainText("거절 사유 " + reason);
    await expect(panel).toContainText(plan.assigneeName + "님이 계속 담당합니다.");
    await expect(button("인계 요청 철회")).toHaveCount(0);
    if (!review) await panel.getByText("일정·담당 조정", {exact:true}).click();
    await expect(button(review ? "협조 배정 변경" : "담당자 변경")).toBeEnabled();
    await panel.scrollIntoViewIfNeeded();
    await shot(info, mode + "-refused");
  });
}

test("검토 도중 제출된 자료가 있으면 담당 변경을 차단하고 사유를 적어 반려한다", async ({page}) => {
  const { panel, button, commands } = await start(page, 320, "reviewer", {adjustment, response:"진행했습니다."});
  await expect(button("승인 후 수락 요청")).toBeDisabled();
  await expect(button("반려하기")).toBeDisabled();
  await panel.getByRole("textbox").fill("제출한 자료를 확인해 주세요.");
  await button("반려하기").click();
  await expect(panel).toContainText("반려");
  await expect(button("반려하기")).toHaveCount(0);
  expect(commands[0]).toMatchObject({action:"decline", message:"제출한 자료를 확인해 주세요."});
});

test("처리 어려움은 답변을 보낸 뒤에도 같은 일정과 담당자를 유지한다", async ({page}) => {
  const { panel, button, plan, commands } = await start(page, 1149, "reviewer", {
    adjustment: {...adjustment,kind:"help",candidateId:null,candidateName:null},
  });
  await expect(button("답변 보내기")).toBeDisabled();
  await panel.getByRole("textbox").fill("내부 게시판의 공지를 확인하세요.");
  await button("답변 보내기").click();
  await expect(panel).toContainText("답변 완료");
  expect(commands[0]).toMatchObject({action:"approve",message:"내부 게시판의 공지를 확인하세요."});
  expect(plan.assigneeId).toBe(ids.operator);
  expect(plan.dueOn).toBe("2026-12-24");
});

test("인계 받은 동료는 이전 담당자를 확인하고 사유와 검토 의견은 보지 않는다", async ({page}) => {
  const { panel } = await start(page, 320, "candidate", {
    adjustment:{...adjustment,status:"approved",senderId:peer.id,senderName:peer.name,candidateId:ids.staff,candidateName:staffName,
      decidedAt:recordedAt,canReview:false,message:"합성 비공개 검토 의견"},
  });
  await expect(panel).toContainText(peer.name);
  await expect(panel).not.toContainText(adjustment.reason);
  await expect(panel).not.toContainText("비공개");
});
