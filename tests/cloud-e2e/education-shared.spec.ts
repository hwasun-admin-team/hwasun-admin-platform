import { test } from "@playwright/test";
import { checkEducationSharedWithoutConfig } from "../education-shared-config-check";

test("shared education renders but never calls a service or falls back when development credentials are missing", async ({ page }) => {
  await checkEducationSharedWithoutConfig(page);
});
