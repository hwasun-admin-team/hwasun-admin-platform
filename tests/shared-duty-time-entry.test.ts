import { expect, test } from "vitest";
import { defaultSharedDutyCalendar } from "../src/shared-staff-duty-api";
import { calendarSettingsError } from "../src/shared-duty-editor-fields";
import { dutyDurationEnd, parseDutyTime, stepDutyTime } from "../src/shared-duty-time-entry";

test("24시간 입력은 세 자리 또는 네 자리 숫자와 시·분 표기를 허용한다", () => {
  for (const [text, value] of [
    ["000", "00:00"], ["930", "09:30"], ["0930", "09:30"], ["9:30", "09:30"],
    ["09:07", "09:07"], ["1330", "13:30"], ["2250", "22:50"], ["2359", "23:59"],
  ]) expect(parseDutyTime(text)).toBe(value);
  for (const text of ["", "9", "12", "0:5", "9:3", "960", "2460", "2400", "12:60", "12.30", "12:305", " 오전 9시"]) {
    expect(parseDutyTime(text)).toBeNull();
  }
});

test("위·아래 화살표는 수동 입력한 분을 기준으로 5분씩 조정하고 날짜 경계를 넘지 않는다", () => {
  expect(stepDutyTime("09:07", 1)).toBe("09:12");
  expect(stepDutyTime("1000", -1)).toBe("09:55");
  expect(stepDutyTime("00:01", -1)).toBe("00:01");
  expect(stepDutyTime("23:59", 1)).toBe("23:59");
  expect(stepDutyTime("13:", 1)).toBeNull();
});

test("소요 시간은 직접 입력한 분을 보존하며 자정부터 다음 날임을 알려준다", () => {
  expect(dutyDurationEnd("930", 30)).toEqual({ end: "10:00", tomorrow: false });
  expect(dutyDurationEnd("09:07", 90)).toEqual({ end: "10:37", tomorrow: false });
  expect(dutyDurationEnd("2159", 120)).toEqual({ end: "23:59", tomorrow: false });
  expect(dutyDurationEnd("23:00", 60)).toEqual({ end: "00:00", tomorrow: true });
  expect(dutyDurationEnd("23:55", 30)).toEqual({ end: "00:25", tomorrow: true });
  expect(dutyDurationEnd("00:00", 30)).toEqual({ end: "00:30", tomorrow: false });
});

test("시작 시각이 없거나 유효하지 않으면 종료 시간을 자동 계산하지 않는다", () => {
  for (const start of [null, undefined, "", "23", "24:00", "18:60", "11:"]) {
    expect(dutyDurationEnd(start, 60)).toBeNull();
  }
  for (const duration of [NaN, -5, 0, 1.5, 1440]) expect(dutyDurationEnd("09:00", duration)).toBeNull();
});

test("미완성 시각은 적용할 수 없고, 시간 없음과 이틀에 걸친 업무는 허용한다", () => {
  const check = (startTime: string | null, endTime: string | null, startOn: string | null = null) =>
    calendarSettingsError({ ...defaultSharedDutyCalendar, startTime, endTime, startOn }, "2026-12-16");
  expect(check(null, null)).toBe("");
  expect(check(null, "08:47")).toBe("");
  expect(check("09:60", "17:00")).toContain("시작 시간");
  expect(check("10:00", "15:")).toContain("종료 시간");
  expect(check("22:00", "07:00")).toContain("종료 시간");
  expect(check("22:00", "07:00", "2026-12-15")).toBe("");
});
