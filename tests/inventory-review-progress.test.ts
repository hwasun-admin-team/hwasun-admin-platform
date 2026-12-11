import { describe, expect, it } from "vitest";
import { inventoryScanReviewCaption } from "../src/inventory-review-progress";

const ready = {
  firstRead: "completed", namedRows: 23, issueRows: [], pendingSource: false,
  hasOcrNote: false, confirmed: false, saved: false,
} as const;

describe("재고등록 증빙 상태", () => {
  it("진행 중인 1차와 선택 영역 2차를 각각 표시한다", () => {
    expect(inventoryScanReviewCaption({ ...ready, firstRead: "reading" }))
      .toBe("1차 판독 중 · 2차 선택 영역 재판독 미실시 · 3차 원본 검수 대기");
    expect(inventoryScanReviewCaption({ ...ready, regionRead: "reading" }))
      .toBe("1차 판독 완료 · 2차 선택 영역 재판독 중 · 3차 원본 검수 대기");
  });
  it("실패한 1차 판독과 실제로 돌아온 2차 결과를 함께 표시한다", () => {
    expect(inventoryScanReviewCaption({ ...ready, firstRead: "failed", regionRead: "completed" }))
      .toContain("1차 판독 실패 · 2차 선택 영역 재판독 완료");
    for (const state of ["empty", "failed", "cancelled"] as const) {
      expect(inventoryScanReviewCaption({ ...ready, regionRead: state })).not.toContain("재판독 완료");
    }
  });
  it("판독 실패로 품목 수를 알 수 없을 때 0행으로 표시하지 않는다", () => {
    const caption = inventoryScanReviewCaption({ ...ready, firstRead: "failed", namedRows: 0 });
    expect(caption).toBe("1차 판독 실패 · 2차 선택 영역 재판독 미실시 · 3차 원본 검수 대기 · 품목 미산정");
    expect(caption).not.toContain("주문 상세");
  });
  it("같은 행의 여러 필드를 한 행으로 세고 공통 검수를 분리한다", () => {
    expect(inventoryScanReviewCaption({ ...ready, issueRows: [0, 0, 1, null, undefined], pendingSource: true, confirmed: true }))
      .toContain("3차 원본 검수 · 검수표 23품목 · 확인할 품목 2행, 공통 확인 2건, 원문 제안 대조");
  });
  it("품목이 없는 결제전표에는 주문 상세를 안내한다", () => {
    const caption = inventoryScanReviewCaption({ ...ready, namedRows: 0 });
    expect(caption).toContain("1차 판독 완료");
    expect(caption).toContain("3차 원본 검수 대기 · 품목 후보 0행 · 주문 상세 또는 거래명세서");
    expect(caption).not.toContain("품목 미산정");
  });
  it("확인 체크와 서버 입고 저장을 구분한다", () => {
    expect(inventoryScanReviewCaption(ready)).not.toContain("검수 완료");
    expect(inventoryScanReviewCaption({ ...ready, confirmed: true })).toContain("3차 원본 검수 완료");
    expect(inventoryScanReviewCaption({ ...ready, confirmed: true })).not.toContain("입고 확정 완료");
    expect(inventoryScanReviewCaption({ ...ready, saved: true })).toContain("입고 확정 완료");
  });
});
