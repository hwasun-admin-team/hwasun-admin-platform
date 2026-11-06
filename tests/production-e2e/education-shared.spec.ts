import { test } from "@playwright/test";
import { checkEducationSharedWithoutConfig } from "../education-shared-config-check";

test("production document cloud storage remains blocked without configuration even when demo is requested", async ({ page }) => {
  await checkEducationSharedWithoutConfig(page);
});
