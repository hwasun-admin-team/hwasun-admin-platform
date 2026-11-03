import { expect, it } from "vitest";
import { decisionView } from "../src/decision-view";
it("escapes arbitrary IDs and text in decision action and display", () => {
  const html = decisionView([
    {
      id: 'x" autofocus onfocus="alert(1)',
      title: "<img src=x onerror=alert(1)>",
      detail: "</p><script>attack</script>",
      resolved: false,
    },
  ]);
  expect(html).toContain(
    'data-decision="x&quot; autofocus onfocus=&quot;alert(1)"',
  );
  expect(html).not.toContain("<img");
  expect(html).not.toContain("<script>");
  expect(html).toContain("&lt;script&gt;");
});
it("keeps resolved and pending actions distinct and supplies an empty state", () => {
  expect(
    decisionView([{ id: "d", title: "t", detail: "detail", resolved: true }]),
  ).toContain("다시 논의하기");
  expect(decisionView([])).toContain("등록된 결정사항이 없습니다");
});

it("labels each decision region and action with its own subject", () => {
  const html = decisionView([
    { id: "d1", title: "역할 결정", detail: "one", resolved: false },
    { id: "d2", title: "범위 결정", detail: "two", resolved: true },
  ]);
  expect(html).toContain('aria-labelledby="decision-title-0"');
  expect(html).toContain('id="decision-title-1"');
  expect(html).toContain('aria-label="역할 결정: 결정 완료로 표시"');
  expect(html).toContain('aria-label="범위 결정: 다시 논의하기"');
});
