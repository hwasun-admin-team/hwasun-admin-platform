import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { SupabaseAccountPasswordRepository } from "../src/account-password-repository";
import { accountProfile } from "../src/account-profile";

function fixture() {
  const actor = "91000000-0000-4000-8000-000000000001";
  const user = { id: actor, email: "account@example.invalid", email_confirmed_at: "2026-01-01T00:00:00Z",
    user_metadata: { display_name: "기존" }, app_metadata: {}, aud: "authenticated", created_at: "2026-01-01T00:00:00Z" };
  const session = { user, access_token: "synthetic-fixture", refresh_token: "synthetic-refresh", expires_at: Math.floor(Date.now()/1000) + 3600 };
  const getSession = vi.fn(async () => ({ data: { session }, error: null }));
  const getUser = vi.fn(async () => ({ data: { user }, error: null }));
  const client = { auth: { getSession, getUser } } as unknown as SupabaseClient;
  const fetcher = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
    Response.json({ ...user, user_metadata: { display_name: "새 이름" } }));
  const repository = new SupabaseAccountPasswordRepository(client, "https://gbqmrsyjxdoyusfcjlna.supabase.co", "sb_publishable_test-only", fetcher);
  const context = { signal: new AbortController().signal, isCurrent: () => true };
  const profile = accountProfile(user);
  return { user, session, getSession, getUser, repository, fetcher, context, profile };
}

it("updates just the account display name with the freshly authenticated token", async () => {
  const f = fixture();
  const result = await f.repository.updateProfile(f.profile, "displayName", "새 이름", f.context);
  expect(result).toMatchObject({ displayName: "새 이름", emailVerified:true });
  expect(f.fetcher).toHaveBeenCalledTimes(1);
  const [url, init] = f.fetcher.mock.calls[0];
  expect(String(url)).toBe("https://gbqmrsyjxdoyusfcjlna.supabase.co/auth/v1/user");
  expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer synthetic-fixture");
  expect(JSON.parse(String(init?.body)).data).toEqual({ display_name: "새 이름" });
});

it("rejects a cross-account session, a stale draft, invalid address or invalid name without a write", async () => {
  const f = fixture();
  await expect(f.repository.updateProfile(f.profile, "email", "invalid", f.context)).rejects.toMatchObject({ kind: "validation" });
  await expect(f.repository.updateProfile(f.profile, "displayName", "\n", f.context)).rejects.toMatchObject({ kind: "validation" });
  await expect(f.repository.updateProfile({ ...f.profile, displayName: "old" }, "displayName", "새 이름", f.context)).rejects.toMatchObject({ code: "profile_changed" });
  f.getUser.mockResolvedValueOnce({ data: { user: { ...f.user, id: "other" } }, error: null });
  await expect(f.repository.updateProfile(f.profile, "displayName", "새 이름", f.context)).rejects.toMatchObject({ kind: "authentication" });
  expect(f.fetcher).not.toHaveBeenCalled();
});

it("never confirms a late write to a different actor", async () => {
  const f = fixture();
  f.fetcher.mockImplementationOnce(async () => {
    f.session.user = { ...f.user, id: "other" };
    return Response.json({ ...f.user, user_metadata: { display_name: "새 이름" } });
  });
  await expect(f.repository.updateProfile(f.profile, "displayName", "새 이름", f.context)).rejects.toMatchObject({ kind: "authentication" });
  expect(f.fetcher).toHaveBeenCalledTimes(1);
});
