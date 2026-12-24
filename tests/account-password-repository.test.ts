import { afterEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AccountPasswordError, SupabaseAccountPasswordRepository, type PasswordRequestContext } from "../src/account-password-repository";

const origin = "https://gbqmrsyjxdoyusfcjlna.supabase.co";
const key = "sb_publishable_synthetic-password-test";
const actorA = "b1000000-0000-4000-8000-000000000001";
const actorB = "b1000000-0000-4000-8000-000000000002";
const password = "SYNTHETIC-NEW-PASSWORD";
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const deferred = <T>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(r => resolve = r); return { promise, resolve }; };

function fixture() {
  let active = actorA;
  let selected = true;
  const session = () => ({ access_token: active === actorA ? "synthetic-token-a" : "synthetic-token-b", user: { id: active } });
  const getSession = vi.fn(async (): Promise<{ data: { session: ReturnType<typeof session> | null }; error: null }> => ({ data: { session: session() }, error: null }));
  const getUser = vi.fn(async (_token: string): Promise<{ data: { user: { id: string } | null }; error: { status: number } | null }> => ({ data: { user: { id: actorA } }, error: null }));
  const fetcher = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit): Promise<Response> => response({ id: actorA }));
  const client = { auth: { getSession, getUser } } as unknown as SupabaseClient;
  const repository = new SupabaseAccountPasswordRepository(client, origin, key, fetcher as typeof fetch);
  const controller = new AbortController();
  const context: PasswordRequestContext = { isCurrent: () => selected, signal: controller.signal };
  return { repository, client, getSession, getUser, fetcher, context, controller, setActor: (id: string) => active = id, invalidate: () => selected = false };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("binds a password write to the same freshly verified actor and its captured token", async () => {
  const f = fixture();
  await f.repository.change(actorA, { password, currentPassword: "old-6", nonce: "synthetic-code" }, f.context);
  expect(f.getUser).toHaveBeenCalledWith("synthetic-token-a");
  expect(f.getSession).toHaveBeenCalledTimes(3);
  expect(f.fetcher).toHaveBeenCalledTimes(1);
  const [url, init] = f.fetcher.mock.calls[0];
  expect(url).toBe(`${origin}/auth/v1/user`);
  expect(init).toMatchObject({ method: "PUT", credentials: "omit", redirect: "error", cache: "no-store", signal: f.context.signal });
  expect(init!.headers).toEqual({ apikey: key, Authorization: "Bearer synthetic-token-a", "Content-Type": "application/json" });
  expect(JSON.parse(init!.body as string)).toEqual({ password, current_password: "old-6", nonce: "synthetic-code" });
});

it("rejects a short new password before authentication or network access", async () => {
  const f = fixture();
  await expect(f.repository.change(actorA, { password: "short" }, f.context)).rejects.toMatchObject({ kind: "validation", uncertain: false });
  expect(f.getSession).not.toHaveBeenCalled();
  expect(f.fetcher).not.toHaveBeenCalled();
});

it("allows a six-character replacement without imposing its minimum on the current password", async () => {
  const f = fixture();
  await f.repository.change(actorA, { password: "six!6?", currentPassword: "old!" }, f.context);
  expect(JSON.parse(f.fetcher.mock.calls[0][1]!.body as string)).toEqual({ password: "six!6?", current_password: "old!" });
});

it("does not send a write for a missing or different account", async () => {
  const f = fixture();
  f.setActor(actorB);
  await expect(f.repository.change(actorA, { password }, f.context)).rejects.toMatchObject({ kind: "authentication", uncertain: false });
  expect(f.getUser).not.toHaveBeenCalled();
  expect(f.fetcher).not.toHaveBeenCalled();
  f.getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
  await expect(f.repository.change(actorA, { password }, f.context)).rejects.toMatchObject({ kind: "authentication" });
  expect(f.fetcher).not.toHaveBeenCalled();
});

