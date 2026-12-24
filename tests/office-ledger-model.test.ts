import { describe, expect, it } from "vitest";
import { sortRows } from "../src/office-ledger-view";
import {
  defaultValues, dueDate, fieldsFor, isDone, seoulClock, statuses, validateLedger, volunteerMinutes,
  type LedgerKind, type LedgerRecord, type LedgerValues,
} from "../src/office-ledger-model";

const today = "2026-12-16";
const common = { title: "시험 기록", date: "2026-12-12", owner: "담당 부서" };
const received = { ...common, status: "접수", direction: "수신", number: "검토 A-01", agency: "가상 기관" };
const inspection = { ...common, facility: "교육관", place: "복도", status: "점검 예정" };
const scheduled = { ...common, place: "자료실", code: "AA-01", status: "배치 예정", planStart: "09:00", planEnd: "12:00" };
const verified = { ...scheduled, status: "활동 확인", start: "09:20", end: "11:50", rest: "15", checked: today, evidence: "출석 기록 1" };
const dispatched = { ...received, direction: "발신", status: "발송 완료", sentDate: today, sentTime: "12:30", evidence: "전송 기록 1" };
const repair = { ...inspection, status: "조치 필요", due: "2026-12-19" };
const rechecked = { ...repair, status: "재점검 완료", action: "정비", actionDate: "2026-12-13", reviewer: "시설 담당", checked: today, evidence: "점검표 1" };

function record(values: LedgerValues, id = "10000000-0000-4000-8000-000000000001"): LedgerRecord {
  return { values, id, revision: 1, assigneeId: null, updatedAt: today + "T00:00:00Z", reason: "최초 등록" };
}
function errors(kind: LedgerKind, values: LedgerValues, others: LedgerValues[] = [], previous?: LedgerRecord) {
  return validateLedger(kind, values, today, others.map(v => record(v)), previous);
}
const keys = (kind: LedgerKind, values: LedgerValues) => fieldsFor(kind, values).map(f => f.key);

