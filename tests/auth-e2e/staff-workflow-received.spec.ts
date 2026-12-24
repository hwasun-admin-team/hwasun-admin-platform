import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import type { StageHelpRequest } from "../../src/staff-workflow-stage-help-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { applySetting, enterSetting } from "./staff-duty-editor-helper";
import { activeId, activeTitle, earlierId, earlierTitle, managerName, recordedAt,
  scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const original = { name: "합성 점검 명단.txt", mimeType: "text/plain", buffer: Buffer.from("합성 명단 1") };
const revision = { name: "합성 점검 명단 (수정본).txt", mimeType: "text/plain", buffer: Buffer.from("합성 명단 2") };
const digest = (file: typeof original) => createHash("sha256").update(file.buffer).digest("hex");
const file: StaffWorkflowFile = {
  id: "98000000-0000-4000-8000-000000000091", caseId: earlierId, stepKey: seedStep.key, kind: "material",
  name: original.name, mime: original.mimeType, size: original.buffer.length, sha256: digest(original),
  uploadedAt: recordedAt, uploaderName: managerName, isResponseOriginal: true,
};
const reply: StageHelpRequest = {
  id: "98000000-0000-4000-8000-000000000092", caseId: earlierId, caseTitle: earlierTitle,
  stepKey: seedStep.key, stepTitle: seedStep.title, senderId: ids.staff, senderName: staffName,
  recipientId: ids.operator, recipientName: managerName, material: "합성 점검 명단",
  state: "resolved", note: "지난 명단 요청", response: "명단 첨부", requestedAt: recordedAt,
  answeredAt: recordedAt, resolvedAt: recordedAt, resolverName: staffName, files: [file],
  canAnswer: false, canResolve: false, canOpenCase: true,
};

for (const width of [1149, 360]) {
  test(`received reply on ${width}px: preview, revise, link and confirm a request to its provider`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 360 ? 740 : 909 });
    const retry = width === 360;
    let providerAvailable = true;
    const links: unknown[] = [];
    const requests: { p_command: unknown; p_request_id: string }[] = [];
    const { commands, files } = await scenario(page, "staff", [seedCase(true)], {
      files: [{...file}], uploadFiles: [original, revision],
      async helpRpc(route, rpc) {
        const body = route.request().postDataJSON();
        if (rpc === "portal_staff_workflow_help_count_v1") return route.fulfill({ json: 0 });
        if (rpc === "portal_staff_workflow_help_v1") {
          const match = (!body.p_case_id || body.p_case_id === earlierId) && (!body.p_help_id || body.p_help_id === reply.id);
          return route.fulfill({ json: match ? [reply] : [] });
        }
        expect(rpc).toBe("portal_staff_workflow_help_command_v1");
        requests.push(body);
        if (retry && requests.length === 1) return route.fulfill({ status: 503, json: {code:"temporary", message:"retry"} });
        return route.fulfill({ json: { id: "98000000-0000-4000-8000-000000000093" } });
      },
    });
    await page.route("**/rest/v1/rpc/portal_staff_workflow_stage_references_v1", async route => {
      const body = route.request().postDataJSON();
      if (body.p_command.op === "list") return route.fallback();
      if (body.p_command.op === "provider") return route.fulfill({json:{provider:providerAvailable ? {id:ids.operator,name:managerName} : null}});
      links.push(body);
      return route.fulfill({ json: { items: [{ stepKey: "prepare", sourceTitle: earlierTitle, file }], canEdit: true } });
    });
    await page.getByRole("button", { name: "이 날짜에 업무 등록", exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "새 업무", exact: true });
    await drawer.getByLabel("업무 명", { exact: true }).fill(activeTitle);
    await enterSetting(drawer, "stages");
    await drawer.getByRole("button", { name: "새로 설계", exact: true }).click();
    const picker = drawer.getByRole("region", { name: "받은 자료 추천" });
    const browser = picker.locator("details.swr-browser");
    await expect(browser).not.toHaveAttribute("open", "");
    await browser.locator(":scope > summary").click();
    const card = picker.getByRole("article", { name: file.name + " · " + earlierTitle });
    await expect(card).toContainText("내 요청에 받은 답변");
    await expect(card).toContainText(managerName);
    const stage = picker.getByLabel("자료를 연결할 단계");
    await stage.selectOption("run");
    await card.getByRole("button", { name: "원본 보기·수정" }).click();
    const preview = page.getByRole("dialog", { name: "받은 자료 미리보기" });
    const editor = preview.getByRole("textbox", { name: "수정본 내용" });
    await expect(editor).toHaveValue(original.buffer.toString());
    expect(await preview.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await editor.fill(revision.buffer.toString());
    await preview.getByRole("button", { name: "수정본 적용" }).click();
    await expect(preview).toBeHidden();
    await expect(picker).toContainText(revision.name);
    await stage.selectOption("prepare");
    const diagram = picker.getByRole("group", {name:"단계별 연결 자료"});
    if (width === 1149) {
      const drop = drawer.locator('[data-stage-target="prepare"]').first();
      await card.locator(".swr-box").dragTo(drop);
      await expect(diagram.locator(".swr-edge")).toHaveCount(1);
      await card.locator(".swr-box").dragTo(drop);
      await expect(diagram.locator(".swr-edge")).toHaveCount(1);
      await diagram.locator(".swr-box").dragTo(diagram.locator(".swr-break"));
      await expect(diagram).toHaveCount(0);
    }
    await card.getByRole("button", { name: "이 단계에 연결" }).click();
    await browser.locator(":scope > summary").click();
    await diagram.getByRole("button", {name:/원본 보기/}).click();
    await expect(preview).toContainText(original.name);
    await preview.getByRole("button", {name:"닫기",exact:true}).click();
    await browser.locator(":scope > summary").click();
    await expect(card.getByRole("button", { name: "연결됨" })).toBeDisabled();
    await stage.selectOption("run");
    await card.getByRole("button", { name: "최신본 요청" }).click();
    const request = picker.getByRole("group", { name: "최신본 요청 작성" });
    await expect(request).toContainText(managerName);
    await expect(request.getByLabel("요청할 자료")).toHaveValue(reply.material!);
    const note = "이번 회차 점검 명단을 보내 주세요.";
    await request.getByLabel("요청 내용").fill(note);
    await expect(drawer.locator(".sw-step-route button").first()).toBeDisabled();
    await expect(stage).toBeDisabled();
    await request.getByRole("button", { name: "요청 담기" }).click();
    await expect(stage).toBeEnabled();
    await expect(picker).toContainText("이번 업무에 담은 자료 3건");
    expect(await drawer.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await applySetting(drawer);
    const save = drawer.getByRole("button", { name: "저장", exact: true });
    await save.click();
    const confirm = drawer.getByRole("group", { name: "최신본 요청 확인" });
    await expect(confirm).toContainText(note);
    await expect(confirm).toContainText(managerName);
    await confirm.getByRole("button", { name: "돌아가기" }).click();
    await expect(confirm).toBeHidden();
    expect([commands, links, requests, files]).toEqual([[], [], [], [file]]);
    if (!retry) {
      providerAvailable = false;
      await save.click();
      await confirm.getByRole("button", { name: "저장하고 요청 보내기" }).click();
      await expect(drawer.getByText(/열람 권한이나 제공자가 바뀌었습니다/)).toBeVisible();
      expect([commands, links, requests, files]).toEqual([[], [], [], [file]]);
      await expect(picker).toContainText("이번 업무에 담은 자료 3건");
      providerAvailable = true;
      await applySetting(drawer);
    }
    await save.click();
    await confirm.getByRole("button", { name: "저장하고 요청 보내기" }).click();
    if (retry) {
      const again = drawer.getByRole("button", { name: "남은 작업 다시 시도" });
      await expect(again).toBeVisible();
      expect(requests).toHaveLength(1);
      await again.click();
    }
    await expect(drawer).toBeHidden();
    expect(commands).toMatchObject([{ op: "create", mode: "new", task: { title: activeTitle } }]);
    expect(commands[0]).not.toHaveProperty("stageActions");
    expect(files).toHaveLength(2);
    expect(files[0]).toEqual(file);
    expect(files[1]).toMatchObject({ caseId: activeId, kind: "material", stepKey: "run",
      name: revision.name, sha256: digest(revision), uploaderName: staffName });
    expect(files[1].id).not.toBe(file.id);
    expect(links).toMatchObject([{ p_case_id: activeId, p_expected_actor_id: ids.staff, p_project_id: ids.project,
      p_command: { op: "link", files: [{ stepKey: "prepare", sourceCaseId: earlierId, fileId: file.id }] } }]);
    expect(requests).toHaveLength(retry ? 2 : 1);
    expect(requests[0].p_command).toEqual({ op: "request", caseId: activeId, stepKey: "run",
      recipientId: ids.operator, material: reply.material, note });
    expect(requests[0].p_request_id).toMatch(/^[0-9a-f-]{36}$/i);
    if (retry) expect(requests[1]).toEqual(requests[0]);
  });
}
