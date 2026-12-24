import nodemailer from "npm:nodemailer@10.6.7";
import { deliver } from "./delivery.ts";
import { mailProblem, notice, smtpUser, withRetry } from "./mail.ts";

const origin = "https://hwasun-admin-review-20261103.parkjuha.chatgpt.site";
const headers = {
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const reply = (status: string, code = 200) => Response.json({ status }, { status: code, headers });
const env = (key: string) => {
  const value = Deno.env.get(key);
  if (!value) throw new Error("Unavailable");
  return value;
};

// Validate the bearer with Auth on each request, including asymmetric JWTs.
// Only the delivery ledger uses the server key. All membership reads use the caller.
Deno.serve(async request => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return reply("denied", 405);
  if (request.headers.has("origin") && request.headers.get("origin") !== origin) return reply("denied", 403);
  const bearer = request.headers.get("authorization");
  if (!bearer?.startsWith("Bearer ")) return reply("denied", 401);
  try {
    const body = await request.json();
    const { expectedActor } = body;
    if (typeof expectedActor !== "string") return reply("denied", 400);
    const url = env("SUPABASE_URL");
    const caller = { apikey: env("SUPABASE_ANON_KEY"), Authorization: bearer, "Content-Type": "application/json" };
    const key = env("SUPABASE_SERVICE_ROLE_KEY");
    const admin = { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" };
    const rpc = async (name: string, body: object, auth: typeof caller) => {
      const res = await fetch(url + "/rest/v1/rpc/" + name, {
        method: "POST", headers: auth, body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error("Unavailable");
      return res.json();
    };
    const mail = async (test: boolean) => {
      let problem = "settings";
      try {
        const message = await notice(env("ACCESS_ALERT_TO"), test);
        const password = env("NAVER_SMTP_PASSWORD").trim();
        await withRetry(async () => {
          const transport = nodemailer.createTransport({
            host: "smtp.naver.com", port: 465, secure: true,
            auth: { user: smtpUser, pass: password },
            connectionTimeout: 7000, greetingTimeout: 7000, socketTimeout: 12000,
            disableFileAccess: true, disableUrlAccess: true,
          });
          try {
            const info = await transport.sendMail(message);
            if (info.accepted.length !== 1) throw new Error("Acceptance unknown");
          } catch (error) { problem = mailProblem(error); throw error; }
          finally { transport.close(); }
        });
      } catch {
        console.warn("access-alert mail " + problem);
        throw new Error(problem);
      }
    };
    if (body.check === true) {
      if (typeof body.projectId !== "string") return reply("denied", 403);
      const check = await rpc("portal_reserve_access_alert_check", {
        p_project_id: body.projectId, p_expected_actor_id: expectedActor,
      }, caller);
      if (check === "busy") return reply("busy");
      if (check !== "claimed") return reply("denied", 403);
      try { await mail(true); return reply("sent"); }
      catch (error) { return reply(error instanceof Error ? error.message : "unconfirmed"); }
    }
    const status = await deliver(expectedActor, {
      async getUser() {
        const res = await fetch(url + "/auth/v1/user", { headers: caller, signal: AbortSignal.timeout(8000) });
        return res.ok ? res.json() : null;
      },
      entry: actor => rpc("portal_account_entry", { p_expected_actor_id: actor, p_include_signups: true }, caller),
      claim: (actor, id, attempt) => rpc("portal_claim_access_alert", {
        p_actor: actor, p_request: id, p_attempt: attempt,
      }, admin),
      mail: () => mail(false),
      async failed(actor, attempt) {
        const res = await fetch(url + "/rest/v1/portal_access_alerts?actor_id=eq." + actor + "&attempt_id=eq." + attempt + "&sent_at=is.null", {
          method: "PATCH", headers: admin, body: JSON.stringify({ failed_at: new Date().toISOString() }),
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) console.warn("access-alert failure status not recorded");
      },
      async finish(actor, attempt) {
        const res = await fetch(url + "/rest/v1/portal_access_alerts?actor_id=eq." + actor + "&attempt_id=eq." + attempt + "&select=attempt_id", {
          method: "PATCH", headers: { ...admin, Prefer: "return=representation" },
          body: JSON.stringify({ sent_at: new Date().toISOString() }), signal: AbortSignal.timeout(8000),
        });
        if (!res.ok || (await res.json()).length !== 1) throw new Error("Unavailable");
      },
    });
    return reply(status, status === "denied" ? 403 : 200);
  } catch {
    // Never send provider diagnostics, applicant data or secrets to the browser.
    return reply("unavailable", 503);
  }
});