it("rejects a locally claimed actor when fresh server verification identifies another user", async () => {
  const f = fixture();
  f.getUser.mockResolvedValueOnce({ data: { user: { id: actorB } }, error: null });
  await expect(f.repository.change(actorA, { password }, f.context)).rejects.toMatchObject({ kind: "authentication", uncertain: false });
  expect(f.fetcher).not.toHaveBeenCalled();
});

it("refuses a write when the account changes while verification is pending", async () => {
  const f = fixture(), gate = deferred<Awaited<ReturnType<typeof f.getUser>>>();
  f.getUser.mockImplementationOnce(() => gate.promise);
  const pending = f.repository.change(actorA, { password }, f.context);
  await vi.waitFor(() => expect(f.getUser).toHaveBeenCalledTimes(1));
  f.setActor(actorB);
  gate.resolve({ data: { user: { id: actorA } }, error: null });
  await expect(pending).rejects.toMatchObject({ kind: "authentication", uncertain: false });
  expect(f.fetcher).not.toHaveBeenCalled();
});

it("closes a stale view or aborted request before a write", async () => {
  const f = fixture();
  f.invalidate();
  await expect(f.repository.change(actorA, { password }, f.context)).rejects.toMatchObject({ code: "stale_request", uncertain: false });
  expect(f.getSession).not.toHaveBeenCalled();
  const second = fixture(); second.controller.abort();
  await expect(second.repository.change(actorA, { password }, second.context)).rejects.toMatchObject({ code: "stale_request", uncertain: false });
  expect(second.fetcher).not.toHaveBeenCalled();
});

it("never rebinds a pending write to another account and does not confirm success in that account", async () => {
  const f = fixture(), gate = deferred<Response>();
  f.fetcher.mockImplementationOnce(() => gate.promise);
  const pending = f.repository.change(actorA, { password }, f.context);
  await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalledTimes(1));
  f.setActor(actorB); // Auth event intentionally has not updated the UI callback yet.
  gate.resolve(response({ id: actorA }));
  await expect(pending).rejects.toMatchObject({ code: "stale_request", kind: "stale", uncertain: true });
  expect(f.fetcher.mock.calls[0][1]!.headers).toMatchObject({ Authorization: "Bearer synthetic-token-a" });
  expect(f.fetcher).toHaveBeenCalledTimes(1);
});

it("discards a late response when the originating view is disposed", async () => {
  const f = fixture(), gate = deferred<Response>();
  f.fetcher.mockImplementationOnce(() => gate.promise);
  const pending = f.repository.change(actorA, { password }, f.context);
  await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalledTimes(1));
  f.invalidate(); gate.resolve(response({ id: actorA }));
  await expect(pending).rejects.toMatchObject({ kind: "stale", uncertain: true });
});

it("snapshots submitted password fields before awaiting account verification", async () => {
  const f = fixture(), gate = deferred<Awaited<ReturnType<typeof f.getUser>>>();
  f.getUser.mockImplementationOnce(() => gate.promise);
  const input = { password, currentPassword: "synthetic-old", nonce: "synthetic-nonce" };
  const pending = f.repository.change(actorA, input, f.context);
  input.password = "changed after submit"; input.currentPassword = "changed-old"; input.nonce = "changed-nonce";
  gate.resolve({ data: { user: { id: actorA } }, error: null });
  await pending;
  expect(JSON.parse(f.fetcher.mock.calls[0][1]!.body as string)).toEqual({ password, current_password: "synthetic-old", nonce: "synthetic-nonce" });
});

