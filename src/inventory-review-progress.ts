export type InventoryFirstRead = "queued" | "reading" | "completed" | "failed";
export type InventoryRegionRead = "reading" | "completed" | "empty" | "failed" | "cancelled";

type InventoryScanReview = {
  firstRead: InventoryFirstRead;
  regionRead?: InventoryRegionRead;
  namedRows: number;
  issueRows: readonly (number | null | undefined)[];
  pendingSource: boolean;
  hasOcrNote: boolean;
  confirmed: boolean;
  saved: boolean;
};

const firstCaption: Record<InventoryFirstRead, string> = {
  queued: "1차 판독 대기",
  reading: "1차 판독 중",
  completed: "1차 판독 완료",
  failed: "1차 판독 실패",
};

const regionCaption: Record<InventoryRegionRead, string> = {
  reading: "2차 선택 영역 재판독 중",
  completed: "2차 선택 영역 재판독 완료",
  empty: "2차 선택 영역에서 읽은 글자 없음",
  failed: "2차 선택 영역 재판독 실패",
  cancelled: "2차 선택 영역 재판독 취소",
};

export function inventoryScanReviewCaption(review: InventoryScanReview): string {
  const stages = [firstCaption[review.firstRead],
    review.regionRead ? regionCaption[review.regionRead] : "2차 선택 영역 재판독 미실시"];
  if (review.saved) return [...stages, "3차 원본 검수 완료", "입고 확정 완료"].join(" · ");
  if (review.firstRead === "queued" || review.firstRead === "reading" || review.regionRead === "reading")
    return [...stages, "3차 원본 검수 대기"].join(" · ");

  if (!review.namedRows) {
    const items = review.firstRead === "failed"
      ? ["품목 미산정"]
      : ["품목 후보 0행", "주문 상세 또는 거래명세서를 확인하세요"];
    if (review.pendingSource) items.push("원문 제안 대조");
    return [...stages, "3차 원본 검수 대기", ...items].join(" · ");
  }

  const itemRows = new Set(review.issueRows.filter(row => row != null)).size;
  const commonIssues = review.issueRows.filter(row => row == null).length;
  const checked = review.confirmed && !itemRows && !commonIssues && !review.pendingSource;
  const checks = [
    itemRows ? "확인할 품목 " + itemRows + "행" : "",
    commonIssues ? "공통 확인 " + commonIssues + "건" : "",
    review.pendingSource ? "원문 제안 대조" : "",
    review.hasOcrNote ? "판독 참고사항 확인" : "",
  ].filter(Boolean);
  return [...stages, checked ? "3차 원본 검수 완료" : "3차 원본 검수",
    "검수표 " + review.namedRows + "품목", !checked && checks.length ? checks.join(", ") : ""].filter(Boolean).join(" · ");
}
