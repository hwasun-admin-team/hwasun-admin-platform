import { foundationBundles } from "./foundation-catalog";

const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Evidence requirements only; a link or uploaded file never completes an operational workflow. */
export function foundationContextView(page: string): string {
  if (["교육일지 작업실", "공동 교육일지 DEV"].includes(page)) return "";
  const bundles = foundationBundles.filter(bundle => bundle.pages.some(destination => destination.page === page));
  if (!bundles.length) return "";
  return `<aside class="foundation-context" aria-label="이 업무의 기초자료"><div><strong>이 업무에 필요한 기초자료</strong><p>${bundles.map(bundle => escape(bundle.documents.slice(0, 2).join(" · "))).join(" / ")}</p></div><div>${bundles.map(bundle => `<button type="button" data-foundation-bundle="${bundle.id}">${escape(bundle.title)} 자료 준비</button>`).join("")}</div></aside>`;
}
