import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { strToU8, zipSync } from "fflate";
import { expect, it, vi } from "vitest";
import { workFormsApi, WorkFormsError, type WorkFile, type WorkFolder } from "../src/work-forms-api";

const userId = randomUUID(), projectId = randomUUID(), id = randomUUID();
const folder: WorkFolder = { id: randomUUID(), scope: "private", name: "개인 양식", revision: 3 };
const body = "%PDF-1.7\nsample";
const file = new File([body], "빈 양식.pdf", { type: "application/octet-stream" });
const saved: WorkFile = {
  id, folderId: folder.id, name: file.name, title: "교육 양식", path: projectId + "/" + id,
  mime: "application/pdf", size: file.size, sha256: createHash("sha256").update(body).digest("hex"),
  uploadedAt: "2026-12-16T00:00:00.123456+00:00", revision: 1,
};
const index = { canManage: false, folders: [folder], files: [saved] };
const prepared = { path: saved.path, file: null };
const ok = <T>(data: T) => ({ data, error: null });
const issue = (code: string) => ({ data: null, error: { code, message: "private diagnostic" } });
type Request = { p_project_id: string; p_expected_actor_id: string; p_command: { op: string } };
type Reply = { data: unknown; error: unknown };

function setup() {
  const scope = { userId, projectId }, active = vi.fn(() => true);
  const rpc = vi.fn(async (_name: string, { p_command: cmd }: Request): Promise<Reply> => {
    if (cmd.op === "list") return ok(index);
    if (cmd.op === "prepare") return ok(prepared);
    if (cmd.op === "commit") return ok(saved);
    return ok({ id });
  });
  const getUser = vi.fn(async () => ok({ user: { id: userId } }));
  const upload = vi.fn(async (_path: string, _file: Blob, _options: object): Promise<Reply> => ok({ path: saved.path }));
  const download = vi.fn(async (): Promise<Reply> => ok(file));
  const remove = vi.fn(async (): Promise<Reply> => ok([]));
  const from = vi.fn(() => ({ upload, download, remove }));
  const client = { rpc, auth: { getUser }, storage: { from } } as unknown as SupabaseClient;
  const api = workFormsApi(client, scope, active);
  const commands = () => rpc.mock.calls.map(([, args]) => args.p_command);
  return { api, scope, active, rpc, getUser, upload, download, remove, from, commands };
}

it("폴더·파일 명령은 현재 기관, 계정, 마지막으로 확인한 버전을 보내고 보관 시 원본을 지우지 않는다", async () => {
  const { api, rpc, commands, from } = setup();
  expect(await api.list()).toEqual(index);
  const shared = { ...folder, scope: "shared" };
  rpc.mockResolvedValueOnce(ok(shared));
  expect(await api.createFolder("  개인 양식 ", "shared", folder.id)).toEqual(shared);
  const renamed = { ...folder, name: "교직원", revision: 4 };
  rpc.mockResolvedValueOnce(ok(renamed));
  expect(await api.renameFolder(folder, "교직원")).toEqual(renamed);
  rpc.mockResolvedValueOnce(ok({ id: folder.id }));
  await api.deleteFolder(renamed);
  const updated = { ...saved, title: "출강 확인", revision: 2 };
  rpc.mockResolvedValueOnce(ok(updated));
  expect(await api.renameFile(saved, "출강 확인 ")).toEqual(updated);
  await api.archiveFile(updated);
  expect(commands()).toEqual([
    { op: "list" }, { op: "createFolder", name: folder.name, scope: "shared", id: folder.id },
    { op: "renameFolder", id: folder.id, name: "교직원", expectedRevision: 3 },
    { op: "deleteFolder", id: folder.id, expectedRevision: 4 },
    { op: "renameFile", id, title: "출강 확인", expectedRevision: 1 },
    { op: "archiveFile", id, expectedRevision: 2 },
  ]);
  for (const [name, args] of rpc.mock.calls) {
    expect(name).toBe("portal_work_forms_v1");
    expect(args).toMatchObject({ p_expected_actor_id: userId, p_project_id: projectId });
  }
  expect(from).not.toHaveBeenCalled();
});

it.each([
  ["42501", "denied"], ["PGRST301", "denied"], ["40001", "stale"], ["22023", "invalid"],
  ["23505", "duplicate"], ["23503", "nonempty"], ["55000", "pending"], ["unexpected", "failed"],
])("업무 오류 %s의 내부 세부 내용을 공개하지 않는다", async (code, expected) => {
  const { api, rpc } = setup();
  rpc.mockResolvedValueOnce(issue(code));
  const error = await api.list().catch(error => error);
  expect(error).toBeInstanceOf(WorkFormsError);
  expect(error.code).toBe(expected);
  expect(error.message).toMatch(/[가-힣]/);
  expect(error.message).not.toContain("private diagnostic");
});

