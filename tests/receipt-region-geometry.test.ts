import { describe, expect, it } from "vitest";
import {
  boundPoint, containsReceiptRegion, drawBounds, moveBounds, regionBounds, regionWithinReceiptBound, resizeCorner, selectionRegion,
  type Bounds,
} from "../src/receipt-region-geometry";

const table = { page: 2, x: .2, y: .25, width: .6, height: .5 };
const frame = regionBounds(table);
const box: Bounds = { left: 28, top: 38, right: 42, bottom: 44 };

describe("원본 페이지 기준의 품목표·셀 선택 범위", () => {
  it("표 기준의 기본 셀 위치를 해당 쪽의 OCR 좌표로 변환한다", () => {
    const mark = regionWithinReceiptBound(table, { x: .5, y: .5, width: .25, height: .1 });
    expect(mark).toEqual({ page: 2, x: .5, y: .5, width: .15, height: .05 });
    expect(containsReceiptRegion(table, mark)).toBe(true);
    expect(containsReceiptRegion(table, { ...mark, page: 1 })).toBe(false);
  });

  it("섞인 쪽, 표 밖의 원본 좌표, 빈 좌표, 뒤집히거나 크기가 없는 선택을 읽지 않는다", () => {
    for (const candidate of [{ ...table, page: 0 }, { ...table, x: .19 }, { ...table, height: .51 }, { ...table, y: NaN }, { ...table, width: 0 }]) {
      expect(containsReceiptRegion(table, candidate)).toBe(false);
    }
    for (const values of [{ ...box, right: "" as const }, { ...box, right: 27 }, { ...box, top: 44 }, { ...box, right: 95 }]) {
      expect(selectionRegion(2, values, .05, table)).toBeNull();
    }
    expect(selectionRegion(1, box, .05, table)).toBeNull();
    expect(selectionRegion(2, frame, .05, table)).toEqual(table);
  });

  it("모서리와 테두리 이동의 끝점은 표 안에 남고 이동할 때 셀 크기를 보존한다", () => {
    expect(boundPoint({ x: -200, y: 120 }, frame)).toEqual({ x: 20, y: 75 });
    expect(moveBounds(box, -500, 200, frame)).toEqual({ left: 20, top: 69, right: 34, bottom: 75 });
    expect(resizeCorner(box, "top-right", 400, -400, .05, frame)).toEqual({ ...box, top: 25, right: 80 });
    expect(resizeCorner(box, "bottom-left", 400, -400, .05, frame)).toEqual({ ...box, bottom: 38.05, left: 41.95 });
  });

  it("양방향 드래그에서 동일한 밑줄 위의 실제 OCR 띠를 만들고 이웃 행까지 걸친 제스처는 거절한다", () => {
    const first = { x: 30, y: 55 }, last = { x: 60, y: 55.5 };
    expect(drawBounds(first, last, frame, 4)).toEqual({ left: 30, right: 60, top: 51, bottom: 55.5 });
    expect(drawBounds(last, first, frame, 4)).toEqual(drawBounds(first, last, frame, 4));
    const excessive = drawBounds(first, { x: 44, y: 70 }, frame, 4);
    expect(selectionRegion(2, excessive, .05, table)).toBeNull();
    const topEdge = drawBounds({ x: 25, y: 26 }, { x: 91, y: 26 }, frame, 8);
    expect(topEdge).toEqual({ left: 25, right: 80, top: 25, bottom: 26 });
  });

  it("일반 박스 드래그는 테두리에서 멈추고 수평선이나 클릭은 영역으로 만들지 않는다", () => {
    expect(drawBounds({ x: 72, y: 65 }, { x: -100, y: 5 }, frame)).toEqual({ left: 20, right: 72, top: 25, bottom: 65 });
    const first = { x: 42, y: 54 };
    expect(selectionRegion(2, drawBounds(first, { x: 68, y: 54 }, frame), .05, table)).toBeNull();
    expect(selectionRegion(2, drawBounds(first, first, frame, 3), .05, table)).toBeNull();
  });
});
