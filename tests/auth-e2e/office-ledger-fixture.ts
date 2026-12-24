import { randomUUID } from "node:crypto";
import { expect, type Page, type Route } from "@playwright/test";
import type { LedgerSave } from "../../src/office-ledger-api";
import type { LedgerKind, LedgerRecord, LedgerValues } from "../../src/office-ledger-model";
import { newOfficialDraft, type OfficialDraft } from "../../src/official-draft-model";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";

const views: Record<LedgerKind, string> = {
  official: "documents-correspondence", safety: "operations-safety", volunteer: "operations-volunteers",
};
type Command = { op: "list" } | { op: "history"; id: string } | ({ op: "save" } & LedgerSave);
const sample: Record<LedgerKind, LedgerValues> = {
  official: { title: "열람용 공문", number: "임시-1", direction: "수신", status: "접수", agency: "합성 기관" },
  safety: { title: "열람용 점검", facility: "교육관", place: "2층", status: "정상" },
  volunteer: { title: "열람용 봉사", code: "A01", place: "교육관", status: "배치 예정", planStart: "09:30", planEnd: "11:30" },
};
const normalize = (s: string) => s.replace(/\s/g, "").toUpperCase();
function duplicate(a: LedgerValues, b: LedgerValues) {
  return a.date.slice(0, 4) === b.date.slice(0, 4) &&
    (a.number && b.number && a.agency && b.agency && a.direction === b.direction && normalize(a.number) === normalize(b.number) && normalize(a.agency) === normalize(b.agency) ||
      !!a.receipt && normalize(a.receipt) === normalize(b.receipt ?? ""));
}
function overlap(a: LedgerValues, b: LedgerValues) {
  const code = (v: LedgerValues) => v.code.replace("-", "").toUpperCase();
  const checked = (v: LedgerValues) => v.status === "활동 확인" || v.status === "발급 기록";
  return code(a) === code(b) && a.date === b.date &&
    (checked(a) && checked(b) && a.start < b.end && b.start < a.end ||
      a.status === "배치 예정" && b.status === "배치 예정" && a.planStart < b.planEnd && b.planStart < a.planEnd);
}
function error(route: Route, code: string, status = 400) {
  return route.fulfill({ status, json: { code, message: "Synthetic private ledger diagnostic" } });
}

