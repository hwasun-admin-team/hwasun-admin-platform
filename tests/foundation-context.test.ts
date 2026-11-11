import { expect, test } from "vitest";
import { foundationBundles } from "../src/foundation-catalog";
import { foundationContextView } from "../src/foundation-context";
import { workspacePages } from "../src/workspace-navigation";

test("every proposed input-area link uses an actual current application route", () => {
  for (const bundle of foundationBundles) {
    for (const destination of bundle.pages) expect(workspacePages).toContain(destination.page);
  }
});

test("course evidence links stay requirements rather than approval or operating totals", () => {
  const html = foundationContextView("교육과정");
  expect(html).toContain('data-foundation-bundle="programs"');
  expect(html).toContain("2학기 운영계획");
  expect(html).not.toContain("등록 완료");
  expect(foundationContextView("내 계정")).toBe("");
});
