import { expect, it } from "vitest";
import { pageFromUrl, pageUrl, viewRoutes } from "../src/workspace-route";
import { workspacePages } from "../src/workspace-navigation";
it("round trips every allowed workspace with stable public slugs", () => {
  expect([...new Set(Object.values(viewRoutes))].sort()).toEqual([...workspacePages].sort());
  for (const page of workspacePages) {
    const url = pageUrl("https://example.invalid/", page);
    expect(pageFromUrl(url)).toBe(page);
    expect(new URL(url).searchParams.get("view")).toMatch(/^[a-z-]+$/);
  }
});
it("unknown URL values cannot inject markup or private state", () => {
  expect(pageFromUrl("https://example.invalid/?view=%3Cscript%3E")).toBe(
    "안내",
  );
  expect(() => pageUrl("https://example.invalid/", "unknown")).toThrow();
});
it("new navigation strips auth callback credentials instead of copying them", () => {
  const url = pageUrl(
    "https://example.invalid/?code=fictional-code#access_token=fictional-token&refresh_token=fictional-refresh",
    "교육 업무실",
  );
  expect(url).toBe("https://example.invalid/?view=education");
});
it("skip-link fragment does not lose current route on refresh", () => {
  expect(pageFromUrl("https://example.invalid/?view=education#main")).toBe(
    "교육 업무실",
  );
});

it("prototype property names are not allowed route entries", () => {
  for (const value of [
    "constructor",
    "__proto__",
    "toString",
    "hasOwnProperty",
  ])
    expect(pageFromUrl(`https://example.invalid/?view=${value}`)).toBe("안내");
});
