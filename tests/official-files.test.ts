import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import {
  inspectOfficialFile, officialFileLimit, officialFiles, type OfficialFile, OfficialFileError,
} from "../src/official-files";

const projectId = randomUUID(), userId = randomUUID(), record = randomUUID(), id = randomUUID();
const body = "%PDF-1.7\n제목  연수 안내\n%%EOF";
const pdf = new File([body], "수신 공문.PDF", { type: "application/octet-stream" });
const csv = new File(["기관,담당\n공공기관,교육팀"], "붙임.csv");
const main: OfficialFile = {
  id, name: pdf.name, mime: "application/pdf", size: pdf.size, kind: "main",
  sha256: createHash("sha256").update(body).digest("hex"),
};
const path = projectId + "/" + id;
const row = { id, name: main.name, mime: main.mime, size: main.size, sha256: main.sha256, path };
const extraId = randomUUID();
const extra = { ...row, id: extraId, name: csv.name, mime: "text/csv", size: csv.size, path: projectId + "/" + extraId };

type Request = { p_expected_actor_id: string; p_project_id: string; p_kind: string; p_command: { op: string; fileId?: string } };
type Reply = { error: unknown; data: unknown; status?: number };
function ok(data: unknown): Reply { return { data, error: null }; }
function issue(code: string): Reply { return { data: null, error: { code, message: "private diagnostic" } }; }

function setup() {
  const scope = { projectId: String(projectId), userId: String(userId) };
  const active = vi.fn(() => true);
  const rpc = vi.fn(async (_name: string, { p_command: cmd }: Request) => {
    if (cmd.op === "listFiles") return ok({ files: [row, extra] });
    if (cmd.op === "prepareFile") return ok({ id: cmd.fileId, path: projectId + "/" + cmd.fileId });
    if (cmd.op === "cancelFile") return ok({ id: cmd.fileId });
    throw new Error("unexpected request");
  });
  const getUser = vi.fn(async () => ok({ user: { id: userId } }));
  const upload = vi.fn(async (key: string, _data: Blob, _options: object) => ok({ path: key }));
  const download = vi.fn(async () => ok(pdf));
  const remove = vi.fn(async () => ok([]));
  const from = vi.fn(() => ({ upload, download, remove }));
  const client = { rpc, auth: { getUser }, storage: { from } } as unknown as SupabaseClient;
  const api = officialFiles(client, scope, active);
  const commands = () => rpc.mock.calls.map(([, request]) => request.p_command);
  return { scope, active, rpc, getUser, upload, download, remove, from, api, commands };
}

it("본문 PDF와 붙임의 실제 형식을 검사하고 잘못된 파일은 계정·예약·저장 요청 전에 거절한다", async () => {
  const { api, rpc, from, getUser } = setup();
  await expect(inspectOfficialFile(pdf, "main")).resolves.toBeUndefined();
  await expect(inspectOfficialFile(csv, "attachment")).resolves.toBeUndefined();
  await expect(inspectOfficialFile(csv, "main")).rejects.toMatchObject({ code: "invalid" });
  for (const invalid of [
    new File([], "빈 파일.pdf"), new File(["가짜"], "서류.pdf"), new File([body], "잘못된.hwp"),
    new File([body], "본문.exe"), new File([body], "본문.constructor"), new File([body], "파일/본문.pdf"),
    new File([body], "..\\공문.pdf"), new File([body], "자료\u202E철.pdf"), new File([body], "가".repeat(200) + ".pdf"),
    { size: officialFileLimit + 1, name: pdf.name } as File,
    { size: 30, name: pdf.name, arrayBuffer: () => Promise.reject(Error("private path")) } as unknown as File,
  ]) await expect(api.prepare(record, invalid, "attachment", id)).rejects.toMatchObject({ code: "invalid" });
  await expect(api.prepare(record, csv, "main", id)).rejects.toMatchObject({ code: "invalid" });
  await expect(api.cancel(record, "bad-id")).rejects.toMatchObject({ code: "invalid" });
  await expect(api.list("bad-entry")).rejects.toMatchObject({ code: "invalid" });
  expect(rpc).not.toHaveBeenCalled();
  expect(getUser).not.toHaveBeenCalled();
  expect(from).not.toHaveBeenCalled();
});

