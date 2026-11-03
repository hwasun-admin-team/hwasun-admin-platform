import { readFileSync } from "node:fs";
import { it, expect } from "vitest";
const css = readFileSync("src/style.css", "utf8");
const luminance = (hex: string) => {
  const rgb = hex
    .replace("#", "")
    .match(/../g)!
    .map((c) => parseInt(c, 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
};
const contrast = (a: string, b: string) => {
  const l = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l[0] + 0.05) / (l[1] + 0.05);
};
it("area text and inverse selected text exceed WCAG AA normal-text contrast", () => {
  const tokens = [
    ...css.matchAll(
      /\.dept-[a-z]+\s*\{\s*--area-bg:\s*(#[a-f0-9]{6});\s*--area-ink:\s*(#[a-f0-9]{6});/g,
    ),
  ];
  expect(tokens).toHaveLength(6);
  for (const [, background, ink] of tokens) {
    expect(contrast(background, ink)).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#ffffff", ink)).toBeGreaterThanOrEqual(4.5);
  }
});
it("manager action text retains normal-text contrast across its different backgrounds", () => {
  const blocks = [
    ...css.matchAll(
      /\.metric-[a-z]+\s*\{\s*background:\s*(#[a-f0-9]{6});\s*color:\s*(#[a-f0-9]{6});/g,
    ),
  ];
  expect(blocks).toHaveLength(4);
  for (const [, background, ink] of blocks)
    expect(contrast(background, ink)).toBeGreaterThanOrEqual(4.5);
});
it("keyboard focus is visible and main interaction targets retain 44px minimum", () => {
  expect(css).toMatch(/:focus-visible\s*\{\s*outline: 3px solid/);
  expect(css).toMatch(/button\s*\{\s*min-height: 44px/);
  expect(css).toMatch(/summary\s*\{[^}]*min-height: 44px/s);
});
it("two-tone focus ring contrasts against dark panels and light surfaces", () => {
  expect(contrast("#ffffff", "#203e4b")).toBeGreaterThanOrEqual(3);
  expect(contrast("#102f3d", "#ffffff")).toBeGreaterThanOrEqual(3);
  expect(contrast("#102f3d", "#f5f7f4")).toBeGreaterThanOrEqual(3);
  expect(css).toContain("0 0 0 5px #102f3d");
});

it("task editor overrides the old six-column form layout with specific selector", () => {
  expect(css).toMatch(/\.task-room \.task-edit\s*\{\s*display: block/);
});
