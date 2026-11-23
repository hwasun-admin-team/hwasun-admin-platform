import { describe, expect, it } from "vitest";
import { officeChecklistItems, officeChecklistMatches } from "../src/inventory-office-checklist";
import type { OpsRecord } from "../src/operations-types";

function item(name: string, spec = "", active = true): OpsRecord<"item"> {
  return {
    id: name, revision: 1, updatedAt: "", updatedBy: "",
    data: { name, spec, active, unit: "봉", kind: "consumable", location: "", minimumQuantity: 0, notes: "" },
  };
}

function matches(id: string, ...items: OpsRecord<"item">[]) {
  const entry = officeChecklistItems.find(row => row.id === id)!;
  return officeChecklistMatches(entry, items);
}

describe("weekly office supply order checklist", () => {
  it("retains the 24 source labels in order, independently of historical inventory values", () => {
    expect(officeChecklistItems.map(row => row.name)).toEqual([
      "믹스 커피", "블랙 커피", "누룽지차", "루이보스차", "종이컵", "비닐장갑", "일회용접시(큰,작)", "일회용그릇",
      "생수300ml", "생수500ml", "생수통18.9L", "페이퍼타월", "두루마리휴지", "각티슈", "물티슈", "락스세제",
      "앞치마", "종량제봉투50L", "검은비닐봉투", "지퍼백(소,중,대)", "크린백(소,중,대)", "코팅필름", "A4 용지", "B4 용지",
    ]);
    const ledger = officeChecklistItems.map(row => item(row.name));
    expect(new Set(officeChecklistItems.map(row => row.id)).size).toBe(24);
    for (const [index, entry] of officeChecklistItems.entries()) {
      expect(officeChecklistMatches(entry, ledger)).toEqual([ledger[index]]);
    }
  });

  it("keeps all eligible packages available for a purchaser and excludes accessories or archived records", () => {
    const coffee = item("[동서] 맥심 모카골드 커피믹스 280개입");
    const small = item("믹스커피 30개입");
    expect(matches("mix-coffee", coffee, small, item("믹스 커피 보관함"), item("블랙 커피"), item("믹스커피", "", false)))
      .toEqual([coffee, small]);
    expect(matches("paper-cup", item("종이컵 홀더"), item("140000"))).toEqual([]);
  });

  it("requires the specified volume and rejects missing, conflicting or partial numeric matches", () => {
    const water = item("생수", "0.3 L 24병");
    const wasteBag = item("종량제 쓰레기봉투 50L 10장(x10)");
    expect(matches("water-300ml", water, item("생수500ml"), item("생수"), item("생수 300ml", "500ml"))).toEqual([water]);
    expect(matches("waste-bag-50l", wasteBag, item("종량제봉투150L"), item("종량제봉투", "20L 50매"))).toEqual([wasteBag]);
  });

  it("matches plain paper and supported size variants without reclassifying another supply", () => {
    const paper = item("[한솔] 복사용지 A4 75g 500매*5봉(x5)");
    const legacyPaper = item("복사용지", "Ａ４");
    expect(matches("paper-a4", paper, legacyPaper, item("라벨용지 A4"), item("B4 용지"), item("용지 A40")))
      .toEqual([paper, legacyPaper]);
    const middleBag = item("지퍼백 (중형) 50매");
    expect(matches("zip-bag", middleBag)).toEqual([middleBag]);
    expect(matches("disposable-plate", item("일회용접시 중형"), item("일회용접시", "중형 50매"))).toEqual([]);
  });
});