it("계정과 기관이 바뀌면 요청을 중단하고 뒤늦게 받은 결과도 폐기한다", async () => {
  const { api, scope, rpc, active } = setup();
  rpc.mockImplementationOnce(async () => { active.mockReturnValue(false); return ok(index); });
  await expect(api.list()).rejects.toMatchObject({ code: "denied" });
  active.mockReturnValue(true);
  scope.projectId = randomUUID();
  await expect(api.deleteFolder(folder)).rejects.toMatchObject({ code: "denied" });
  expect(rpc).toHaveBeenCalledTimes(1);
});

it("다른 기관 경로, 중복 또는 고아 파일, 예상 밖의 권한 응답을 거절한다", async () => {
  const { api, rpc } = setup();
  for (const patch of [
    { files: [{ ...saved, path: randomUUID() + "/" + id }] }, { files: [saved, saved] },
    { folders: [] }, { folders: [folder, folder] }, { canManage: "true" },
    { files: [{ ...saved, name: "../abc.pdf" }] }, { files: [{ ...saved, sha256: "bad" }] },
  ]) {
    rpc.mockResolvedValueOnce(ok({ ...index, ...patch }));
    await expect(api.list()).rejects.toMatchObject({ code: "integrity" });
  }
});

it("지원하지 않는 형식·빈 파일·크기 초과·경로·잘못된 이름은 전송 전 거절한다", async () => {
  const { api, rpc } = setup();
  for (const bad of [
    new File([], "빈 양식.pdf"), new File([body], "양식.doc"), new File([body], "자료.hwpx"),
    new File([body], "경로/자료.pdf"), new File([body], "잘못\u202e된.pdf"),
    { name: "큰 양식.pdf", size: 20 * 1024 * 1024 + 1 } as File,
    { name: "읽기 오류.pdf", size: 1, arrayBuffer: async () => { throw Error("private path"); } } as unknown as File,
  ]) await expect(api.upload(folder, bad, "문서", id)).rejects.toMatchObject({ code: "invalid" });
  await expect(api.createFolder(" ", "private", folder.id)).rejects.toMatchObject({ code: "invalid" });
  await expect(api.renameFolder(folder, "가".repeat(61))).rejects.toMatchObject({ code: "invalid" });
  await expect(api.renameFile(saved, "가".repeat(121))).rejects.toMatchObject({ code: "invalid" });
  await expect(api.cancel("wrong-id")).rejects.toMatchObject({ code: "invalid" });
  expect(rpc).not.toHaveBeenCalled();
});

it("파일의 실제 형식과 SHA-256을 확인하고 예약된 경로에 덮어쓰기 없이 올린다", async () => {
  const { api, commands, from, upload } = setup();
  expect(await api.upload(folder, file, " 교육 양식 ", id)).toEqual(saved);
  expect(commands()).toEqual([
    { op: "prepare", id, folderId: folder.id, title: saved.title, name: file.name, size: file.size, sha256: saved.sha256, mime: "application/pdf" },
    { op: "commit", id },
  ]);
  expect(from).toHaveBeenCalledWith("hwasun-work-forms");
  expect(upload).toHaveBeenCalledWith(saved.path, expect.any(Blob), { contentType: saved.mime, upsert: false, cacheControl: "0" });
  expect(await upload.mock.calls[0][1].text()).toBe(body);
});

