import { describe, expect, it } from "vitest";
import {
  calendarWithShape, compareDotPriority, dutyCalendarOccurrences, dutyPriority, layoutCalendarWeek,
} from "../src/shared-duty-calendar-layout";
import { calendarDotPriority, calendarDotSignals } from "../src/shared-duty-calendar-signals";
import type { SharedDutyCalendarSettings } from "../src/shared-staff-duty-api";

const day = "2026-12-16";
const bounds = { start: day, end: "2026-12-18" };
const defaults = { startOn: null, color: null, recurring: true, repeat: "daily" } as const;
type Priority = SharedDutyCalendarSettings["importance"];
function dates(importance: Priority, priority?: Priority) {
  return dutyCalendarOccurrences({ dueOn: day, calendar: { ...defaults, importance, priority } }, undefined, bounds);
}

describe("달력의 업무 형태와 중요도", () => {
  it("기존 업무는 저장된 등급을 따르고 새 우선순위 설정은 기존 표시 형태에 영향을 주지 않는다", () => {
    expect(dutyPriority(undefined)).toBe("normal");
    for (const importance of ["low", "normal", "high"] as const) {
      expect(dutyPriority({ importance })).toBe(importance);
      const before = dates(importance);
      for (const priority of ["high", "normal", "low"] as const) {
        const after = dates(importance, priority);
        expect(after).toEqual(before);
      }
    }
    expect(dates("low", "high")[0]).toMatchObject({ shape: "dot", importance: "low" });
    expect(dates("high", "normal")[0]).toMatchObject({ shape: "bar", importance: "high" });
  });

  it("형태를 바꾼 뒤에도 중요도는 남는다", () => {
    const normal: SharedDutyCalendarSettings = { ...defaults, importance: "normal" };
    const dot = calendarWithShape(normal, "dot");
    expect(dot).toMatchObject({ importance: "low", priority: "normal" });
    const band = calendarWithShape({ ...dot, priority: "high" as const }, "bar");
    expect(band).toMatchObject({ importance: "high", priority: "high" });
    expect(calendarWithShape(band, "dot")).toMatchObject({ importance: "low", priority: "high" });
  });

  it("협조와 기한이 같을 때 중요도 때문에 점 업무의 표시 순서가 달라지지 않는다", () => {
    function item(name: string, priority: Priority, due: string | null, cooperation = false, done = false) {
      const signals = calendarDotSignals(due, day, done, "me", "sender", cooperation ? "me" : null);
      const interval = { ...dates("low", priority)[0], dotPriority: calendarDotPriority(signals, done), overdue: signals.deadline === "overdue" };
      return { entry: name, interval, done };
    }
    const rows = [item("마감", "normal", day), item("일반", "normal", null), item("협조", "normal", null, true),
      item("중요", "high", null), item("중요 마감", "high", day), item("완료", "high", day, true, true),
      item("기한 초과", "normal", "2026-12-15")];
    const expected = ["협조", "기한 초과", "마감", "중요 마감", "일반", "중요", "완료"];
    expect([...rows].sort((a, b) => compareDotPriority(a.interval, b.interval)).map(row => row.entry)).toEqual(expected);
    const week = layoutCalendarWeek(rows, "2026-12-13", 7);
    expect(week.dotRowsByColumn[3]?.dots.map(row => row.entry)).toEqual(expected);
  });
});
