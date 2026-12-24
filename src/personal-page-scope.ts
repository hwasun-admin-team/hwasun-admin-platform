import { catalog, type AdministrationScreen } from "./administration-catalog";
import { rolePageRoleLabels, type RolePageAccessSnapshot } from "./role-page-access-types";

const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]!);

function listPages(views: ReadonlySet<string>, source: "base" | "role" | "personal") {
  const pages = catalog.filter(screen => views.has(screen.view));
  return pages.length ? `<ul>${pages.map(screen => `<li data-personal-view="${escape(screen.view)}" data-page-source="${source}">${escape(screen.title)}</li>`).join("")}</ul>` : "<p>없음</p>";
}

export function personalSettingsPage(screen: AdministrationScreen, policy: RolePageAccessSnapshot, institution: string): string {
  const fixed = new Set([...policy.mandatoryPages, ...policy.allowedPages]);
  const roleExtras = new Set(policy.roleExceptionPages);
  const extras = new Set(policy.personalPages.filter(view => !roleExtras.has(view)));
  for (const id of roleExtras) fixed.delete(id);
  for (const id of extras) fixed.delete(id);
  return `<section id="personal-page-scope" class="account-access-workspace"><header><h1>${escape(screen.title)}</h1></header>
    <div class="aa-card"><dl><dt>내 소속 기관</dt><dd>${escape(institution)}</dd><dt>내 페이지 역할</dt><dd>${escape(rolePageRoleLabels[policy.role])}</dd></dl>
    ${screen.view === "settings-access" ? `<h2>역할 기본 페이지</h2>${listPages(fixed, "base")}<h2>역할 추가 페이지</h2>${listPages(roleExtras, "role")}<h2>개인 추가 페이지</h2>${listPages(extras, "personal")}` : "<h2>기관 연결</h2><p>현재 계정으로 연결된 기관입니다. 기관 전체 직원·강사 명부는 기관 관리 권한으로 확인할 수 있습니다.</p>"}</div></section>`;
}

/** Explains the real data boundary for a page granted outside the account’s normal scope. */
export function pageDataRequirement(screen: AdministrationScreen): string {
  if (screen.view === "education-journal") return "프로그램과 교육자료 조회 권한이 필요합니다. 외부강사는 내 계정에서 명부 연결을 확인하고 교육원에 수업 배정을 요청하세요. 직원은 프로그램 또는 문서 수정 권한도 필요합니다.";
  switch (screen.menu) {
    case "approval": return "결재 문서는 작성자·결재선·문서 열람 권한에 따라 표시됩니다. 결재 처리는 해당 결재자에게 제공됩니다.";
    case "hr": return "개인 인사 기록은 해당 기관의 직원 명부·계정 연결과 인사 업무 권한으로 확인할 수 있습니다.";
    case "finance": return "금액·증빙 상세는 해당 기관·사업의 회계 자료 열람 범위에서 확인할 수 있습니다.";
    case "settings": return "기관 전체 설정·감사 자료는 기관 관리 권한이 필요합니다.";
    case "development": return "개발 작업과 검토 기록은 해당 프로젝트의 공동개발 참여 권한이 필요합니다.";
    case "operations":
      if (screen.view === "operations-library") return "도서대장은 기관의 물품 열람 권한이 필요합니다. 대여자 조회에는 교육생 열람 권한도 필요합니다.";
      return screen.view === "operations-inventory" ? "재고 수량과 입출고 내역은 기관의 물품 원장 조회 권한이 필요합니다." : "기관 운영 기록은 해당 업무 자료의 열람 권한이 필요합니다.";
    case "documents": return "보호 문서의 본문과 파일은 자료별 배정·열람 권한이 필요합니다.";
    case "education": return "교육 운영 기록은 담당 프로그램과 해당 업무 자료의 조회 권한이 필요합니다.";
    case "learners": return "교육생 정보는 해당 기관에서 승인받은 교육생 명부 조회 범위에서 확인할 수 있습니다.";
    case "instructors": return "강사·계약 정보는 해당 강사 명부 또는 본인에게 배정된 자료의 열람 권한이 필요합니다.";
    default: return screen.scope;
  }
}
