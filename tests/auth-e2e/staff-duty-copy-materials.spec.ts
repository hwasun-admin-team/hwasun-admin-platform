import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { DutyOriginal } from "../../src/shared-duty-attachment-api";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { defaultSharedDutyCalendar, type SharedDuty, type SharedDutyCommand } from "../../src/shared-staff-duty-api";
import { staffDutyView } from "../../src/staff-duty-access";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { pdfFormFixture } from "../document-support/files";
import { scenario, staffName } from "./staff-workflow-fixture";

for (const include of [false, true]) test("favorite material " + (include
  ? "copies only the selected memo and PDF to the new DOT"
  : "stays on the original DOT when nothing is selected"), async ({ page }) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  const today = seoulToday(), targetDay = today.slice(0, 8) + (today.endsWith("08") ? "09" : "08");
  const memo = "지난 수업 준비물 메모";
  const original: SharedDuty = {
    id: "98000000-0000-4000-8000-000000000461", title: "합성 강의 준비", dueOn: today,
    assignedAt: today + "T09:00:00+09:00", assigneeId: ids.staff, assigneeName: staffName, assignedByName: staffName,
    assignedByMe: true, revision: 1, visibility: "private", completedAt: null, completedByName: null, structure: null,
    calendar: { ...defaultSharedDutyCalendar, importance: "low" }, metadata: { ...emptyDutyMetadata, memo },
  };
  const newId = "98000000-0000-4000-8000-000000000462";
  const bytes = pdfFormFixture("SYNTHETIC_FAVORITE_MATERIAL");
  const file: DutyOriginal = {
    id: "98000000-0000-4000-8000-000000000463", name: "강의 준비물.pdf", mime: "application/pdf",
    size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), uploadedAt: original.assignedAt,
    canManageAccess: true, isResponseOriginal: false,
  };
  const reply = { ...file, id: "98000000-0000-4000-8000-000000000464", name: "이전 협조 답변.pdf", isResponseOriginal: true };
  const tasks = [original], commands: SharedDutyCommand[] = [];
  const transfers: string[] = [];
  let prepared: DutyOriginal | undefined, saved: DutyOriginal | undefined;
  const path = (duty: string, id: string) => [ids.project, duty, id].join("/");
  await scenario(page, "staff", []);
  const rpc = (name: string) => "**/rest/v1/rpc/portal_staff_duty_" + name + "_v1";
  await page.route(rpc("list"), route => route.fulfill({ json: {
    actorName: staffName, actorTeam: "교육팀", canManage: false, assignees: [], tasks,
  } }));
  await page.route(rpc("command"), route => {
    const command = route.request().postDataJSON().p_command as SharedDutyCommand;
    commands.push(command);
    if (command.op !== "create") throw new Error("Unexpected duty mutation");
    tasks.push({ ...original, id: newId, title: command.title, dueOn: command.dueOn, metadata: command.metadata });
    return route.fulfill({ json: { id: newId, revision: 1 } });
  });
  await page.route(rpc("originals"), route => {
    const { p_op: op, p_duty_id: duty, p_file: meta } = route.request().postDataJSON();
    if (op === "list") return route.fulfill({ json: duty === original.id ? [file, reply] : saved ? [saved] : [] });
    expect(duty).toBe(newId);
    transfers.push(op);
    if (op === "prepare") {
      expect(meta).toMatchObject({ name: file.name, size: file.size, mime: file.mime, sha256: file.sha256 });
      expect(meta.id).not.toBe(file.id);
      prepared = { ...meta, uploadedAt: original.assignedAt };
      return route.fulfill({ json: { path: path(duty, meta.id) } });
    }
    expect(op).toBe("commit");
    expect(meta.id).toBe(prepared?.id);
    saved = prepared;
    return route.fulfill({ json: saved });
  });
  await page.route("**/storage/v1/object/**hwasun-staff-duty/**", async route => {
    const request = route.request();
    const key = new URL(request.url()).pathname.split("/hwasun-staff-duty/")[1];
    transfers.push(request.method());
    if (request.method() === "GET") {
      expect(key).toBe(path(original.id, file.id));
      return route.fulfill({ body: bytes, contentType: file.mime });
    }
    expect(request.method()).toBe("POST");
    expect(key).toBe(path(newId, prepared!.id));
    const body = request.postDataBuffer()!;
    const type = request.headers()["content-type"];
    const form = type.includes("multipart") ? await new Response(new Uint8Array(body), { headers: { "content-type": type } }).formData() : null;
    const upload = form?.get("");
    expect(upload && typeof upload !== "string" ? Buffer.from(await upload.arrayBuffer()) : body).toEqual(bytes);
    return route.fulfill({ json: { Key: "hwasun-staff-duty/" + key } });
  });

  await page.goto("/?view=" + staffDutyView + "&calendarDate=" + today);
  const rail = page.getByRole("complementary", { name: "자주 쓰는 업무", exact: true });
  const source = rail.locator('.shared-calendar-quick-item[data-shape="dot"]').filter({ hasText: original.title });
  const target = page.locator('[data-shared-calendar-date="' + targetDay + '"]');
  await target.evaluate(node => node.scrollIntoView({ block: "center" }));
  await source.dragTo(target);
  const review = page.getByRole("dialog", { name: "업무 등록 확인", exact: true });
  await expect(review.locator("time")).toHaveAttribute("datetime", targetDay);
  await review.getByRole("button", { name: "상세 설정 후 새 업무 등록" }).click();
  const form = page.getByRole("dialog", { name: "새 업무", exact: true });
  await form.getByText("원본 메모·자료 선택", { exact: true }).click();
  const pick = form.getByRole("button", { name: "가져오기 · " + file.name });
  await expect(pick).toBeVisible();
  await expect(form.getByText(reply.name, { exact: true })).toHaveCount(0);
  expect(transfers).toEqual([]);
  if (include) {
    await form.getByRole("button", { name: "원본 메모 가져오기" }).click();
    await pick.click();
    await expect(form.getByRole("button", { name: "제외 · " + file.name })).toBeVisible();
  }
  expect(commands).toHaveLength(0);
  await form.getByRole("button", { name: "저장", exact: true }).click();
  await expect(form).toBeHidden();
  expect(commands).toHaveLength(1);
  expect(commands[0]).toMatchObject({ op: "create", title: original.title + " (1)", dueOn: targetDay, assigneeId: ids.staff, visibility: "private" });
  expect(tasks[1].metadata?.memo ?? "").toBe(include ? memo : "");
  expect(transfers).toEqual(include ? ["GET", "prepare", "POST", "commit"] : []);
});
