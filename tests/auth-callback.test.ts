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
