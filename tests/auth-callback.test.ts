import { expect, it } from "vitest";
import { authCallbackContext } from "../src/auth-callback";
it("retains ordinary URL state and retains no auth values", () => {
  const context = authCallbackContext(
    "https://example.invalid/?view=review&code=fixture#help",
  );
  expect(context).toEqual({
    present: true,
    hadCode: true,
    hadError: false,
    cleanHref: "https://example.invalid/?view=review#help",
  });
});
it("cleans only auth hash/query entries including redirect errors", () => {
  const context = authCallbackContext(
    "https://example.invalid/?lang=ko&error=fixture#access_token=fixture&refresh_token=fixture&type=signup&section=help",
  );
  expect(context.cleanHref).toBe(
    "https://example.invalid/?lang=ko#section=help",
  );
  expect(context.hadError).toBe(true);
});
it("leaves ordinary routes and query untouched without a callback", () => {
  const url = "https://example.invalid/?view=review&type=sample#/help";
  expect(authCallbackContext(url)).toEqual({
    present: false,
    hadCode: false,
    hadError: false,
    cleanHref: url,
  });
});

it("removes token hashes and duplicate credential entries without retaining values", () => {
  const context = authCallbackContext(
    "https://example.invalid/?view=tasks&token_hash=private-one&token_hash=private-two#token_hash=private-three&section=help",
  );
  expect(context.present).toBe(true);
  expect(context.cleanHref).toBe(
    "https://example.invalid/?view=tasks#section=help",
  );
  expect(JSON.stringify(context)).not.toContain("private-");
});

it("distinguishes a signup confirmation from password recovery or a provider callback", () => {
  const signup = authCallbackContext("https://example.invalid/?type=signup&token_hash=synthetic-hash");
  expect(signup.signup).toBe(true);
  expect(signup.cleanHref).toBe("https://example.invalid/");
  for (const name of ["recovery", "invite", "email_change"]) {
    const other = authCallbackContext("https://example.invalid/?code=sample&type=" + name);
    expect(other.otherFlow).toBe(true);
    expect(other.signup).toBeUndefined();
  }
  expect(authCallbackContext("https://example.invalid/?state=synthetic&code=sample").otherFlow).toBe(true);
  expect(authCallbackContext("https://example.invalid/?code=sample").otherFlow).toBeUndefined();
});
