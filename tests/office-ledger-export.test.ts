import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { ledgerFile } from "../src/office-ledger-export";
import { type LedgerKind, type LedgerRecord, type LedgerValues } from "../src/office-ledger-model";

const today = "2026-12-16";
const common = { title: "합성 자료", date: "2026-12-14", owner: "업무 담당", note: "내부 메모 제외" };
const incoming = { ...common, direction: "수신", status: "접수", number: "A-301", agency: "발신 기관", due: "2026-12-15" };
const planned = { ...common, place: "교육실", status: "배치 예정", code: "AB01", planStart: "09:00", planEnd: "10:00" };
const active = { ...planned, status: "활동 확인", start: "09:15", end: "10:10", rest: "5", checked: today, evidence: "현장 확인 기록" };
const repair = { ...common, facility: "본관", place: "2층", status: "수리 중", due: "2026-12-15" };
const followUp = { ...repair, status: "재점검 보완", actionDate: "2026-12-15", action: "정비 완료", checked: today,
  reviewer: "재점검 담당", evidence: "보완 사항 확인" };

function record(values: LedgerValues, i: number): LedgerRecord {
  return { id: "10000000-0000-4000-8000-" + String(i).padStart(12, "0"), revision: 2, reason: "내부 정정 사유",
    updatedAt: today + "T12:34:00Z", assigneeId: "ffffffff-ffff-4fff-8fff-ffffffffffff", values };
}

async function read(kind: LedgerKind, values: LedgerValues[]) {
  const file = ledgerFile(kind, values.map(record), today);
  const zip = unzipSync(new Uint8Array(await file.arrayBuffer()));
  const all = Object.values(zip).map(v => strFromU8(v)).join("\n");
  const sheet = strFromU8(zip["xl/worksheets/sheet1.xml"]);
  return { file, all, sheet, book: strFromU8(zip["xl/workbook.xml"]) };
}

