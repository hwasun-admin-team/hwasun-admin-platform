const dayMilliseconds = 86_400_000;

// 우주항공청 월력요항과 이후 전국 단위 공휴일 지정 기준. 주말도 날짜별로 계산합니다.
// 2026: https://astro.kasi.re.kr/kor/life/post/almanac?year=2026
// 2026 노동절·제헌절: https://www.law.go.kr/lsInfoP.do?lsiSeq=285779
// 2027: https://www.kasa.go.kr/bbs/BBSMSTR_000000000018/view.do?nttId=B000000003234Li6nD2
const holidaysByYear: Readonly<Record<string, readonly string[]>> = {
  "2026": ["01-01", "02-16", "02-17", "02-18", "03-01", "03-02", "05-01", "05-05", "05-24", "05-25", "06-03", "06-06", "07-17", "08-15", "08-17", "09-24", "09-25", "09-26", "10-03", "10-05", "10-09", "12-25"],
  "2027": ["01-01", "02-06", "02-07", "02-08", "02-09", "03-01", "05-01", "05-03", "05-05", "05-13", "06-06", "07-17", "07-19", "08-15", "08-16", "09-14", "09-15", "09-16", "10-03", "10-04", "10-09", "10-11", "12-25", "12-27"],
};
const holidays = new Set(Object.entries(holidaysByYear).flatMap(([year, days]) => days.map(day => `${year}-${day}`)));

export function remainingKoreanBusinessDays(today: string, dueOn: string): number | null {
  if (dueOn <= today) return 0;
  const end = Date.parse(dueOn);
  const start = Date.parse(today) + dayMilliseconds;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;

  let remaining = 0;
  for (let day = start; day <= end; day += dayMilliseconds) {
    const date = new Date(day);
    const iso = date.toISOString().slice(0, 10);
    if (!Object.hasOwn(holidaysByYear, iso.slice(0, 4))) return null;
    const weekday = date.getUTCDay();
    if (weekday >= 1 && weekday <= 5 && !holidays.has(iso)) remaining++;
  }
  return remaining;
}
