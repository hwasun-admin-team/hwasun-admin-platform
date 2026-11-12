import { describe, it, expect } from "vitest";
import { learnerQR } from "../src/learner-badge";
describe("learner QR identity", () => {
 it("is stable and scoped to both project and immutable person ID", async () => {
 const first=await learnerQR("synthetic-project-a","synthetic-person-a");
 expect(await learnerQR("synthetic-project-a","synthetic-person-a")).toBe(first);
 expect(await learnerQR("synthetic-project-b","synthetic-person-a")).not.toBe(first);
 expect(await learnerQR("synthetic-project-a","synthetic-person-b")).not.toBe(first);
 expect(first).toMatch(/^hwasun:learner:v1:[0-9a-f]{64}$/);
 expect(first).not.toContain("synthetic-person");
 });
});