describe("데이터가 있는 업무대장 엑셀", () => {
  for (const [kind, name, last, example] of [
    ["official", "공문수발", "N", incoming],
    ["safety", "시설점검", "O", repair],
    ["volunteer", "봉사시간", "P", planned],
  ] as const) {
    it(name + "은 확인한 기록만 A4 가로로 내보내고 기밀 메모와 식별자를 제외한다", async () => {
      const { file, all, book, sheet } = await read(kind, [example]);
      expect(file.name).toBe(name + "_" + today + ".xlsx");
      expect(file.type).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      expect(book).toContain("'" + name + "'!$A$1:$" + last + "$5");
      expect(book).toContain("'" + name + "'!$1:$4");
      expect(sheet).toContain('paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"');
      expect(sheet).toContain('state="frozen"');
      expect(sheet).toContain('<autoFilter ref="A4:' + last + '5"');
      expect(sheet).toContain("합성 자료");
      expect(sheet).toContain("내보낸 기록 1건");
      expect(sheet).toContain("대장번호");
      expect(sheet).toContain(({official:"D",safety:"S",volunteer:"V"})[kind]+"-00000-00000");
      expect(all).not.toMatch(/내부 메모 제외|내부 정정 사유|10000000-0000-|ffffffff-ffff-|12:34:00Z/);
      expect(all).not.toMatch(/<f[ >]|hyperlink|externalLink|TargetMode|macro|vbaProject/i);
    });
  }

  it("사용자가 적은 기호와 링크 모양 문자열도 수식이나 XML로 실행되지 않는다", async () => {
    const { all, sheet } = await read("official", [{
      ...incoming, title: '=HYPERLINK("https://example.invalid/","보기")', agency: "기관</t><f>1+1</f>&",
      owner: "+123", receipt: "_x000a_표기", evidence: "문서 1\n확인 2",
    }]);
    expect(sheet).toContain('t="inlineStr"><is><t xml:space="preserve">=HYPERLINK(');
    expect(sheet).toContain("기관&lt;/t&gt;&lt;f&gt;1+1&lt;/f&gt;&amp;");
    expect(sheet).toContain("_x005F_x000a_표기");
    expect(sheet).toContain("문서 1\n확인 2");
    expect(all).not.toMatch(/<f[ >]|<hyperlink|TargetMode|<externalLink/);
  });

  it("공문은 미회신 기한, 실제 전달 결과·시각과 회신 문서번호를 구별한다", async () => {
    const delivered = { ...incoming, sentDate: today, sentTime: "13:45", evidence: "접수 자료", reply: "송부 53", status: "회신 완료" };
    const { sheet } = await read("official", [incoming, delivered,
      { ...delivered, status: "부분 발송", direction: "발신", due: "", reply: "" },
      { ...incoming, number: "B-55", due: today }]);
    for (const text of ["기한 경과 1건", "오늘 기한 1건", "부분 발송·반송 1건", "송부 53", "2026-12-16 13:45", "접수 자료", "종결"])
      expect(sheet).toContain(text);
  });

  it("재점검 완료만 미조치 기한에서 빼고 현장 대기와 보완을 구분한다", async () => {
    const { sheet } = await read("safety", [repair, { ...followUp, status: "재점검 대기" },
      followUp, { ...followUp, status: "재점검 완료" }]);
    for (const text of ["기한 경과 3건", "재점검 대기 1건", "보완 1건", "정비 완료", "재점검 담당", "보완 사항 확인"])
      expect(sheet).toContain(text);
  });

  it("봉사 대조용 여섯 열은 C:H에 두고 확인·발급 시간만 휴게를 제외하여 집계한다", async () => {
    const { sheet } = await read("volunteer", [planned, active,
      { ...active, status: "확인 보류" }, { ...active, status: "취소" },
      { ...active, start: "10:10", end: "10:50", rest: "0", status: "발급 기록", certificate: "외부 3" }]);
    for (const [ref, text] of [
      ["C4", "관리번호"], ["D4", "활동일"], ["E4", "상태"], ["F4", "시작"], ["G4", "종료"], ["H4", "제외(분)"],
      ["C6", "AB01"], ["D6", "2026-12-14"], ["E5", "예정"], ["E6", "확인"], ["E7", "보류"], ["E8", "취소"],
      ["E9", "확인"], ["F6", "09:15"], ["G6", "10:10"], ["N9", "외부 3"],
    ]) expect(sheet.split('r="' + ref + '"')[1].split("</c>")[0]).toContain(">" + text + "</t>");
    expect(sheet).toContain("포함 2건");
    expect(sheet).toContain("합계 90분");
    expect(sheet).toMatch(/r="H9"[^>]* t="n"><v>0<\/v>/);
    expect(sheet).toMatch(/r="P9"[^>]* t="n"><v>40<\/v>/);
    expect(sheet).toMatch(/r="F5" s="\d+"\/>/);
  });

  it("한 활동 안에 포함되는 짧은 기록도 모두 중복 보류하고 다른 관리번호와 인접한 활동은 합산한다", async () => {
    const { sheet } = await read("volunteer", [active,
      { ...active, code: "ab-01", start: "09:30", end: "09:40" },
      { ...active, start: "09:50", end: "10:02" },
      { ...active, code: "AB02" }, { ...active, start: "10:10", end: "10:50" }]);
    expect(sheet).toContain("포함 2건");
    expect(sheet).toContain("중복 보류 3건");
    expect(sheet).toContain("합계 85분");
  });

  it("불완전한 실제 기록은 전송하지 않고 빈 대장에 예시를 채우지 않는다", async () => {
    expect(() => ledgerFile("volunteer", [record({ ...active, rest: "" }, 1)], today)).toThrow();
    const { sheet } = await read("volunteer", []);
    expect(sheet).not.toContain("합성 자료");
    expect(sheet).toContain("내보낸 기록 0건");
    expect(sheet).toContain("합계 0분");
    expect(sheet).not.toContain("autoFilter");
  });
});
