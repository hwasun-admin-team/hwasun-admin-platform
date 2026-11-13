import type { OpsProgram } from "./operations-types";
import { escapeText as esc } from "./practical-workspace";

export type Engagement = "internal" | "external" | "unspecified";
export const educationAreas = ["기초문해", "학력보완", "직업능력", "문화예술", "인문교양", "시민참여"] as const;
export const areaColors = ["#e53935", "#f57c00", "#fdd835", "#43a047", "#1e88e5", "#3949ab", "#8e24aa"];
export const dayColors = ["#ba3434", "#bb611d", "#927200", "#258052", "#326cb7"];
export function specialProgram(p: OpsProgram): boolean { return p.category === "기타" || p.room.trim() === "외부" || /^특강\s*[:：]/.test(p.title); }
export function programVenue(p: OpsProgram): string {
 if(specialProgram(p))return "화순장애인평생교육원";
 const rooms=p.room.split(/[,，]/).map(s=>s.trim().replace(/^강의실\s*/,""));
 return rooms.length===3&&["1","2","3"].every(n=>rooms.includes(n)) ? "강의실1~3" : p.room||"강의실 미입력";
}
export function timeBand(p: Pick<OpsProgram, "startTime" | "endTime">): string { return p.startTime >= "12:00" ? "오후" : p.endTime > "12:00" ? "오전·오후" : "오전"; }
export function curriculumStats(rows: { id: string; data: OpsProgram }[], engagement: ReadonlyMap<string, Engagement> | null) {
  const areas = [...educationAreas, "기타·미분류"].map(label => ({ label, count: 0 }));
  const days = Array.from({ length: 5 }, (_, i) => ({ day: i + 1, internal: 0, external: 0, unknown: 0, total: 0 }));
  for (const row of rows) {
    const area = educationAreas.indexOf(row.data.category as typeof educationAreas[number]);
    areas[area < 0 ? 6 : area].count++;
    const day = days[row.data.weekday - 1]; if (!day) continue;
    const type = engagement?.get(row.id); day[type === "internal" ? "internal" : type === "external" ? "external" : "unknown"]++; day.total++;
  }
  return { total: rows.length, areas, days };
}
export function curriculumDashboard(rows: { id: string; data: OpsProgram }[], engagement: ReadonlyMap<string, Engagement> | null): string {
  const stats = curriculumStats(rows, engagement), percent = (n: number, total = stats.total) => total ? (n / total * 100).toFixed(1) : "0.0";
  let angle = 0;
  const slices = stats.areas.filter(a => a.count).map(a => { const start = angle; angle += a.count / stats.total * 360; return `${areaColors[stats.areas.indexOf(a)]} ${start}deg ${angle}deg`; });
  return `<section class="oe-curriculum-dashboard" aria-label="현재 조회 프로그램 통계"><div class="oe-area-chart"><h3>평생교육 6대 분류</h3><div class="oe-area-layout"><div class="oe-area-pie" role="img" aria-label="${esc(stats.areas.map(a => `${a.label} ${a.count}개 ${percent(a.count)}%`).join(", "))}" style="background:${slices.length ? `conic-gradient(${slices.join(",")})` : "#e3e8e6"}"></div><ul class="oe-area-legend">${stats.areas.map((area, i) => `<li><span class="oe-chart-dot" style="background:${areaColors[i]}"></span><span>${area.label}</span><strong>${area.count}개</strong><span>${percent(area.count)}%</span></li>`).join("")}</ul></div></div><div class="oe-engagement-chart"><h3>요일별 내부·외부 강의</h3><p class="oe-chart-key">■ 내부 <span>■ 외부</span> <small>■ 미확인</small></p>${stats.days.map((d, i) => `<div class="oe-day-stat"><strong style="color:${dayColors[i]}">${["월", "화", "수", "목", "금"][i]}</strong><div><div class="oe-ratio-bar" role="img" aria-label="${["월", "화", "수", "목", "금"][i]}요일: 내부 ${d.internal}개, 외부 ${d.external}개, 미확인 ${d.unknown}개"><i style="width:${percent(d.internal, d.total)}%"></i><i style="width:${percent(d.external, d.total)}%"></i><i style="width:${percent(d.unknown, d.total)}%"></i></div><small>내부 ${d.internal} (${percent(d.internal, d.total)}%) · 외부 ${d.external} (${percent(d.external, d.total)}%) · 미확인 ${d.unknown}</small></div></div>`).join("")}</div><p class="oe-dashboard-basis">현재 검색·학기·요일·활성 조건의 프로그램 편성 ${stats.total}개 기준입니다. 같은 과목의 다른 요일·시간 편성은 각각 셉니다. 내부·외부는 연결된 강사 명부의 구분을 사용하며 미확인을 임의 분류하지 않습니다.</p>${stats.days.some(d=>d.unknown) ? `<p class="oe-dashboard-basis">미확인 ${stats.days.reduce((sum,d)=>sum+d.unknown,0)}개 편성: 담당 강사의 ‘강사 구분’이 미정이거나 명부 연결을 확인하지 못했습니다. <button type="button" data-go="강사·계약">강사 구분·연결 확인</button></p>` : ""}</section>`;
}