describe("대장 공통 규칙", () => {
  it("수신은 제목만 적어도 기본 접수일·상태로 저장하고 발신 번호와 기관은 유지한다",()=>{
    const quick={date:today,direction:"수신",status:"접수",title:"운영 결과 제출",visibility:"private"};
    expect(errors("official",quick,[quick])).toEqual({});
    expect(errors("official",received,[quick])).toEqual({});
    expect(errors("official",{...quick,visibility:"public"})).toHaveProperty("visibility");
    expect(errors("official",{...quick,files:"../outside"})).toHaveProperty("files");
    const file="00000000-0000-4000-8000-000000000111";
    expect(errors("official",{...quick,files:file,visibility:"admin"})).toEqual({});
    expect(errors("official",{...quick,files:file+","+file})).toHaveProperty("files");
    expect(Object.keys(errors("official",{date:today,direction:"발신",status:"발신 준비",title:"회신"}))).toEqual(["number","agency","owner"]);
  });
  it("기한순으로 볼 때 먼저 처리할 업무가 완료·기한 미정 기록보다 앞에 온다", () => {
    const later=record({...received,due:"2026-12-20"}), earlier=record({...received,due:"2026-12-17"});
    const done=record(dispatched), unset=record(received);
    expect(sortRows([done,later,unset,earlier],"official","due")).toEqual([earlier,later,done,unset]);
    expect(sortRows([record(verified),record(scheduled)],"volunteer","due")[0].values.status).toBe("배치 예정");
  });
  it.each(["official", "safety", "volunteer"] as const)("상태별로 선택 항목과 필수 항목이 일치한다 (%s)", kind => {
    const initial = defaultValues(kind, today);
    const choices = statuses(kind);
    expect(initial.date).toBe(today);
    expect(initial.status).toBe(choices[0]);
    expect(new Set(choices).size).toBe(choices.length);
    for (const status of choices) {
      const v: LedgerValues = { ...initial, status };
      if (kind === "official" && !fieldsFor(kind, v).find(f => f.key === "status")!.options!.includes(status)) v.direction = "발신";
      const fields = fieldsFor(kind, v);
      const names = fields.map(f => f.key);
      expect(new Set(names).size).toBe(names.length);
      expect(names).toEqual(expect.arrayContaining(["title", "date", "owner", "note", "evidence"]));
      expect(fields.find(f => f.key === "status")!.options).toContain(status);
      const missing = fields.filter(f => f.required && !v[f.key]).map(f => f.key);
      expect(Object.keys(errors(kind, v))).toEqual(missing);
    }
  });

  it("다른 대장 필드, 권한 정보, 빈 제목, 잘못된 날짜와 형식을 거절한다", () => {
    for (const invalid of [
      { code: "A01" }, { canWrite: "true" }, { creatorId: "" }, { title: "" }, { title: "  " }, { title: "제목\n둘" },
      { owner: "앞\u202e뒤" }, { agency: "빈칸 " }, { status: "작성 완료" }, { status: "발송 완료" }, { direction: "접수" },
      { date: "2026-02-29" }, { date: "2026-13-01" }, { date: "26-1-1" }, { date: "2026-12-17" },
      { receipt: null }, { due: false }, { owner: 1 }, { status: {} },
    ]) {
      expect(Object.keys(errors("official", { ...received, ...invalid } as unknown as LedgerValues))).not.toHaveLength(0);
    }
    expect(errors("official", { ...received, date: "2024-02-29", due: "" })).toEqual({});
  });

  it("긴 문장에는 줄바꿈을 허용하고 항목별 최대 글자 수를 적용한다", () => {
    const note = "가\n" + "나".repeat(498);
    expect(errors("official", { ...received, title: "문".repeat(120), note })).toEqual({});
    const tooLong = errors("official", { ...received, number: "기".repeat(121), note: note + "가" });
    expect(Object.keys(tooLong).sort()).toEqual(["note", "number"]);
    expect(errors("official", { ...received, evidence: "갑\t을" })).toHaveProperty("evidence");
  });

  it("취소한 항목은 기한과 인정 시간 계산에서 빠진다", () => {
    for (const kind of ["official", "safety", "volunteer"] as const) {
      const cancelled = { ...verified, due: today, status: "취소" };
      expect(isDone(kind, cancelled)).toBe(true);
      expect(dueDate(kind, cancelled)).toBe("");
      expect(volunteerMinutes(cancelled)).toBe(0);
    }
  });

  it("한국 시각을 기준으로 당일 실제 전달·활동 종료 시각을 확인한다", () => {
    expect(seoulClock(new Date("2026-12-15T15:00:00Z"))).toBe("00:00");
    const now = seoulClock(new Date("2026-12-16T02:49:59Z"));
    expect(now).toBe("11:49");
    const active = { ...verified, date: today };
    expect(validateLedger("official", dispatched, today, [], undefined, now)).toHaveProperty("sentTime");
    expect(validateLedger("official", dispatched, today, [], undefined, "12:30")).toEqual({});
    expect(validateLedger("volunteer", active, today, [], undefined, now)).toHaveProperty("end");
    expect(validateLedger("volunteer", active, today, [], undefined, "11:50")).toEqual({});
    expect(validateLedger("volunteer", verified, today, [], undefined, now)).toEqual({});
  });
});

