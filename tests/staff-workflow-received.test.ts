import { expect, it, vi } from "vitest";
import { SharedDutyError } from "../src/shared-staff-duty-api";
import { collectReceivedMaterials, rankReceivedMaterials, type ReceivedCandidate, type ReceivedResult } from "../src/staff-workflow-received";
import type { StaffWorkflowFile } from "../src/staff-workflow-files-api";
import type { StageHelpRequest } from "../src/staff-workflow-stage-help-api";

const actorId = "actor";
function file(id: string, overrides: Partial<StaffWorkflowFile> = {}): StaffWorkflowFile {
  return { id, caseId: "case", stepKey: "check", kind: "material", name: "합성 신청 명단.xlsx", mime: "application/octet-stream",
    size: 10, sha256: "a".repeat(64), uploadedAt: "2026-05-12", uploaderName: "합성 담당", ...overrides };
}
function reply(original: StaffWorkflowFile, overrides: Partial<StageHelpRequest> = {}): StageHelpRequest {
  return { id: "request", caseId: "case", caseTitle: "2026년 5월 견학", stepTitle: "신청 확인", stepKey: "check",
    senderId: actorId, recipientId: "supplier", recipientName: original.uploaderName, files: [original], canOpenCase: true,
    state: "answered", answeredAt: "2026-05-12", ...overrides } as StageHelpRequest;
}
const material = (file: StaffWorkflowFile) => ({ file, caseTitle: "견학", originalCaseTitle: "합성 견학",
  section: "행사·홍보", stepTitle: "예약", dotTitle: null });
function inputs(requests: StageHelpRequest[], originals: StaffWorkflowFile[]) {
  const download = vi.fn();
  const help = { inbox: async () => requests, isRequester: (row: StageHelpRequest) => row.senderId === actorId, download };
  const files = { searchMaterials: vi.fn(async ({ offset }: {offset: number}) =>
    ({ items: originals.slice(offset, offset + 30).map(material), hasMore: originals.length > offset + 30 })), download };
  const collect = (workflow?: unknown, onReplies?: (result: ReceivedResult) => void) => collectReceivedMaterials(help as unknown as Parameters<typeof collectReceivedMaterials>[0],
    files as unknown as Parameters<typeof collectReceivedMaterials>[1],
    workflow ? { actorId, workflow, onReplies } as NonNullable<Parameters<typeof collectReceivedMaterials>[2]> : undefined);
  return { files, collect, download };
}

it("collects metadata and prefers a direct reply to the same original, without matching filenames or asking for bytes", async () => {
  const originals = Array.from({ length: 65 }, (_, index) => file(String(index)));
  const { files, collect, download } = inputs([reply(originals[64])], originals);
  const { items, warning } = await collect();
  expect(warning).toBe("");
  expect(items).toHaveLength(65);
  expect(files.searchMaterials.mock.calls.map(([args]) => args.offset)).toEqual([0, 30, 60]);
  expect(items[0]).toMatchObject({ file: { id: "64" }, received: true, providerId: "supplier", source: "reply" });
  expect(items.filter(row => row.providerId)).toHaveLength(1);
  expect(download).not.toHaveBeenCalled();
});

it("shows replies without waiting for handoffs and only fetches older library pages on demand", async () => {
  const { files, collect } = inputs([reply(file("95"))], Array.from({ length: 103 }, (_, i) => file(String(i))));
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const onReplies = vi.fn();
  const pending = collect({ flow: async () => { await waiting; return { handoffs: [] }; } }, onReplies);
  await vi.waitFor(() => expect(onReplies).toHaveBeenCalledOnce());
  expect(onReplies.mock.calls[0][0].items).toMatchObject([{ providerId: "supplier", received: true }]);
  release();
  const initial = await pending;
  expect(initial.items).toHaveLength(91);
  expect(files.searchMaterials).toHaveBeenCalledTimes(3);
  const [later, again] = await Promise.all([initial.more!(), initial.more!()]);
  expect(later).toBe(again);
  expect(later.items).toHaveLength(103);
  expect(later.more).toBeUndefined();
  expect(later.items[0]).toMatchObject({ file: { id: "95" }, providerId: "supplier" });
  expect(files.searchMaterials).toHaveBeenCalledTimes(4);
});

