export interface FoundationProgram {
  sourceId: string;
  title: string;
  category: string;
  academicYear: number;
  semester: 1 | 2;
  /** Original source encoding: Monday=1 through Friday=5. */
  weekday: 1 | 2 | 3 | 4 | 5;
  startTime: string;
  endTime: string;
  room: string;
  active: boolean;
  /** A source pattern only. No operational sessions are generated. */
  scheduleMode: "weekly" | "specific_dates";
  sessionDates: string[];
}

export interface FoundationProgramSource {
  provenance: { label: string; extractedAt: string; revision: number; sha256?: string };
  programs: FoundationProgram[];
}

export const programSourceMaximumBytes = 1024 * 1024;
const fail = (message: string): never => { throw new Error(message); };
const plain = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
function fields(value: unknown, allowed: readonly string[], required: readonly string[] = allowed): Record<string, unknown> {
  if (!plain(value) || Object.keys(value).some(key => !allowed.includes(key)) || required.some(key => !Object.hasOwn(value, key))) {
    return fail("프로그램 원본 형식이 아닙니다. 01 프로그램 JSON을 선택하고 개인정보·추가 필드가 없는지 확인하세요.");
  }
  return value;
}
function text(value: unknown, maximum: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > maximum || /[\u0000-\u001f\u007f]/.test(value)) return fail("프로그램 원문의 문자열 형식이나 길이를 확인하세요.");
  return value;
}
function integer(value: unknown, minimum: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || Number(value) < minimum || Number(value) > maximum) return fail("학년도·학기·개수·원본 revision 형식을 확인하세요.");
  return Number(value);
}
function date(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return fail("지정 날짜는 YYYY-MM-DD 형식이어야 합니다.");
  const parsed = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return fail("실제로 존재하는 지정 날짜를 확인하세요.");
  return value;
}
function time(value: unknown): string {
  if (typeof value !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return fail("시작·종료 시간은 HH:mm 형식이어야 합니다.");
  return value;
}

/** Parse only the nonpersonal source snapshot, never the design import preview or an operational command. */
export function parseProgramSource(input: string): FoundationProgramSource {
  if (typeof input !== "string" || input.length > programSourceMaximumBytes || new TextEncoder().encode(input).byteLength > programSourceMaximumBytes) {
    return fail("프로그램 JSON은 1 MiB 이하의 원본 파일을 선택하세요.");
  }
  let parsed: unknown;
  try { parsed = JSON.parse(input.replace(/^\uFEFF/, "")); } catch { return fail("프로그램 JSON을 읽지 못했습니다. 원본 파일 형식을 확인하세요."); }
  const root = fields(parsed, ["artifact_type", "schema_version", "institution", "provenance", "summary", "programs"]);
  if (root.artifact_type !== "verified_program_catalog_snapshot" || root.schema_version !== "1.0" || root.institution !== "화순장애인평생교육원") {
    return fail("이 교육원의 비개인 프로그램 원본 JSON 형식만 대조할 수 있습니다. 설계 미리보기는 등록 파일이 아닙니다.");
  }
  const provenance = fields(root.provenance, ["source_system", "source_kind", "source_project_ref", "table", "state_key", "json_path", "filter", "source_revision", "source_state_updated_at", "extracted_at", "extracted_at_kst", "access_scope", "excluded", "observation_limit"], ["source_system", "filter", "source_revision", "extracted_at_kst"]);
  if (provenance.source_system !== "hamkke-baeum-platform") return fail("프로그램 원본 시스템을 확인하세요.");
  for (const key of ["source_kind", "source_project_ref", "table", "state_key", "json_path", "source_state_updated_at", "extracted_at", "access_scope", "observation_limit"]) {
    if (Object.hasOwn(provenance, key)) text(provenance[key], 2000);
  }
  if (Object.hasOwn(provenance, "excluded") && (!Array.isArray(provenance.excluded) || provenance.excluded.length > 100 || provenance.excluded.some(value => typeof value !== "string" || value.length > 200))) {
    return fail("프로그램 원본의 개인정보 제외 설명 형식을 확인하세요.");
  }
  const scope = fields(provenance.filter, ["academic_year", "semester"]);
  const academicYear = integer(scope.academic_year, 2000, 2100);
  const semester = integer(scope.semester, 1, 2) as 1 | 2;
  const revision = integer(provenance.source_revision, 0, Number.MAX_SAFE_INTEGER);
  const extractedAt = text(provenance.extracted_at_kst, 80);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(extractedAt) || !Number.isFinite(Date.parse(extractedAt))) return fail("원본 추출 시각과 시간대 형식을 확인하세요.");
  date(extractedAt.slice(0, 10));
  if (!Array.isArray(root.programs) || root.programs.length < 1 || root.programs.length > 1000) return fail("프로그램 원본은 1~1,000개 항목을 대조할 수 있습니다.");
  const ids = new Set<string>();
  const programs = root.programs.map(value => {
    const row = fields(value, ["source_program_id", "title", "academic_year", "semester", "weekday", "start_time", "end_time", "room", "active", "category", "schedule_mode", "session_dates"]);
    const sourceId = text(row.source_program_id, 160);
    if (!/^program-[a-zA-Z0-9_-]+$/.test(sourceId) || ids.has(sourceId)) return fail("원본 프로그램 ID가 없거나 중복됐습니다. 이름이 같은 다른 요일 항목도 원본 ID를 보존하세요.");
    ids.add(sourceId);
    if (row.academic_year !== String(academicYear) || row.semester !== String(semester)) return fail("프로그램의 학년도·학기가 원본 조회 범위와 다릅니다.");
    if (typeof row.weekday !== "string" || !/^[1-5]$/.test(row.weekday)) return fail("원본 요일은 월=1부터 금=5까지 보존해야 합니다.");
    if (row.active !== "1" && row.active !== "0") return fail("활성 설정은 원본의 1 또는 0 값이어야 합니다.");
    const startTime = time(row.start_time), endTime = time(row.end_time);
    if (startTime >= endTime) return fail("시작 시간보다 늦은 종료 시간을 확인하세요.");
    let sessionDates: string[] = [];
    if (row.schedule_mode === "dates") {
      if (!Array.isArray(row.session_dates) || row.session_dates.length < 1 || row.session_dates.length > 366) return fail("날짜 지정 프로그램은 원본의 실제 날짜 목록이 필요합니다.");
      sessionDates = row.session_dates.map(date);
      if (new Set(sessionDates).size !== sessionDates.length) return fail("지정 날짜가 중복됐습니다.");
    } else if (row.schedule_mode !== null || row.session_dates !== null) return fail("요일 편성과 날짜 지정 형식을 구분해 주세요. 지정 날짜를 반복 수업으로 변환하지 않습니다.");
    return {
      sourceId, title: text(row.title, 200), category: text(row.category, 100), academicYear, semester,
      weekday: Number(row.weekday) as FoundationProgram["weekday"], startTime, endTime, room: text(row.room, 500),
      active: row.active === "1", scheduleMode: row.schedule_mode === "dates" ? "specific_dates" : "weekly", sessionDates,
    } satisfies FoundationProgram;
  });
  const summary = fields(root.summary, ["total", "source_active", "source_inactive", "active_specific_date", "active_legacy_weekly"]);
  const active = programs.filter(program => program.active);
  const expected = { total: programs.length, source_active: active.length, source_inactive: programs.length - active.length, active_specific_date: active.filter(program => program.scheduleMode === "specific_dates").length, active_legacy_weekly: active.filter(program => program.scheduleMode === "weekly").length };
  for (const key of Object.keys(expected) as (keyof typeof expected)[]) if (integer(summary[key], 0, 1000) !== expected[key]) return fail("원본 요약 건수와 실제 프로그램 목록이 다릅니다.");
  return { provenance: { label: `사용자 제공 함께배움 프로그램 원본 · ${academicYear}년 ${semester}학기`, extractedAt, revision }, programs };
}

