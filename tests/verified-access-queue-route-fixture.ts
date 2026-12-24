import { expect, type Page, type Route } from "@playwright/test";
import { accessFixtureIds as ids, accessFixturePermissions, mockAccountAccessRoutes } from "./account-access-route-fixture";
import type { AccessAccount, AccessAlertStatus, AccessCommand, AccessEntry, AccessReceipt, AccessRequest } from "../src/account-access-types";
import { buildAccessPresetPermissions } from "../src/account-access-presets";
import type { SignupKind } from "../src/signup-profile";

const origin = "https://gbqmrsyjxdoyusfcjlna.supabase.co";
const timestamp = "2026-11-18T02:00:00.000Z";
const verificationCode = "synthetic-signup-verification-code";
export const verifiedSignupProfile = { schemaVersion: 1, name: "SYNTHETIC_VERIFIED_STAFF", phone: "01000000002", kind: "staff", institutionCode: "hwasun" };
export const verifiedSignupPassword = "synthetic-signup-8!";
export const verifiedRequestId = "97000000-0000-4000-8000-000000000002";
const legacyUser = "91000000-0000-4000-8000-000000000009";
type QueueRequest = AccessRequest & { userId: string; signupKind: SignupKind; source: "manual" | "verified_signup" };

/** Reuses the actual account/roster fixture. Signup, mail links and Auth proofs are
 * generated responses only; no email or remote service is contacted. */