it("선택한 기관의 공문에 예약한 원본을 변경 없이 비공개로 올리고 목록 순서대로 본문과 붙임을 구분한다", async () => {
  const { api, rpc, commands, upload, from, download } = setup();
  expect(await api.prepare(record, pdf, "main", id)).toEqual(main);
  const attachment = await api.prepare(record, csv, "attachment", extraId);
  expect(attachment).toMatchObject({ kind: "attachment", name: csv.name, id: extraId, mime: "text/csv" });
  expect(from).toHaveBeenCalledWith("hwasun-incoming-official");
  expect(upload).toHaveBeenCalledWith(path, expect.any(Blob), { contentType: main.mime, upsert: false, cacheControl: "0" });
  expect(await upload.mock.calls[0][1].text()).toEqual(body);
  expect(download).not.toHaveBeenCalled();
  expect(await api.list(record)).toEqual([main, { ...attachment, sha256: extra.sha256 }]);
  expect(commands()).toEqual([
    { op: "prepareFile", id: record, fileId: id, name: main.name, size: main.size, mime: main.mime, sha256: main.sha256 },
    { op: "prepareFile", id: record, fileId: extraId, name: csv.name, size: csv.size, mime: "text/csv", sha256: attachment.sha256 },
    { op: "listFiles", id: record },
  ]);
  for (const [name, args] of rpc.mock.calls) {
    expect(name).toBe("portal_office_ledgers_v1");
    expect(args).toMatchObject({ p_project_id: projectId, p_expected_actor_id: userId, p_kind: "official" });
  }
});

it("잘못된 저장 경로와 과도하거나 손상된 목록은 표시하거나 전송하지 않는다", async () => {
  const { api, rpc, from } = setup();
  for (const files of [
    [extra, row], [row, row], [{ ...row, path: randomUUID() + "/" + id }],
    [{ ...row, sha256: "wrong" }], [{ ...row, name: "../a.pdf" }], [{ ...row, size: 0 }],
    [{ ...row, mime: "image/png" }], [{ ...row, unexpected: true }],
    [row, ...Array.from({ length: 11 }, () => { const next = randomUUID(); return { ...row, id: next, path: projectId + "/" + next }; })],
    Array.from({ length: 3 }, () => { const next = randomUUID(); return { ...row, id: next, path: projectId + "/" + next, size: officialFileLimit }; }),
  ]) {
    rpc.mockResolvedValueOnce(ok({ files }));
    await expect(api.list(record)).rejects.toMatchObject({ code: "integrity" });
  }
  rpc.mockResolvedValueOnce(ok({ id, path: randomUUID() + "/" + id }));
  await expect(api.prepare(record, pdf, "main", id)).rejects.toMatchObject({ code: "integrity" });
  expect(from).not.toHaveBeenCalled();
});

it("중복 경로나 전송 응답 유실 때 덮어쓰지 않고 같은 식별자의 바이트를 검증한다", async () => {
  const { api, commands, upload, download, remove } = setup();
  upload.mockResolvedValueOnce(issue("409")).mockRejectedValueOnce(Error("network"));
  for (let n = 0; n < 2; n++) expect(await api.prepare(record, pdf, "main", id)).toEqual(main);
  expect(commands()[0]).toEqual(commands()[1]);
  expect(download).toHaveBeenCalledTimes(2);
  expect(download).toHaveBeenCalledWith(path, {}, { cache: "no-store" });
  upload.mockResolvedValueOnce(issue("409"));
  download.mockResolvedValueOnce(ok(new Blob([body.replace("안내", "변경")])));
  await expect(api.prepare(record, pdf, "main", id)).rejects.toMatchObject({ code: "integrity" });
  expect(remove).not.toHaveBeenCalled();
});

it("취소 응답을 확인한 예약만 정리하며 응답 유실이나 첨부 확정 후에는 삭제하지 않는다", async () => {
  const { api, rpc, commands, remove } = setup();
  rpc.mockResolvedValueOnce(issue("42501")).mockRejectedValueOnce(Error("lost")).mockResolvedValueOnce(ok({ id: extraId }));
  for (const code of ["denied", "failed", "integrity"]) await expect(api.cancel(record, id)).rejects.toMatchObject({ code });
  expect(remove).not.toHaveBeenCalled();
  remove.mockResolvedValueOnce(issue("503"));
  await expect(api.cancel(record, id)).rejects.toMatchObject({ code: "failed" });
  await api.cancel(record, id);
  expect(commands().every(command => command.fileId === id && command.op === "cancelFile")).toBe(true);
  expect(remove).toHaveBeenCalledWith([path]);
});