describe("공문수발", () => {
  it("접수·배부만으로 회신이나 마감이 확정되지 않는다", () => {
    expect(errors("official", received)).toEqual({});
    expect(dueDate("official", received)).toBe("");
    expect(dueDate("official", { ...received, status: "배부", due: today })).toBe(today);
    expect(errors("official", { ...received, due: "2026-12-19" })).toEqual({});
    expect(errors("official", { ...received, due: "2026-12-11" })).toHaveProperty("due");
    expect(keys("official", received)).not.toContain("sentTime");
    expect(keys("official", { ...received, status: "회신 완료" })).toEqual(expect.arrayContaining(["reply", "sentDate", "sentTime"]));
    const reply = { ...dispatched, direction: "수신", status: "회신 완료", due: today };
    expect(errors("official", reply)).toHaveProperty("reply");
    expect(errors("official", { ...reply, reply: "회신 3" })).toEqual({});
    expect(dueDate("official", { ...reply, reply: "회신 3" })).toBe("");
    expect(errors("official", { ...received, status: "회신 불필요" })).toHaveProperty("evidence");
  });

  it.each(["부분 발송", "반송", "발송 완료"])("전달 시점과 근거를 요구하고 실제 완료만 종결한다 (%s)", status => {
    const v = { ...dispatched, status };
    expect(errors("official", v)).toEqual({});
    expect(isDone("official", v)).toBe(status === "발송 완료");
    expect(errors("official", { ...v, evidence: "" })).toHaveProperty("evidence");
    expect(errors("official", { ...v, sentDate: "" })).toHaveProperty("sentDate");
    expect(errors("official", { ...v, sentTime: "24:00" })).toHaveProperty("sentTime");
    expect(errors("official", { ...v, sentDate: "2026-12-11" })).toHaveProperty("sentDate");
    expect(errors("official", { ...v, sentDate: "2026-12-17" })).toHaveProperty("sentDate");
  });

  it("번호는 연도·방향·기관별, 내부 처리번호는 연도별로 대조한다", () => {
    const v = { ...received, agency: "가상기관", number: "검토 a-01", receipt: "ABC 123" };
    expect(errors("official", v, [received])).toHaveProperty("number");
    expect(errors("official", v, [received], record(received))).toEqual({});
    expect(errors("official", v, [{ ...received, agency: "다른 기관" }])).toEqual({});
    expect(errors("official", v, [dispatched])).toEqual({});
    expect(errors("official", v, [{ ...dispatched, receipt: "abc123" }])).toHaveProperty("receipt");
    expect(errors("official", v, [{ ...v, date: "2025-12-12" }])).toEqual({});
    expect(errors("official", v, [{ ...received, status: "취소" }])).toHaveProperty("number");
  });
});

describe("시설·안전", () => {
  it("예정일은 미래도 허용하며 미점검과 해당 없음은 별도 사유가 필요하다", () => {
    const later = { ...inspection, date: "2027-01-01" };
    expect(errors("safety", later)).toEqual({});
    expect(dueDate("safety", later)).toBe(later.date);
    expect(errors("safety", { ...later, status: "정상" })).toHaveProperty("date");
    for (const status of ["미점검", "해당 없음"]) {
      expect(errors("safety", { ...inspection, status })).toHaveProperty("note");
      expect(errors("safety", { ...inspection, status, note: "현장 확인 불가" })).toEqual({});
      expect(isDone("safety", { ...inspection, status })).toBe(status === "해당 없음");
    }
  });

  it.each(["조치 필요", "수리 중", "재점검 대기", "재점검 보완"])("미조치 건을 바로 정상으로 바꿔 종결할 수 없다 (%s)", status => {
    const v = { ...rechecked, status };
    expect(isDone("safety", v)).toBe(false);
    expect(dueDate("safety", v)).toBe(repair.due);
    expect(errors("safety", { ...v, due: "" })).toHaveProperty("due");
    const previous = record(v);
    for (const forbidden of ["점검 예정", "정상", "해당 없음", "미점검"]) {
      expect(errors("safety", { ...inspection, status: forbidden, note: "사유" }, [], previous)).toHaveProperty("status");
    }
    expect(errors("safety", { ...inspection, status: "취소" }, [], previous)).toEqual({});
    expect(errors("safety", rechecked, [], previous)).toEqual({});
  });

  it("조치 후 현장 재점검을 거친 기록만 완료한다", () => {
    for (const key of ["action", "actionDate", "reviewer", "checked", "evidence"]) {
      expect(errors("safety", { ...rechecked, [key]: "" })).toHaveProperty(key);
      expect(errors("safety", { ...rechecked, status:"재점검 보완", [key]: "" })).toHaveProperty(key);
    }
    for (const [key, date] of [["due", "2026-12-11"], ["actionDate", "2026-12-11"], ["checked", "2026-12-12"],
      ["checked", "2026-12-17"], ["next", "2026-12-12"]]) {
      expect(errors("safety", { ...rechecked, [key]: date })).toHaveProperty(key);
    }
    expect(dueDate("safety", rechecked)).toBe("");
    expect(isDone("safety", rechecked)).toBe(true);
  });
});