it("keeps answered originals only from my own requests and omits inaccessible, recalled or incorrectly bound responses", async () => {
  const { collect } = inputs([
    reply(file("own"), { senderId: "other", recipientId: actorId }),
    reply(file("closed"), { canOpenCase: false }),
    reply(file("recalled"), { state: "requested", answeredAt: null }),
    reply(file("alias", { originalFileId: "original", originalCaseId: "source" })),
    reply(file("wrong", { stepKey: "other" })), reply(file("wrongDot", { dotKey: "other" })),
    reply(file("final", { kind: "final" })), reply(file("mine", { isResponseOriginal: false })),
    reply(file("ok"), { state: "resolved", sharedFiles: [file("shared")] }),
  ], []);
  expect((await collect()).items.map(item => item.file.id)).toEqual(["ok"]);
});

it("distinguishes received DOT replies and handoffs from available originals without inferring an uploader ID", async () => {
  const dot = file("submitted", { dotKey: "list", stageHelpShareable: false, isResponseOriginal: true });
  const own = file("notAnAnswer", { dotKey: "list", stageHelpShareable: false, isResponseOriginal: false });
  const handed = file("handed"), unavailable = file("missing");
  const { collect } = inputs([], [dot, own, handed]);
  const workflow = {
    dotPlans: { mine: async () => [{ caseId: "case", caseTitle: "견학", stepKey: "check", stepTitle: "신청", dotKey: "list",
      dotTitle: "신청 확인", requesterId: actorId, assigneeId: "replacement" }] },
    flow: async () => ({ handoffs: [{ recipientId: actorId, senderId: "sender", senderName: "합성 인계자", caseTitle: "견학",
      stepTitle: "마감", sentAt: "2026-05-13", files: [handed, unavailable] }] }),
  };
  const { items, warning } = await collect(workflow);
  expect(warning).toBe("");
  expect(items.map(item => [item.file.id, item.source, item.received])).toEqual([
    ["submitted", "dot", true], ["notAnAnswer", "library", false], ["handed", "handoff", true],
  ]);
  expect(items.some(item => item.providerId)).toBe(false);
  expect(items.at(-1)?.providerName).toBe("합성 인계자");
});

it("retains authorized results on partial failure but empties the list if an access check fails", async () => {
  const { files, collect } = inputs([reply(file("answer"))], Array.from({ length: 31 }, (_, index) => file(String(index))));
  const search = files.searchMaterials.getMockImplementation()!;
  files.searchMaterials.mockImplementation(async args => {
    if (args.offset) throw new Error("hidden technical details");
    return search(args);
  });
  const result = await collect();
  expect(result.items).toHaveLength(31);
  expect(result.warning).toContain("자료함");
  expect(result.warning).not.toContain("hidden");
  files.searchMaterials.mockRejectedValue(new SharedDutyError("access", "denied"));
  expect(await collect()).toEqual({ items: [], warning: expect.stringContaining("권한") });
});

it("explains stage and evidence matches across periods, sorts ties by receipt date and supports combined Korean initials", () => {
  const context = { title: "2027년 12월 견학", category: "event", query: "",
    step: { key: "prepare", title: "신청확인", requirement: "required" as const,
      subtasks: [{ key: "new", title: "학생 확인", important: true, done: false, evidenceHint: "신청명단" }] } };
  const recent: ReceivedCandidate = { file: file("recent"), stepTitle: "신청 확인", dotTitle: "학생 확인", help: reply(file("recent")),
    received: true, providerName: "합성 담당", receivedAt: "2026-05-12", caseTitle: "2026년 5월 견학" };
  const old = { ...recent, file: file("old"), receivedAt: "2025-10-12", caseTitle: "2025년 10월 견학" };
  const plain = { ...recent, file: file("plain"), help: undefined, received: false, receivedAt: "2026-10-12" };
  const other = { ...plain, file: file("other", { name: "기타.pdf" }), caseTitle: "다른 일", dotTitle: "", stepTitle: "결재" };
  const items = [other, old, plain, recent];
  const ranked = rankReceivedMaterials(items, context);
  expect(ranked.map(row => row.item.file.id)).toEqual(["recent", "old", "plain", "other"]);
  expect(ranked[0].reasons).toEqual(expect.arrayContaining(["내 요청에 받은 답변", "같은 업무명", "같은 단계명", "같은 점 업무명", "준비 자료와 일치"]));
  expect(ranked.at(-1)?.reasons).toEqual([]);
  expect(rankReceivedMaterials(items, { ...context, query: "ㅅㅊㅁㄷ ㄷㄷ 10월" }).map(row => row.item.file.id)).toEqual(["old"]);
  expect(rankReceivedMaterials(items, { ...context, query: "일치하지않음" })).toEqual([]);
  const personal = { ...recent, stepTitle: "정산", dotTitle: null, file: file("reply", { name: "일정.pdf" }) };
  expect(rankReceivedMaterials([plain, personal], context)[0].item).toBe(personal);
});