it.each([
  ["current_password_required", "current_password"],
  ["current_password_invalid", "current_password"],
  ["reauthentication_needed", "reauthentication"],
  ["reauthentication_not_valid", "reauthentication"],
  ["otp_expired", "reauthentication"],
  ["same_password", "same_password"],
  ["weak_password", "weak_password"],
  ["over_email_send_rate_limit", "rate_limit"],
])("maps %s without exposing raw error content", async (code, kind) => {
  const f = fixture();
  f.fetcher.mockResolvedValueOnce(response({ code: 400, error_code: code, msg: `untrusted echo ${password}` }, 400));
  const error = await f.repository.change(actorA, { password }, f.context).then(() => { throw new Error("Expected a rejected synthetic request"); }, error => error as AccountPasswordError);
  expect(error).toMatchObject({ code, kind, uncertain: false });
  if (code === "weak_password") expect(error.message).toContain("6자 이상");
  expect(error.message).not.toContain(password);
  expect(f.fetcher).toHaveBeenCalledTimes(1);
});

it("treats network and server failures as uncertain without automatically retrying", async () => {
  const f = fixture();
  f.fetcher.mockRejectedValueOnce(new Error(`untrusted failure ${password}`));
  const error = await f.repository.change(actorA, { password }, f.context).then(() => { throw new Error("Expected a rejected synthetic request"); }, error => error as AccountPasswordError);
  expect(error).toMatchObject({ code: "result_unconfirmed", uncertain: true });
  expect(error.message).not.toContain(password);
  expect(f.fetcher).toHaveBeenCalledTimes(1);
  f.fetcher.mockResolvedValueOnce(response({ message: `echo ${password}` }, 503));
  await expect(f.repository.change(actorA, { password }, f.context)).rejects.toMatchObject({ uncertain: true });
  expect(f.fetcher).toHaveBeenCalledTimes(2);
});

it("does not claim success for malformed or mismatched successful responses", async () => {
  const f = fixture();
  f.fetcher.mockResolvedValueOnce(response({ id: actorB }));
  await expect(f.repository.change(actorA, { password }, f.context)).rejects.toMatchObject({ code: "result_unconfirmed", uncertain: true });
  f.fetcher.mockResolvedValueOnce(new Response("not-json", { status: 200 }));
  await expect(f.repository.change(actorA, { password }, f.context)).rejects.toMatchObject({ code: "result_unconfirmed", uncertain: true });
});

it("requests a reauthentication code only through its explicit GET action", async () => {
  const f = fixture();
  f.fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await f.repository.reauthenticate(actorA, f.context);
  expect(f.fetcher).toHaveBeenCalledTimes(1);
  expect(f.fetcher.mock.calls[0][0]).toBe(`${origin}/auth/v1/reauthenticate`);
  expect(f.fetcher.mock.calls[0][1]).toMatchObject({ method: "GET", headers: { Authorization: "Bearer synthetic-token-a", apikey: key } });
  expect(f.fetcher.mock.calls[0][1]!.body).toBeUndefined();
});

it("does not persist or log passwords, nonce codes, or bearer credentials", async () => {
  const f = fixture();
  const local = { setItem: vi.fn(), getItem: vi.fn() }, session = { setItem: vi.fn(), getItem: vi.fn() };
  vi.stubGlobal("localStorage", local); vi.stubGlobal("sessionStorage", session);
  const log = vi.spyOn(console, "log"), warn = vi.spyOn(console, "warn"), error = vi.spyOn(console, "error");
  await f.repository.change(actorA, { password, currentPassword: "synthetic-old", nonce: "synthetic-nonce" }, f.context);
  expect(local.setItem).not.toHaveBeenCalled(); expect(session.setItem).not.toHaveBeenCalled();
  expect(log).not.toHaveBeenCalled(); expect(warn).not.toHaveBeenCalled(); expect(error).not.toHaveBeenCalled();
});

it("refuses unapproved origins and non-publishable credentials", () => {
  const f = fixture();
  expect(() => new SupabaseAccountPasswordRepository(f.client, "https://unapproved.example.invalid", key)).toThrow(AccountPasswordError);
  expect(() => new SupabaseAccountPasswordRepository(f.client, origin, "sb_secret_synthetic")).toThrow(AccountPasswordError);
});
