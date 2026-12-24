import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // The floating calendar embeds its stylesheet in a separate document.
    css: { include: [/today-timeline\.css/] },
  },
});
