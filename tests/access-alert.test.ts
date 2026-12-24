import { expect, test, vi } from "vitest";
import { deliver } from "../supabase/functions/access-alert/delivery";
import { withRetry, notice, mailProblem, smtpUser } from "../supabase/functions/access-alert/mail";

function fixture() {
  const user = { id: "applicant", email_confirmed_at: "2026-01-01" };
  const entry = {
    actorId: user.id,
    institutions: [{ code: "hwasun", projectId: "school" }],
    projects: [] as string[],
    requests: [{ id: "request", projectId: "school", status: "pending" }],
  };
  const service = {
    getUser: vi.fn(async () => user),
    entry: vi.fn(async () => entry),
    claim: vi.fn(async () => "claimed"),
    mail: vi.fn(async () => {}),
    finish: vi.fn(async () => {}),
  };
  return { user, entry, service };
}

test("one explicit alert for the verified applicant and institution, with no applicant data passed to the mailer", async () => {
  const { service, user } = fixture();
  expect(await deliver(user.id, service)).toBe("sent");
  expect(service.claim).toHaveBeenCalledWith(user.id, "request", expect.any(String));
  expect(service.mail).toHaveBeenCalledExactlyOnceWith();
  expect(service.finish).toHaveBeenCalledWith(user.id, expect.any(String));
});

test.each(["different", "unconfirmed", "stale", "approved", "wrong school", "cancelled"])("reject %s", async reason => {
  const { service, entry, user } = fixture();
  if (reason === "unconfirmed") user.email_confirmed_at = "";
  if (reason === "stale") entry.actorId = "someone else";
  if (reason === "approved") entry.projects.push("school");
  if (reason === "wrong school") entry.institutions[0].code = "other";
  if (reason === "cancelled") entry.requests[0].status = "cancelled";
  expect(await deliver(reason === "different" ? "different" : user.id, service)).toBe("denied");
  expect(service.claim).not.toHaveBeenCalled();
  expect(service.mail).not.toHaveBeenCalled();
});

test.each(["busy", "sent"])("do not send again when %s", async status => {
  const { service, user } = fixture();
  service.claim.mockResolvedValue(status);
  expect(await deliver(user.id, service)).toBe(status);
  expect(service.mail).not.toHaveBeenCalled();
});

test("an SMTP failure does not report success", async () => {
  const { service, user } = fixture();
  service.mail.mockRejectedValue(new Error("offline"));
  await expect(deliver(user.id, service)).rejects.toThrow("offline");
  expect(service.finish).not.toHaveBeenCalled();
});

test("the alert is fixed to the service sender and refuses arbitrary recipients", async () => {
  expect(smtpUser).toBe("hedu-service");
  await expect(notice("outsider@example.invalid", false)).rejects.toThrow("recipient");
  await expect(notice("outsider@example.invalid", true)).rejects.toThrow("recipient");
});

test.each([{ responseCode: 451 }, { command: "CONN" }, { code: "EDNS" }])("retries once before acceptance %o", async reason => {
  const mail = vi.fn(async () => {}).mockRejectedValueOnce(reason);
  await withRetry(mail, async () => {});
  expect(mail).toHaveBeenCalledTimes(2);
});

test.each([{ responseCode: 535 }, { command: "DATA", code: "ETIMEDOUT" }, { responseCode: 550 }])("no duplicate or permanent retry %o", async reason => {
  const { user, service } = fixture();
  service.mail.mockImplementation(async () => { throw new Error(mailProblem(reason)); });
  const failed = vi.fn(async () => {});
  await expect(deliver(user.id, { ...service, failed })).rejects.toThrow(mailProblem(reason));
  expect(service.finish).not.toHaveBeenCalled();
  expect(failed).toHaveBeenCalledTimes(mailProblem(reason) === "unconfirmed" ? 0 : 1);
  const mail = vi.fn(async () => { throw reason; });
  await expect(withRetry(mail, async () => {})).rejects.toBe(reason);
  expect(mail).toHaveBeenCalledTimes(1);
});

test("no second mail or failed delivery when only the receipt write fails", async () => {
  const { user, service } = fixture();
  const failed = vi.fn(async () => {});
  service.finish.mockRejectedValue(new Error("offline"));
  await expect(deliver(user.id, { ...service, failed })).rejects.toThrow("offline");
  expect(service.mail).toHaveBeenCalledTimes(1);
  expect(failed).not.toHaveBeenCalled();
});
