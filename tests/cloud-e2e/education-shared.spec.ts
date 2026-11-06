import { test } from "@playwright/test";
import { checkEducationSharedWithoutConfig } from "../education-shared-config-check";

test("actual document routes block cloud storage without credentials and never seed a demo", async ({ page }) => {
  await checkEducationSharedWithoutConfig(page);
});
