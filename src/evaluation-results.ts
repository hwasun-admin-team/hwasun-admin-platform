import { satisfactionHeaders, monitoringHeaders } from "./evaluation-schema";
export type EvaluationKind = "satisfaction" | "monitoring";
export type EvaluationData = {
  kind: EvaluationKind;
  headers: string[];
  rows: string[][];
  sourceName: string;
  issues: number;
};
/** Strict bounded quoted TSV/CSV parser; embedded newlines remain in a single response. */
export function evaluationRows(text: string): string[][] {
  if (text.length > 2 * 1024 * 1024)
    throw Error("2MB 이내의 결과 표를 선택하세요.");
  text = text.replace(/^\uFEFF/, "");
  const delimiter = text.split(/\r?\n/)[0].includes("\t") ? "\t" : ",";
  let rows: string[][] = [],
    row: string[] = [],
    cell = "",
    quoted = false,
    closed = false;
  const field = () => {
    row.push(cell);
    cell = "";
    closed = false;
  };
  const finish = () => {
    field();
    if (row.some((c) => c.trim())) rows.push(row);
    row = [];
    if (rows.length > 10001) throw Error("응답 행수 초과");
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
        closed = true;
      } else cell += c;
    } else if (c === delimiter) field();
    else if (c === "\r" || c === "\n") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      finish();
    } else if (c === '"' && !cell && !closed) quoted = true;
    else {
      if (closed && !/\s/.test(c)) throw Error("따옴표 구분을 확인하세요.");
      if (!closed) cell += c;
    }
    if (cell.length > 20000 || row.length > 50)
      throw Error("셀 크기·열수 초과");
  }
  if (quoted) throw Error("닫히지 않은 따옴표가 있습니다.");
  if (cell || row.length || closed) finish();
  return rows;
}
const norm = (s: string) => s.replace(/\s+/g, "").replace(/^\uFEFF/, "");
export function parseEvaluation(
  text: string,
  kind: EvaluationKind,
  sourceName = "결과 표",
): EvaluationData {
  const [headers, ...rows] = evaluationRows(text);
  return parseEvaluationTable(headers, rows, kind, sourceName);
}
export function parseEvaluationTable(
  headers: readonly string[] | undefined,
  table: readonly (readonly string[])[],
  kind: EvaluationKind,
  sourceName: string,
): EvaluationData {
  const expected =
    kind === "satisfaction" ? satisfactionHeaders : monitoringHeaders;
  const rankColumn =
    kind === "monitoring"
      ? (headers?.findIndex((h) => /^(직급|직위|직책)$/.test(h.trim())) ?? -1)
      : -1;
  const indices = expected.map(
    (h, i) =>
      headers?.findIndex(
        (actual) =>
          norm(actual) === norm(h) ||
          (kind === "monitoring" &&
            i === 6 &&
            rankColumn >= 0 &&
            /^(모니터링자|평가자|성명|이름)$/.test(actual.trim())),
      ) ?? -1,
  );
  if (
    !headers ||
    indices.some((i) => i < 0) ||
    new Set(indices).size !== expected.length ||
    headers.length !== expected.length + (rankColumn >= 0 ? 1 : 0)
  )
    throw Error(
      "선택한 조사와 결과 표의 열 제목이 다릅니다. 원본 표를 확인하세요.",
    );
  let issues = 0;
  const rows = table.map((r) => {
    if (r.length > headers.length || r.length < headers.length - 1)
      throw Error("결과 표 열수가 다릅니다. 원본 TSV/CSV를 확인하세요.");
    if (r.length !== headers.length) issues++;
    const canonical = indices.map((i) => r[i] || "");
    if (rankColumn >= 0) canonical.push(r[rankColumn] || "");
    return canonical;
  });
  const canonicalHeaders = [...expected, ...(rankColumn >= 0 ? ["직급"] : [])];
  return { kind, headers: canonicalHeaders, rows, sourceName, issues };
}
export function evaluationSummary(data: EvaluationData) {
  const count = data.kind === "satisfaction" ? 6 : 10,
    max = data.kind === "satisfaction" ? 5 : 10;
  const indices = Array.from({ length: count }, (_, i) =>
    data.headers.findIndex((h) => new RegExp("^" + (i + 1) + "[.]").test(h)),
  );
  const scores = data.rows.map((r) =>
    indices.map((i) =>
      r[i].trim() !== "" &&
      Number.isInteger(Number(r[i])) &&
      Number(r[i]) >= 1 &&
      Number(r[i]) <= max
        ? Number(r[i])
        : null,
    ),
  );
  const questions = indices.map((index, j) => {
    const values = scores
      .map((r) => r[j])
      .filter((n): n is number => n !== null);
    return {
      label: data.headers[index],
      count: values.length,
      mean: values.length
        ? values.reduce((a, b) => a + b, 0) / values.length
        : null,
      distribution: Array.from(
        { length: max },
        (_, n) => values.filter((v) => v === n + 1).length,
      ),
    };
  });
  const complete = scores
    .filter((r) => r.every((n) => n !== null))
    .map((r) => (r as number[]).reduce((a, b) => a + b, 0));
  const courses = [...new Set(data.rows.map((r) => r[1]))].sort((a, b) =>
    a.localeCompare(b, "ko"),
  );
  return {
    responses: data.rows.length,
    courses,
    questions,
    complete: complete.length,
    totalMean: complete.length
      ? complete.reduce((a, b) => a + b, 0) / complete.length
      : null,
    invalid: scores.filter((r) => r.some((n) => n === null)).length,
  };
}