/** Shared synthetic transport for the ledger tab and its linked, read-only blank forms tab. */
export async function setupLedger(page: Page, kind: LedgerKind, role: "operator" | "staff" | "denied" = "operator") {
  const service = rolePageRouteService("staff");
  const canWrite = role === "operator", actor = canWrite ? "operator" : "staff";
  service.policies.set("staff", ["dashboard-staff", "documents-templates", ...Object.values(views)]);
  if (role === "denied") service.blockedPages.set("staff", Object.values(views));
  const context = page.context();
  const base = await service.attach(context);
  const data: Record<LedgerKind, LedgerRecord[]> = { official: [], safety: [], volunteer: [] };
  const records = data[kind], calls: string[] = [], commands: Command[] = [];
  const draftCalls: string[] = [];
  const history = new Map<string, LedgerRecord[]>();
  const receipts = new Map<string, { kind: LedgerKind; command: Command; saved: LedgerRecord }>();
  let denied = false, denyOnce = false, failOnce = false, loseOnce = false, staleOnce = false;
  function seed(values: LedgerValues, assigneeId: string | null = ids.staff) {
    const row = { id: randomUUID(), revision: 1, updatedAt: new Date().toISOString(), assigneeId,
      values: structuredClone(values), reason: "최초 등록" };
    records.unshift(row);
    history.set(row.id, [structuredClone(row)]);
    return row;
  }
  function concurrentEdit(id: string, patch: LedgerValues) {
    const i = records.findIndex(row => row.id === id);
    if (i < 0) throw Error("Missing synthetic record");
    const row = records[i];
    const next = { ...row, values: { ...row.values, ...patch }, updatedAt: new Date().toISOString(),
      revision: row.revision + 1, reason: "다른 담당자 정정" };
    records.splice(i, 1, next);
    history.get(id)!.unshift(structuredClone(next));
  }
  if (role === "staff") seed({ ...sample[kind], date: "2025-05-20", owner: "합성 담당자" });

  function allowed(route: Route, view: string) {
    const account = base.accounts.get(ids.staff);
    const token = route.request().headers().authorization?.split(".")[1];
    const current = token && JSON.parse(Buffer.from(token, "base64url").toString()).sub;
    return current === ids[actor] && !service.blockedPages.get(actor)?.includes(view) &&
      (canWrite || account?.status === "active" && account.permissions.documents.read && service.policies.get("staff")?.includes(view));
  }
  const issued: OfficialDraft = {
    id: randomUUID(), number: "행정팀2025-017", sequence: 17, revision: 3,
    updatedAt: "2025-10-01T01:30:00Z", createdBy: ids.operator,
    data: { ...newOfficialDraft("administration"), year: 2025, date: "2025-10-01", kind: "external",
      title: "합성 회신 기안", recipient: "다른 기관", body: "불러오지 않을 본문" },
  };
  await context.route("**/rest/v1/rpc/portal_official_draft_*", route => {
    const req = route.request();
    const name = new URL(req.url()).pathname.split("/").at(-1)!;
    draftCalls.push(name);
    if (!allowed(route, "approvals-compose") || name !== "portal_official_draft_read") return error(route, "42501", 403);
    expect(req.postDataJSON()).toEqual({ p_project_id: ids.project, p_expected_actor_id: ids[actor] });
    return route.fulfill({ json: {
      contractVersion: "official-draft-1", projectId: ids.project, canConfigure: false, counters: [],
      documents: [issued, { ...issued, id: randomUUID(), number: null, sequence: null,
        data: { ...issued.data, title: "미발급 기안" } }],
    } });
  });
  await context.route("**/rest/v1/rpc/portal_work_forms_v1", route => {
    const body = route.request().postDataJSON();
    if (!allowed(route, "documents-templates") || !["list","catalog"].includes(body.p_command?.op) ||
        body.p_project_id !== ids.project || body.p_expected_actor_id !== ids[actor]) return error(route, "42501", 403);
    return route.fulfill({ json: body.p_command.op==="catalog"?{items:[]}:{ canManage: canWrite, folders: [], files: [] } });
  });
  await context.route("**/rest/v1/rpc/portal_office_ledgers_v1", async route => {
    const req = route.request(), body = req.postDataJSON();
    const cmd: Command = body.p_command, book: LedgerKind = body.p_kind;
    expect(req.method()).toBe("POST");
    expect(body).toEqual({ p_project_id: ids.project, p_expected_actor_id: ids[actor], p_kind: book, p_command: cmd });
    expect(Object.hasOwn(views, book)).toBe(true);
    calls.push(cmd.op); commands.push(cmd);
    const ok = (json: unknown) => route.fulfill({ json });
    const deny = () => error(route, "42501", 403);
    const conflict = () => error(route, "40001", 409);
    if (denied || denyOnce || !allowed(route, views[book])) { denyOnce = false; return deny(); }
    const rows = data[book];
    if (cmd.op === "list") return ok({
      canWrite, records: rows.filter(row => canWrite || row.assigneeId === ids[actor]),
      assignees: canWrite ? [{ id: ids.staff, name: "합성 담당자" }] : [],
    });
    if (!canWrite) return deny();
    const old = rows.find(row => row.id === cmd.id);
    if (cmd.op === "history") return old ? ok({ records: history.get(old.id) }) : deny();
    if (cmd.op !== "save" || !cmd.id || !cmd.requestId) return error(route, "22023");
    if (failOnce) { failOnce = false; return error(route, "unavailable", 503); }
    if (staleOnce) { staleOnce = false; return conflict(); }
    const receipt = receipts.get(cmd.requestId);
    if (receipt) {
      expect(receipt.kind).toBe(book);
      expect(receipt.command).toEqual(cmd);
      return ok(receipt.saved);
    }
    if (cmd.assigneeId !== null && cmd.assigneeId !== ids.staff) return deny();
    if ((old?.revision ?? 0) !== cmd.expectedRevision) return conflict();
    if (book === "official" && rows.some(row => row !== old && duplicate(row.values, cmd.values))) return error(route, "23505", 409);
    if (book === "volunteer" && rows.some(row => row !== old && overlap(row.values, cmd.values))) return error(route, "23P01", 409);
    const saved = {
      id: cmd.id, assigneeId: cmd.assigneeId, reason: cmd.reason, revision: cmd.expectedRevision + 1,
      values: cmd.values, updatedAt: new Date().toISOString(),
    };
    if (old) rows.splice(rows.indexOf(old), 1);
    rows.unshift(saved);
    history.set(saved.id, [structuredClone(saved), ...(history.get(saved.id) ?? [])]);
    receipts.set(cmd.requestId, { command: cmd, kind: book, saved: structuredClone(saved) });
    if (loseOnce) { loseOnce = false; return error(route, "unavailable", 503); }
    return ok(saved);
  });
  await loginAccessActor(page, actor);
  await page.goto("/?view=" + views[kind]);
  return {
    service, base, calls, commands, draftCalls, records, seed, concurrentEdit,
    failNextSave() { failOnce = true; },
    loseNextReceipt() { loseOnce = true; },
    staleNext() { staleOnce = true; },
    denyNext() { denyOnce = true; },
    setDenied(value: boolean) { denied = value; },
  };
}