it("HWP·HWPX·XLSX 합성 원본을 검사하고 확장자만 바꾼 파일은 거절한다", async () => {
  const { api, rpc, commands } = setup();
  const hwp = Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
  const xml = strToU8("<sample/>");
  const hwpx = zipSync({ "Contents/header.xml": xml, "Contents/section0.xml": xml });
  const xlsx = zipSync({ "[Content_Types].xml": xml, "xl/workbook.xml": xml, "xl/worksheets/sheet1.xml": xml });
  for (const [ext, data, mime] of [
    ["hwp", hwp, "application/x-hwp"], ["hwpx", hwpx, "application/vnd.hancom.hwpx"],
    ["xlsx", xlsx, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ] as const) {
    const item = new File([new Uint8Array(data)], "양식." + ext);
    rpc.mockResolvedValueOnce(issue("42501"));
    await expect(api.upload(folder, item, "자료", id)).rejects.toMatchObject({ code: "denied" });
    expect(commands().at(-1)).toMatchObject({ op: "prepare", mime, name: item.name });
  }
  await expect(api.upload(folder, new File([new Uint8Array(hwpx)], "양식.xlsx"), "자료", id)).rejects.toMatchObject({ code: "invalid" });
  expect(rpc).toHaveBeenCalledTimes(3);
});

it("예약된 경로와 실제 로그인 계정이 바뀌면 바이트 전송을 시작하지 않는다", async () => {
  const { api, rpc, getUser, upload } = setup();
  rpc.mockResolvedValueOnce(ok({ ...prepared, path: projectId + "/" + randomUUID() }));
  await expect(api.upload(folder, file, saved.title, id)).rejects.toMatchObject({ code: "integrity" });
  getUser.mockResolvedValueOnce(ok({ user: { id: randomUUID() } }));
  await expect(api.upload(folder, file, saved.title, id)).rejects.toMatchObject({ code: "denied" });
  getUser.mockRejectedValueOnce({ name: "AuthSessionMissingError" });
  await expect(api.upload(folder, file, saved.title, id)).rejects.toMatchObject({ code: "denied" });
  expect(upload).not.toHaveBeenCalled();
});

it("전송 응답이 유실되면 기존 원본을 검증하고 같은 요청으로 확정 및 재확인한다", async () => {
  const { api, rpc, upload, download, commands } = setup();
  upload.mockRejectedValueOnce(new Error("private diagnostic"));
  rpc.mockResolvedValueOnce(ok(prepared)).mockRejectedValueOnce(new Error("network"));
  expect(await api.upload(folder, file, saved.title, id)).toEqual(saved);
  expect(download).toHaveBeenCalledWith(saved.path, {}, { cache: "no-store" });
  expect(commands().slice(1)).toEqual([{ op: "commit", id }, { op: "commit", id }]);
  rpc.mockResolvedValueOnce(ok({ ...prepared, file: saved }));
  expect(await api.upload(folder, file, saved.title, id)).toEqual(saved);
  expect(upload).toHaveBeenCalledTimes(1);
});

it("저장소에 길이만 같은 다른 바이트가 있으면 확정하거나 자동 삭제하지 않는다", async () => {
  const { api, download, upload, commands, remove } = setup();
  upload.mockResolvedValueOnce(issue("409"));
  download.mockResolvedValueOnce(ok(new Blob([body.replace("sample", "alter!")])));
  await expect(api.upload(folder, file, saved.title, id)).rejects.toMatchObject({ code: "integrity" });
  expect(commands().map(cmd => cmd.op)).toEqual(["prepare"]);
  expect(remove).not.toHaveBeenCalled();
});

it("예약 응답이 유실된 뒤 취소할 때 목록 권한을 재확인하고 파일은 지우지 않는다", async () => {
  const { api, rpc, remove } = setup();
  rpc.mockResolvedValueOnce(issue("42501"));
  await api.cancel(randomUUID());
  rpc.mockResolvedValueOnce(issue("42501")).mockResolvedValueOnce(issue("42501"));
  await expect(api.cancel(id)).rejects.toMatchObject({ code:"denied" });
  expect(remove).not.toHaveBeenCalled();
});

it("서버가 미확정 파일 취소를 확인한 뒤에만 해당 경로를 정리한다", async () => {
  const { api, rpc, remove } = setup();
  rpc.mockResolvedValueOnce(issue("40001"));
  await expect(api.cancel(id)).rejects.toMatchObject({ code: "stale" });
  rpc.mockResolvedValueOnce(ok({ id: randomUUID() }));
  await expect(api.cancel(id)).rejects.toMatchObject({ code: "integrity" });
  expect(remove).not.toHaveBeenCalled();
  await api.cancel(id);
  expect(remove).toHaveBeenCalledWith([saved.path]);
});

it("파일 다운로드 전후에 접근 권한과 버전을 검증하고 MIME과 해시가 맞는 원본만 반환한다", async () => {
  const { api, rpc, download, commands } = setup();
  const blob = await api.download(saved);
  expect(await blob.text()).toBe(body);
  expect(blob.type).toBe(saved.mime);
  expect(download).toHaveBeenCalledWith(saved.path, {}, { cache: "no-store" });
  expect(commands()).toEqual([{ op: "list" }, { op: "list" }]);
  rpc.mockResolvedValueOnce(ok(index)).mockResolvedValueOnce(ok({ ...index, files: [] }));
  await expect(api.download(saved)).rejects.toMatchObject({ code: "denied" });
  await expect(api.download({ ...saved, revision: 2 })).rejects.toMatchObject({ code: "stale" });
  await expect(api.download({ ...saved, path: "other/file" })).rejects.toMatchObject({ code: "integrity" });
  expect(download).toHaveBeenCalledTimes(2);
});

it("파일 크기, 서명, SHA-256 중 하나라도 다르거나 도중 권한이 바뀌면 파일을 내주지 않는다", async () => {
  const { api, download, active } = setup();
  for (const bytes of [body + "a", body.replace("%PDF", "test"), body.replace("sample", "sample".toUpperCase())]) {
    download.mockResolvedValueOnce(ok(new Blob([bytes])));
    await expect(api.download(saved)).rejects.toMatchObject({ code: "integrity" });
  }
  download.mockImplementationOnce(async () => { active.mockReturnValue(false); return ok(file); });
  await expect(api.download(saved)).rejects.toMatchObject({ code: "denied" });
});