it("다운로드 전후의 공문 접근과 저장된 원본의 크기·해시를 모두 확인한다", async () => {
  const { api, commands, download, rpc } = setup();
  const result = await api.download(record, main);
  expect(result.name).toEqual(pdf.name);
  expect(result.type).toBe(main.mime);
  expect(await result.text()).toBe(body);
  expect(commands()).toEqual([{ op: "listFiles", id: record }, { op: "listFiles", id: record }]);
  for (const contents of ["", body.replace("안내", "가공"), body.replace("%PDF", "BBBB")]) {
    download.mockResolvedValueOnce(ok(new Blob([contents])));
    await expect(api.download(record, main)).rejects.toMatchObject({ code: "integrity" });
  }
  rpc.mockResolvedValueOnce(ok({ files: [row] })).mockResolvedValueOnce(ok({ files: [] }));
  await expect(api.download(record, main)).rejects.toMatchObject({ code: "denied" });
  const count = download.mock.calls.length;
  await expect(api.download(record, { ...main, sha256: "c".repeat(64) })).rejects.toMatchObject({ code: "stale" });
  await expect(api.download(record, { ...main, id: randomUUID() })).rejects.toMatchObject({ code: "denied" });
  expect(download.mock.calls.length).toBe(count);
});

it.each(["list", "reservation", "upload", "download", "cancel"] as const)("작업 중 권한이 바뀌면 %s 응답을 폐기한다", async step => {
  const { api, active, rpc, upload, download, remove, from } = setup();
  const revoked = (value: unknown) => { active.mockReturnValue(false); return ok(value); };
  let request;
  if (step === "download") {
    download.mockImplementationOnce(async () => revoked(pdf));
    request = api.download(record, main);
  } else if (step === "upload") {
    upload.mockImplementationOnce(async () => revoked({ path }));
    request = api.prepare(record, pdf, "main", id);
  } else if (step === "list") {
    rpc.mockImplementationOnce(async () => revoked({ files: [row] }));
    request = api.list(record);
  } else if (step === "cancel") {
    rpc.mockImplementationOnce(async () => revoked({ id }));
    request = api.cancel(record, id);
  } else {
    rpc.mockImplementationOnce(async () => revoked({ id, path }));
    request = api.prepare(record, pdf, "main", id);
  }
  await expect(request).rejects.toMatchObject({ code: "denied" });
  if (step !== "download" && step !== "upload") expect(from).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
});

it("기관·계정 전환과 비활성 상태에서 모든 동작을 차단한다", async () => {
  for (const change of ["userId", "projectId", "inactive"] as const) {
    const { api, scope, active, rpc, from } = setup();
    if (change === "inactive") active.mockReturnValue(false);
    else scope[change] = randomUUID();
    await expect(api.prepare(record, pdf, "main", id)).rejects.toMatchObject({ code: "denied" });
    await expect(api.cancel(record, id)).rejects.toMatchObject({ code: "denied" });
    await expect(api.download(record, main)).rejects.toMatchObject({ code: "denied" });
    await expect(api.list(record)).rejects.toMatchObject({ code: "denied" });
    expect(rpc).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  }
  const { api, getUser, from } = setup();
  getUser.mockResolvedValue(ok({ user: { id: randomUUID() } }));
  await expect(api.cancel(record, id)).rejects.toMatchObject({ code: "denied" });
  await expect(api.download(record, main)).rejects.toMatchObject({ code: "denied" });
  await expect(api.prepare(record, pdf, "main", id)).rejects.toMatchObject({ code: "denied" });
  expect(from).not.toHaveBeenCalled();
});

it("서버·파일 원문이 포함될 수 있는 오류 내용을 노출하지 않는다", async () => {
  const { api, rpc, upload, download } = setup();
  for (const code of ["42501","22023","40001","PGRST301","503"]) {
    rpc.mockResolvedValueOnce(issue(code));
    const error = await api.list(record).catch(e => e);
    expect(error).toBeInstanceOf(OfficialFileError);
    expect(error.message).not.toContain("private diagnostic");
  }
  upload.mockResolvedValueOnce(issue("403"));
  await expect(api.prepare(record, pdf, "main", id)).rejects.toMatchObject({ code: "denied" });
  expect(download).not.toHaveBeenCalled();
});
