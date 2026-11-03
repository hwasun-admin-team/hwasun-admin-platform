import { expect, it } from "vitest";
import { roleLabel, ownAccountLabel } from "../src/account-labels";
it("localizes known roles without claiming unknown privileges", () => {
  expect(roleLabel("coordinator")).toBe("전체 관리자");
  expect(roleLabel("developer")).toBe("개발 담당자");
  expect(roleLabel("reviewer")).toBe("검토 참여자");
  expect(roleLabel("admin")).toBe("미확인");
});
it("never falls back to a raw UUID or uses email without a user", () => {
  expect(ownAccountLabel("uuid", "self@example.invalid")).toBe(
    "self@example.invalid",
  );
  expect(ownAccountLabel("uuid", "")).toBe("내 계정");
  expect(ownAccountLabel("", "stale@example.invalid")).toBe("미로그인");
});