describe("자원봉사", () => {
  it("활동 확인과 발급 기록만 실제 시간에서 휴게를 뺀다", () => {
    expect(errors("volunteer", scheduled)).toEqual({});
    expect(errors("volunteer", verified)).toEqual({});
    expect(volunteerMinutes(verified)).toBe(135);
    expect(volunteerMinutes({ ...verified, rest: "0" })).toBe(150);
    expect(errors("volunteer", { ...verified, status: "발급 기록" })).toHaveProperty("certificate");
    const issued = { ...verified, status: "발급 기록", certificate: "확인 3" };
    expect(errors("volunteer", issued)).toEqual({});
    expect(volunteerMinutes(issued)).toBe(135);
    for (const status of ["배치 예정", "확인 보류", "취소"]) {
      expect(volunteerMinutes({ ...verified, status })).toBe(0);
    }
    expect(keys("volunteer", scheduled)).not.toContain("start");
    expect(keys("volunteer", verified)).toContain("checked");
  });

  it("계획은 실제 시각이 아니며 빈 휴게시간은 0분으로 처리하지 않는다", () => {
    expect(errors("volunteer", { ...scheduled, status: "활동 확인" })).toMatchObject({
      start: expect.any(String), end: expect.any(String), rest: expect.any(String), checked: expect.any(String), evidence: expect.any(String),
    });
    for (const rest of ["", "-1", "1.5", "00", "150", "10000"]) {
      expect(errors("volunteer", { ...verified, rest })).toHaveProperty("rest");
      expect(volunteerMinutes({ ...verified, rest })).toBe(0);
    }
    expect(errors("volunteer", { ...scheduled, status: "확인 보류", rest: "0" })).toHaveProperty("rest");
  });

  it("관리번호와 당일 시간대, 활동·확인일 순서를 확인한다", () => {
    for (const code of ["이름", "123", "AB_01", "X-1234567", "ABCDEFG-001"]) {
      expect(errors("volunteer", { ...verified, code })).toHaveProperty("code");
    }
    for (const [key, value] of [["planEnd", ""], ["start", "9:00"], ["end", "09:20"], ["end", "00:10"],
      ["checked", "2026-12-11"], ["checked", "2026-12-17"], ["date", "2026-12-17"]]) {
      expect(errors("volunteer", { ...verified, [key]: value })).toHaveProperty(key);
    }
  });

  it("관리번호 표기가 달라도 같은 날 겹치는 배치를 찾고 예정과 실제 활동을 분리한다", () => {
    const other = { ...scheduled, code: "aa01", planStart: "11:00", planEnd: "12:30" };
    expect(errors("volunteer", scheduled, [other])).toHaveProperty("planStart");
    expect(errors("volunteer", verified, [other])).toEqual({});
    expect(errors("volunteer", scheduled, [{ ...other, planStart: "12:00" }])).toEqual({});
    expect(errors("volunteer", scheduled, [{ ...other, status: "취소" }])).toEqual({});
  });

  it("발급·실적의 시간 중복을 막되 인접한 활동, 다른 날과 자기 정정은 허용한다", () => {
    const other = { ...verified, status: "발급 기록", certificate: "확인 3", start: "08:55", end: "09:21", rest: "0" };
    expect(errors("volunteer", verified, [other])).toHaveProperty("start");
    expect(errors("volunteer", verified, [verified], record(verified))).toEqual({});
    for (const update of [{ end: "09:20" }, { code: "AA-02" }, { date: "2026-12-11" }, { status: "확인 보류" }]) {
      expect(errors("volunteer", verified, [{ ...other, ...update }])).toEqual({});
    }
  });
});
