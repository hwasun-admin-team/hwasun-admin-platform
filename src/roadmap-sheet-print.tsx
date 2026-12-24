import type { SheetCategory, SheetItem, SheetPerson } from "./roadmap-sheet-model";
import "./roadmap-sheet-print.css";

type PrintProps = {
  categories: readonly SheetCategory[];
  items: readonly SheetItem[];
  people: readonly SheetPerson[];
  blank: boolean;
};

// Keep even a single large entry in printable rows. The browser handles page
// boundaries using the actual font metrics. Explicit newlines cost a full line.
function parts(text: string, columns: number, lines: number) {
  const limit = columns * lines;
  if (text.length <= limit && !/[\r\n]/.test(text)) return [text];
  const result: string[] = [];
  let chunk = "", used = 0;
  for (const character of text.replace(/\r\n?/g, "\n")) {
    chunk += character;
    used += character === "\n" ? columns : 1;
    if (used >= limit || (used >= limit * 0.85 && /\s/u.test(character))) {
      result.push(chunk);
      chunk = "";
      used = 0;
    }
  }
  if (chunk) result.push(chunk);
  return result;
}

function entryRows(item: SheetItem, number: number, category?: string, person?: SheetPerson) {
  const area = parts(category?.trim() || "분야 미지정", 10, 6);
  const title = parts(item.title.trim() || "제목 미입력", 10, 10);
  const idea = parts(item.idea.trim() || "—", 18, 16);
  const team = parts(item.team.trim() || "팀 미배정", 7, 8);
  const name = parts(person?.name.trim() || (item.assigneeId ? "이름 확인 필요" : "담당자 미배정"), 7, 8);
  const count = Math.max(area.length, title.length, idea.length, team.length, name.length);
  return Array.from({ length: count }, (_, index) => (
    <tr key={item.id + "-" + index} className="rs-print-entry">
      <th scope="row">
        <span className="rs-print-number">{number}번{index > 0 && " 계속"} · {item.priority}</span>
        {area[index] && <span className="rs-print-area">{area[index]}</span>}
        {title[index] && <strong>{title[index]}</strong>}
      </th>
      <td>{idea[index]}</td>
      <td>{team[index]}{name[index] && <strong>{name[index]}</strong>}</td>
      <td>{item.dueOn || "기한 미정"}<strong>{item.status}</strong></td>
    </tr>
  ));
}

export function RoadmapSheetPrint({ categories, items, people, blank }: PrintProps) {
  const areas = new Map(categories.map(category => [category.id, category.title]));
  const staff = new Map(people.map(person => [person.id, person]));
  return (
    <div className="rs-print" lang="ko">
      <table aria-label="기관 과제 발굴·업무 배분표">
        <colgroup>
          <col style={{ width: "25%" }} />
          <col style={{ width: "41%" }} />
          <col style={{ width: "17%" }} />
          <col style={{ width: "17%" }} />
        </colgroup>
        <thead>
          <tr>
            <td colSpan={4} className="rs-print-head">
              <div className="rs-print-line">
                <h1>기관 과제 발굴·업무 배분표</h1>
                <span>화순장애인평생교육원</span>
              </div>
              {blank ? (
                <div className="rs-print-line rs-print-fields">
                  <span>작성일　　　년　　월　　일</span>
                  <span>팀<i /></span>
                  <span>작성자<i /></span>
                </div>
              ) : (
                <div className="rs-print-line">
                  <span>현재 목록 · 총 {items.length}건</span>
                  <span>{["구상", "진행", "완료"].map(status =>
                    status + " " + items.filter(item => item.status === status).length + "건").join("　·　")}</span>
                </div>
              )}
            </td>
          </tr>
          <tr>
            <th scope="col">기관 과제·분야</th>
            <th scope="col">아이디어·다음 행동</th>
            <th scope="col">담당 팀·이름</th>
            <th scope="col">기한·상태</th>
          </tr>
        </thead>
        <tbody>
          {blank ? (
            <>
              {Array.from({ length: 8 }, (_, index) => (
                <tr key={index} className="rs-print-blank">
                  <th scope="row">{index + 1}</th><td /><td /><td />
                </tr>
              ))}
              <tr>
                <td colSpan={4} className="rs-print-notes">
                  <div className="rs-print-line rs-print-fields">
                    <span>먼저 실행할 과제<i /></span>
                    <span>첫 점검일　　　월　　일</span>
                  </div>
                </td>
              </tr>
            </>
          ) : items.length ? (
            items.flatMap((item, index) => entryRows(item, index + 1, areas.get(item.categoryId), staff.get(item.assigneeId)))
          ) : (
            <tr><td colSpan={4}>현재 목록에 과제가 없습니다.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
