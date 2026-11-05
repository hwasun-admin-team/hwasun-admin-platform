import access from "../projects/access/start.md?raw";
import roadmap from "../projects/roadmap/start.md?raw";
import templates from "../projects/templates/start.md?raw";
import education from "../projects/education/start.md?raw";
import inventory from "../projects/inventory/start.md?raw";
import operations from "../projects/operations/start.md?raw";
import type { State } from "./model";
const esc = (text: string) => text.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]!);
// These raw imports ship in browser assets: never place private data or credentials in start.md.
export const projectStarts = [
{id:'access',title:'가입·권한 기반',phase:'공통 기반',purpose:'공개 설계와 인증된 프로젝트 자료를 구분하고 확인된 역할에 맞는 접근을 검증합니다.',source:access},
{id:'roadmap',title:'마인드맵·공동 계획',phase:'공통 기반',purpose:'프로젝트 → 하위 사업 → 단계 → 작업의 관계와 기한을 한눈에 이해합니다.',source:roadmap},
{id:'templates',title:'공통양식·전자결재',phase:'1차 개발',purpose:'예산 항목·지출품의·검토·집행 기록·잔액과 공통 양식의 버전을 연결합니다.',source:templates},
{id:'education',title:'교육기록·제출 현황',phase:'1차 개발',purpose:'예정 수업을 기준으로 일지 제출·검토·확정과 미제출 여부를 확인합니다.',source:education},
{id:'inventory',title:'물품·바코드 재고',phase:'후속 계획',purpose:'관·항·목으로 분류한 물품의 입고와 출고를 빠르고 정확하게 기록합니다.',source:inventory},
{id:'operations',title:'운영 전환·품질',phase:'공통 기반',purpose:'개발 협업 공간과 실제 기관 운영 서비스를 구분해 안전하게 전환합니다.',source:operations}];
export function startIdFromHash(hash: string): string {
  return projectStarts.find(p => hash === `#start-${p.id}`)?.id || "";
}
export function foundationView(state: State, sharedVerified: boolean, hash = ""): string {
  return `<section class="foundation"><h1>사업 설계 · start.md</h1><p class="lead">교육일지와 예산의 첫 흐름을 각각 완성하고 강사비로 연결합니다. 사진·급식·구매·재고는 검증 후 차례로 넓힙니다.</p><p class="callout">합의한 개발 방향을 정리한 설계 나무입니다. 일정은 미정이며 역할 안내가 실제 작업 배정·계정 권한·기능 완료를 뜻하지 않습니다. 이 설계 화면은 사이트 공개 범위나 계정 권한을 변경하지 않습니다.</p><div class="foundation-root"><strong>화순 행정서비스 통합망</strong><span>DEV 공동제작 → 검증 → 별도 운영 전환</span></div><ol class="foundation-tree">${["공통 기반","1차 개발","후속 계획"].map(phase=>`<li><h2>${phase}</h2><ul>${projectStarts.filter(p=>p.phase===phase).map(p=>`<li><a href="#start-${p.id}" data-open-start="${p.id}">${esc(p.title)}</a><small>목표 기한: 미정</small></li>`).join("")}</ul></li>`).join("")}</ol><section class="card"><h2>실제 공용 작업</h2><p>${sharedVerified ? `조회한 작업 ${state.tasks.length}개. 기존 단계·상태 편집은 저장되지만 위 사업의 정식 배정이나 날짜 저장은 아직 없습니다.` : "로그인·프로젝트 권한을 확인한 뒤 실제 공용 작업을 조회합니다. 설계 문서에 내부 작업 자료를 넣지 않습니다."}</p><button data-go="로드맵">공용 작업 로드맵 열기</button></section><h2>하위 사업 시작 문서</h2><p class="warning">start.md는 브라우저 배포 자산에 포함됩니다. 로그인 권한으로 보호하는 문서가 아닙니다. 공개 가능한 비민감 내용만 작성하고 개인정보·내부 비공개 사항·인증키는 넣지 마세요.</p><p>원문 읽기·복사만 제공합니다. 웹 편집·공동 저장·자동 배포는 아닙니다.</p>${projectStarts.map(p=>`<details class="card project-start" id="start-${p.id}" ${startIdFromHash(hash) === p.id ? "open" : ""}><summary>${esc(p.title)} · ${p.phase}</summary><p>${esc(p.purpose)}</p><p><small>저장소 경로: projects/${p.id}/start.md · 배포 시점 사본</small></p><label>${esc(p.title)} start.md 원문<textarea readonly rows="18" data-start-source="${p.id}">${esc(p.source)}</textarea></label><button type="button" data-copy-start="${p.id}" aria-label="${esc(p.title)} start.md 복사">start.md 복사</button><p role="status" data-start-notice="${p.id}"></p></details>`).join("")}</section>`;
}