export interface FoundationProgramDifference {
  added: FoundationProgram[];
  changed: { before: FoundationProgram; after: FoundationProgram }[];
  unchanged: FoundationProgram[];
  missing: FoundationProgram[];
  inactive: FoundationProgram[];
}

/** Stable source-ID reconciliation only: no insertion, automatic deletion, or activation occurs. */
export function compareProgramSources(current: FoundationProgramSource, incoming: FoundationProgramSource): FoundationProgramDifference {
  const before = new Map(current.programs.map(program => [program.sourceId, program]));
  const after = new Map(incoming.programs.map(program => [program.sourceId, program]));
  const result: FoundationProgramDifference = { added: [], changed: [], unchanged: [], missing: [], inactive: incoming.programs.filter(program => !program.active) };
  const signature = (program: FoundationProgram) => JSON.stringify([program.title, program.category, program.academicYear, program.semester, program.weekday, program.startTime, program.endTime, program.room, program.active, program.scheduleMode, [...program.sessionDates].sort()]);
  for (const program of incoming.programs) {
    const previous = before.get(program.sourceId);
    if (!previous) result.added.push(program);
    else if (signature(previous) === signature(program)) result.unchanged.push(program);
    else result.changed.push({ before: previous, after: program });
  }
  result.missing = current.programs.filter(program => !after.has(program.sourceId));
  return result;
}
