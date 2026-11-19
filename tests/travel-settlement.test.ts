import { describe, expect, it } from "vitest";
import { calculateSettlement, evidenceImageType, newSettlement, settlementContext, validateSettlement } from "../src/travel-settlement-model";
import { renderSettlementPrint } from "../src/travel-settlement-sheet";
import type { Trip } from "../src/hr-model";
const person = { userId: "synthetic-self", name: "합성 직원 <검증>", department: "합성 기관", position: "합성 직위", eligible: true };
const trip: Trip = { id: "synthetic-trip", userId: "synthetic-self", people: [person, { ...person, userId: "synthetic-other", name: "합성 다른 직원" }], destination: "합성 출장지", content: "합성 출장 목적", start: "2026-05-29T09:00", end: "2026-05-29T17:00", createdDate: "2026-05-28", notes: "", attachments: [] };
describe("기관 여비정산신청서 계산과 연결", () => {
  it("기관 엑셀의 공제·반올림·연비·합계 계산을 보존한다", () => {
    const draft = newSettlement(trip, person);
    expect(calculateSettlement(draft).total).toBe(50000);
    draft.deductions = "1";
    draft.distance = "100"; draft.oilPrice = "1700"; draft.tolls = "6000"; draft.lodgingAmount = "50000"; draft.fares[0].amount = "10000";
    expect(calculateSettlement(draft)).toEqual({ daily: 25000, meals: 16670, lodging: 50000, fares: 10000, fuel: 14200, tolls: 6000, total: 121870 });
    draft.fuelType = "경유"; expect(calculateSettlement(draft).fuel).toBe(13570);
    draft.fuelType = "LPG"; expect(calculateSettlement(draft).fuel).toBe(19250);
  });
  it("달력 일수를 포함하고 잘못된 날짜·금액·공제·누락 유가를 합계로 숨기지 않는다", () => {
    const draft = newSettlement({ ...trip, end: "2026-05-31T17:00" }, person);
    expect(calculateSettlement(draft).total).toBe(150000);
    for (const change of [{ dailyEnd: "2026-05-28" }, { mealStart: "2026-02-30" }, { deductions: "10" }, { dailyRate: "" }, { dailyRate: "-1" }, { distance: "1" }, { tolls: "0.5" }]) expect(() => calculateSettlement({ ...draft, ...change })).toThrow();
    expect(() => calculateSettlement({ ...draft, fares: [{ ...draft.fares[0], amount: "1e3" }] })).toThrow();
  });
  it("불변 계정번호와 출장 참여·지급대상으로 선택 범위를 제한한다", () => {
    const draft = newSettlement(trip, person);
    expect(settlementContext(draft, [trip], person.userId, false).people).toEqual([person]);
    draft.personId = "synthetic-other";
    expect(() => validateSettlement(draft, [trip], person.userId, false)).toThrow();
    expect(validateSettlement(draft, [trip], person.userId, true).person?.userId).toBe("synthetic-other");
    expect(() => validateSettlement(draft, [trip], "", true)).toThrow();
    expect(() => validateSettlement(draft, [{ ...trip, people: trip.people.map(p => ({ ...p, eligible: false })) }], person.userId, true)).toThrow();
    expect(settlementContext(draft, [], person.userId, true).trip).toBeUndefined();
  });
  it("원본의 이전 개인 값 없이 정산서와 다섯 붙임 페이지를 출력하고 사진을 보존한다", () => {
    const draft = newSettlement(trip, person);
    draft.reportContent = "합성 <script> 보고 내용";
    draft.photos.distance.push({ id: "synthetic-photo", name: "합성 지도.png", dataUrl: "data:image/png;base64,AAAA", size: 3 });
    const html = renderSettlementPrint(draft, { trip, person });
    expect(html.match(/<article /g)).toHaveLength(6);
    expect(html).toContain("합성 직원 &lt;검증&gt;");
    expect(html).toContain("합성 &lt;script&gt; 보고 내용");
    expect(html).toContain('src="data:image/png;base64,AAAA"');
    expect(html).toContain("50,000");
    expect(html).not.toContain("<input"); expect(html).not.toContain("<textarea");
  });
  it("파일명이나 MIME 대신 사진 서명을 확인하고 SVG·가짜 JPG를 거부한다", () => {
    expect(evidenceImageType(new Uint8Array([137,80,78,71,13,10,26,10]))).toBe("image/png");
    expect(evidenceImageType(new Uint8Array([255,216,255]))).toBe("image/jpeg");
    expect(evidenceImageType(new TextEncoder().encode("RIFF0000WEBP"))).toBe("image/webp");
    expect(evidenceImageType(new TextEncoder().encode("<svg></svg>"))).toBeNull();
    expect(evidenceImageType(new Uint8Array())).toBeNull();
  });
});
