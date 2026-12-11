import "./privacy-notice.css";

export const privacyNoticeHref = "/privacy.html";
const institution = "화순장애인평생교육원";
const phone = '<a href="tel:0613728396">061-372-8396</a>';

export function privacyFooterView(releaseInspection: string, compact: boolean): string {
  return `<footer class="admin-footer portal-public-footer${compact ? " inventory-privacy-footer" : ""}">
    <p>${institution} · HEDU</p>
    <nav aria-label="행정망 공통 안내">
      <a href="${privacyNoticeHref}">개인정보 처리 안내</a>
      <a href="tel:0613728396">기관 문의 061-372-8396</a>
    </nav>
    ${releaseInspection}
  </footer>`;
}

export function signupPrivacyNoticeView(): string {
  return `<section class="signup-privacy-information" aria-labelledby="signup-privacy-title">
    <h3 id="signup-privacy-title">가입 정보 처리 안내</h3>
    <p>이름, 휴대전화 번호와 가입 구분은 가입 신청 확인과 관리자 승인에 사용합니다. 이메일과 비밀번호는 계정 인증에 사용합니다.</p>
    <a href="${privacyNoticeHref}" target="_blank" rel="noopener">개인정보 처리 안내 (새 창)</a>
  </section>`;
}

export function privacyNoticeView(): string {
  return `<article class="privacy-notice">
    <header>
      <p class="privacy-institution">${institution} 행정망</p>
      <h1>개인정보 처리 안내</h1>
      <p>행정망에서 확인된 개인정보의 이용 목적과 권리 행사 문의 방법을 안내합니다.</p>
    </header>
    <nav aria-label="개인정보 처리 안내 목차">
      <a href="#collected">처리 목적과 항목</a>
      <a href="#access">접근권한과 브라우저 저장</a>
      <a href="#rights">권리 행사와 문의</a>
    </nav>
    <section id="collected" aria-labelledby="privacy-collected-title">
      <h2 id="privacy-collected-title">처리 목적과 항목</h2>
      <dl>
        <div><dt>계정 인증과 가입 승인</dt><dd>이메일과 비밀번호로 계정을 인증합니다. 이름, 휴대전화 번호와 가입 구분은 가입 신청 확인과 관리자 승인에 사용합니다.</dd></div>
        <div><dt>교육 운영과 직원 업무</dt><dd>교육생·보호자·강사 연락처와 교육 기록, 직원 소속·직책과 인사·복무 기록 등 업무에 필요한 정보를 처리합니다.</dd></div>
        <div><dt>업무 협조와 증빙 관리</dt><dd>업무 담당자, 협조·승인 기록과 필요한 첨부 문서를 해당 업무를 처리하는 데 사용합니다.</dd></div>
      </dl>
    </section>
    <section id="access" aria-labelledby="privacy-access-title">
      <h2 id="privacy-access-title">접근권한과 브라우저 저장</h2>
      <p>로그인과 계정 승인 후 기관과 역할에 따라 업무자료의 열람·수정 범위를 확인합니다. 가입만으로 내부 자료를 열 수 없습니다.</p>
      <p>로그인 화면에서 ‘이 기기에 이메일 저장’을 선택하면 이메일을 해당 브라우저에 저장합니다. ‘저장한 이메일 지우기’로 삭제할 수 있습니다.</p>
      <p>계정 인증과 공동 업무자료 저장에는 Supabase를, 행정망 사이트 운영에는 ChatGPT Sites를 사용합니다.</p>
    </section>
    <section id="rights" aria-labelledby="privacy-rights-title">
      <h2 id="privacy-rights-title">권리 행사와 문의</h2>
      <p>정보주체와 법정대리인은 개인정보 열람, 정정·삭제, 처리정지 또는 동의 철회를 요청할 수 있습니다. 접수 방법은 기관 대표전화로 문의할 수 있습니다.</p>
      <p>기관 대표전화 ${phone}</p>
      <ul>
        <li><a href="https://www.law.go.kr/법령/개인정보보호법/제30조">개인정보 보호법 제30조</a></li>
        <li><a href="https://privacy.kisa.or.kr/">개인정보침해 신고센터 (118)</a></li>
        <li><a href="https://www.kopico.go.kr/">개인정보분쟁조정위원회 (1833-6972)</a></li>
      </ul>
    </section>
    <p class="privacy-publication-status">정식 개인정보 처리방침의 보호책임자·접수 창구, 업무별 보유·파기와 제공·위탁·국외이전 세부사항은 기관 확인 대상입니다.</p>
    <a href="/">행정망으로 돌아가기</a>
  </article>`;
}