export async function mockVerifiedAccessQueue(page: Page, institutionLabel = "SYNTHETIC_EDUCATION_INSTITUTE") {
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (["127.0.0.1", "localhost"].includes(url.hostname) || url.origin === origin || !["http:", "https:"].includes(url.protocol)) return route.fallback();
    throw new Error(`Unexpected signup destination: ${url.origin}${url.pathname}`);
  });
  const base = await mockAccountAccessRoutes(page, { seedRequest: true });
  let alertStatus: AccessAlertStatus = "unrequested";
  // Preserve an older manual request belonging to a different registered user.
  const requests = base.requests as QueueRequest[];
  Object.assign(requests[0], { userId: legacyUser, signupKind: "instructor", source: "manual" });
  const signups: Record<string, unknown>[] = [], authCalls: string[] = [];
  const signupCommands: { actorId: string; projectId: string; requestId: string; command: AccessCommand }[] = [];
  const receipts = new Map<string, { signature: string; receipt: AccessReceipt }>();
  let verified = false, metadata: Record<string, unknown> = {}, callbackUrl = "", rejectVerification = false;
  const ok = (route: Route, value: unknown, status = 200) => route.fulfill({ status, json: value });
  const actor = (route: Route) => {
    const token = route.request().headers().authorization?.replace(/^Bearer /i, "");
    expect(token).toBeTruthy();
    return JSON.parse(Buffer.from(token!.split(".")[1], "base64url").toString()).sub as string;
  };
  const applicant = () => ({ id: ids.applicant, aud: "authenticated", role: "authenticated", email: "applicant@example.invalid",
    app_metadata: {}, user_metadata: metadata, created_at: timestamp, email_confirmed_at: verified ? timestamp : null });
  function registerVerifiedSignup() {
    const profile = metadata.onboarding_profile as typeof verifiedSignupProfile | undefined;
    if (!verified || !profile || profile.institutionCode !== "hwasun" || requests.some(row => row.userId === ids.applicant) || base.accounts.has(ids.applicant)) return;
    requests.push({ id: verifiedRequestId, projectId: ids.project, userId: ids.applicant, name: profile.name, phone: profile.phone,
      signupKind: profile.kind as SignupKind, source: "verified_signup", status: "pending", revision: 1, createdAt: timestamp });
  }
  await page.route(`${origin}/auth/v1/signup**`, route => {
    expect(route.request().method()).toBe("POST");
    const body = route.request().postDataJSON(); signups.push(structuredClone(body));
    expect(body.email).toBe("applicant@example.invalid"); expect(body.password).toBe(verifiedSignupPassword);
    metadata = structuredClone(body.data);
    callbackUrl = new URL(route.request().url()).searchParams.get("redirect_to") ?? "";
    expect(new URL(callbackUrl).origin).toBe(new URL(page.url()).origin);
    return ok(route, { ...applicant(), identities: [{ identity_id: ids.applicant, user_id: ids.applicant, provider: "email" }] });
  });
  await page.route(`${origin}/auth/v1/token**`, route => {
    expect(route.request().method()).toBe("POST");
    const grant = new URL(route.request().url()).searchParams.get("grant_type"), body = route.request().postDataJSON();
    if (grant === "pkce") {
      if (rejectVerification) {
        authCalls.push("verify-failed");
        return ok(route, { error_code: "flow_state_expired", message: "Synthetic expired verification" }, 400);
      }
      authCalls.push("verify");
      expect(signups).toHaveLength(1); expect(body.auth_code).toBe(verificationCode);
      expect(body.code_verifier).toEqual(expect.any(String)); expect(body.code_verifier.length).toBeGreaterThan(10);
      verified = true; registerVerifiedSignup();
      // Let the shared fixture set its active actor and issue its synthetic session.
      return route.fallback({ postData: JSON.stringify({ ...body, email: "applicant@example.invalid" }) });
    }
    if (body.email === "applicant@example.invalid") {
      authCalls.push(verified ? "login-verified" : "login-unverified");
      if (!verified) return ok(route, { code: "email_not_confirmed", error_code: "email_not_confirmed", message: "Synthetic unverified email" }, 400);
    }
    return route.fallback();
  });
  await page.route(`${origin}/auth/v1/user`, route => {
    if (actor(route) !== ids.applicant) return route.fallback();
    expect(verified).toBe(true);
    return ok(route, applicant());
  });
  await page.route(`${origin}/rest/v1/rpc/portal_access_request_registered`, route => route.fulfill({ json: false }));
  await page.route(`${origin}/rest/v1/rpc/portal_account_entry`, route => {
    const actorId = actor(route);
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toEqual({ p_expected_actor_id: actorId, p_include_signups: true, p_include_receiving: true });
    if (actorId === ids.applicant) { expect(verified).toBe(true); registerVerifiedSignup(); }
    const account = base.accounts.get(actorId), active = account?.status === "active";
    const operator = actorId === ids.operator;
    const value: AccessEntry = { contractVersion: "account-access-1", actorId,
      institutions: [{ projectId: ids.project, code: "hwasun", label: institutionLabel }],
      projects: operator || active ? [{ id: ids.project, code: "hwasun", label: institutionLabel, canManage: operator,
        mode: operator ? "operator" : account!.kind, permissions: operator ? accessFixturePermissions(true, true, true) : structuredClone(account!.permissions),
        accountRevision: operator ? 0 : account!.revision, instructorId: operator ? null : account!.instructorId }] : [],
      requests: requests.filter(row => row.userId === actorId).map(({ userId: _user, ...row }) => structuredClone(row)) };
    base.calls.push({ kind: "entry", actor: actorId, projectId: null }); base.entryResponses.push(structuredClone(value));
    return ok(route, value);
  });
  const candidates = (request: QueueRequest) => base.people.people.filter(person => person.kind === "instructor" && person.data.status === "active"
    && person.data.name === request.name && person.data.phone.replace(/\D/g, "") === request.phone.replace(/\D/g, "")
    && !base.lifecycle.records.some(row => row.id === person.id && row.deleted));
  await page.route(`${origin}/rest/v1/rpc/portal_account_admin`, route => {
    const actorId = actor(route), body = route.request().postDataJSON();
    expect(route.request().method()).toBe("POST");
    expect(body).toEqual({ p_project_id: ids.project, p_expected_actor_id: actorId, p_include_signups: true, p_include_receiving: true, p_include_receiving_defaults: true, p_include_access_alerts: true });
    if (actorId !== ids.operator) return ok(route, { code: "42501" }, 403);
    base.calls.push({ kind: "admin", actor: actorId, projectId: ids.project });
    return ok(route, { contractVersion: "account-access-1", projectId: ids.project,
      institution: { code: "hwasun", label: institutionLabel, enabled: true, revision: 1 },
      requests: requests.filter(row => row.projectId === ids.project).map(row => ({ ...structuredClone(row),
        ...(row.status === "pending" ? {alertStatus:row.id === verifiedRequestId ? alertStatus : "unrequested"} : {}),
        email: row.userId === legacyUser ? "legacy@example.invalid" : "applicant@example.invalid", candidateIds: candidates(row).map(person => person.id) })),
      accounts: [...base.accounts.values()].map(row => structuredClone(row)),
      instructors: base.people.people.filter(person => person.kind === "instructor").map(person => ({ id: person.id, name: person.data.name, phone: person.data.phone, revision: person.revision })),
    });
  });
  await page.route(`${origin}/rest/v1/rpc/portal_account_command`, route => {
    const body = route.request().postDataJSON(), command = body.p_command as AccessCommand;
    if (!["approveSignup", "rejectSignup", "requestSignup"].includes(command.type)) return route.fallback();
    const actorId = actor(route);
    expect(route.request().method()).toBe("POST");
    expect(body).toEqual({ p_project_id: ids.project, p_expected_actor_id: actorId, p_request_id: expect.any(String), p_command: command });
    signupCommands.push({ actorId, projectId: body.p_project_id, requestId: body.p_request_id, command: structuredClone(command) });
    if (actorId !== ids.operator) return ok(route, { code: "42501" }, 403);
    const signature = JSON.stringify(command), previous = receipts.get(body.p_request_id);
    if (previous) { expect(previous.signature).toBe(signature); return ok(route, previous.receipt); }
    if (command.type !== "approveSignup" && command.type !== "rejectSignup") throw new Error("Unexpected new signup command");
    const request = requests.find(row => row.id === command.requestId && row.projectId === body.p_project_id);
    if (!request || request.status !== "pending" || request.revision !== command.expectedRevision) return ok(route, { code: "40001" }, 409);
    if (command.type === "approveSignup") {
      const existing = base.accounts.get(request.userId);
      if ((existing?.revision ?? 0) !== command.expectedAccountRevision) return ok(route, { code: "40001" }, 409);
      if (existing?.status === "revoked") return ok(route, { code: "42501" }, 403);
      let permissions, instructorId: string | null = null;
      const kind = request.signupKind === "instructor" ? "instructor" : "staff";
      if (request.signupKind === "staff") {
        expect(["education", "admin"]).toContain(command.preset); expect(command.instructorId).toBeNull(); expect(command.expectedInstructorRevision).toBeNull();
        permissions = buildAccessPresetPermissions(command.preset as "education" | "admin", "staff");
      } else if (request.signupKind === "volunteer") {
        expect(command.preset).toBe("volunteer"); expect(command.instructorId).toBeNull(); expect(command.expectedInstructorRevision).toBeNull();
        permissions = accessFixturePermissions(); permissions.programs.read = true;
      } else {
        const matches = candidates(request); expect(matches).toHaveLength(1);
        expect(command.preset).toBe("instructor"); expect(command.instructorId).toBe(matches[0].id); expect(command.expectedInstructorRevision).toBe(matches[0].revision);
        instructorId = matches[0].id; permissions = buildAccessPresetPermissions("instructor", "instructor");
      }
      const account: AccessAccount = { userId: request.userId, email: "applicant@example.invalid", name: request.name,
        kind, status: "active", instructorId, revision: (existing?.revision ?? 0) + 1, permissions };
      base.accounts.set(request.userId, account); request.status = "approved";
    } else request.status = "rejected";
    request.revision++;
    const receipt: AccessReceipt = { contractVersion: "account-access-1", requestId: body.p_request_id, id: request.id, revision: request.revision };
    receipts.set(body.p_request_id, { signature, receipt }); return ok(route, receipt);
  });
  return { ...base, signups, authCalls, signupCommands,
    setAlertStatus: (status: AccessAlertStatus) => { alertStatus = status; },
    failVerification: () => { rejectVerification = true; },
    seedVerified(kind: SignupKind = "staff", state: "pending" | "revoked" | "foreign" = "pending") {
      const profile = { ...verifiedSignupProfile, kind,
        name: kind === "instructor" ? "SYNTHETIC_NEW_INSTRUCTOR" : kind === "volunteer" ? "SYNTHETIC_VERIFIED_VOLUNTEER" : verifiedSignupProfile.name,
        institutionCode: state === "foreign" ? "other-institution" : "hwasun" };
      verified = true; metadata = { onboarding_profile: profile };
      if (state === "revoked") {
        requests.push({ id: verifiedRequestId, projectId: ids.project, userId: ids.applicant, name: profile.name, phone: profile.phone,
          signupKind: kind, source: "verified_signup", status: "approved", revision: 2, createdAt: timestamp });
        base.accounts.set(ids.applicant, { userId: ids.applicant, email: "applicant@example.invalid", name: profile.name,
          kind: "staff", status: "revoked", instructorId: null, revision: 2, permissions: buildAccessPresetPermissions("education", "staff") });
      } else registerVerifiedSignup();
      return profile;
    },
    verificationLink() {
      expect(callbackUrl).not.toBe("");
      const url = new URL(callbackUrl); url.searchParams.set("code", verificationCode); return url.href;
    },
    isVerified: () => verified,
  };
}
