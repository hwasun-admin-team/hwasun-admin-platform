import "./privacy-notice.css";

export const privacyNoticeHref = "?view=privacy-policy";

export function signupPrivacyNoticeView(): string {
  return `<section class="signup-privacy-notice" aria-labelledby="signup-privacy-title">
    <h3 id="signup-privacy-title">가입 정보 처리 안내</h3>
    <p>이름, 휴대전화 번호, 가입 구분은 가입 신청 확인과 관리자 승인에 이용합니다. 이메일과 비밀번호는 계정 인증에 이용합니다. 이 정보가 없으면 가입 신청을 제출할 수 없습니다.</p>
    <a href="${privacyNoticeHref}" target="_blank" rel="noopener">개인정보 처리방침 (새 창)</a>
  </section>`;
}

export function privacyNoticeView(): string {
  return `<article class="privacy-notice">
    <header class="privacy-notice-header">
      <p class="privacy-notice-institution">화순장애인평생교육원 행정망</p>
      <h1>개인정보 처리방침</h1>
      <p class="privacy-notice-draft"><strong>출시 검토본</strong> · 적용 범위와 처리 현황을 정리한 문서입니다. 시행일과 기관 확인 항목은 정식 공개 전에 확정합니다.</p>
    </header>
    <nav aria-label="개인정보 처리방침 목차">
      <a href="#privacy-data">처리 목적과 항목</a>
      <a href="#privacy-retention">보유기간과 파기</a>
      <a href="#privacy-transfer">제공·위탁·국외이전</a>
      <a href="#privacy-protection">안전조치와 브라우저 저장</a>
      <a href="#privacy-rights">권리 행사와 문의</a>
    </nav>

    <section id="privacy-data" aria-labelledby="privacy-data-title">
      <h2 id="privacy-data-title">처리 목적과 항목</h2>
      <p>이 문서는 화순장애인평생교육원 행정망의 계정과 업무자료에 적용되는 방침의 검토본입니다. 사이트 접속에 별도 ChatGPT 로그인이 필요한 경우, 해당 계정에는 서비스 제공자의 방침이 적용됩니다.</p>
      <dl class="privacy-notice-data">
        <div><dt>계정 인증과 참여 승인</dt><dd>이메일과 비밀번호로 계정을 인증합니다. 이름, 휴대전화 번호와 가입 구분(외부강사·직원·자원봉사자)을 이용하여 가입 신청을 확인하고 업무 권한을 정합니다.</dd></div>
        <div><dt>교육 운영과 교육생 지원</dt><dd>교육생·강사 기본 정보, 연락처, 생년월일, 주소, 보호자 이름·연락처·관계, 교육 신청과 출결 등의 교육 기록을 업무에 따라 처리합니다. 교육생 지원 업무에는 장애유형·장애정도 정보가 포함될 수 있으며, 민감정보에 해당하는 경우 법령상 근거 또는 별도 동의를 확인해야 합니다.</dd></div>
        <div><dt>직원 인사·복무와 강사비 정산</dt><dd>직원 성명, 소속·직책, 연락처, 근무 상태와 복무 신청 정보를 관리합니다. 강사 정산에는 계약·강의 기록, 지급 내역, 계좌정보와 증빙이 포함될 수 있습니다.</dd></div>
        <div><dt>업무 공유와 증빙 관리</dt><dd>업무 담당자와 승인·처리 기록, 권한 있는 사용자가 첨부한 문서 및 증빙을 해당 업무 처리에 이용합니다. 문서는 업무에 필요한 정보만 등록해야 합니다.</dd></div>
      </dl>
      <p class="privacy-notice-review">공개 전 확인 · 업무별 처리 근거, 필수·선택 항목, 민감정보와 증빙에 포함될 수 있는 고유식별정보의 처리 범위.</p>
    </section>

    <section id="privacy-retention" aria-labelledby="privacy-retention-title">
      <h2 id="privacy-retention-title">보유기간과 파기</h2>
      <p>보유기간이 지나거나 처리 목적을 달성한 정보는 관계 법령에 따라 파기합니다. 법령에 따라 더 보존하는 정보는 보존 근거와 항목을 밝혀 별도로 관리합니다.</p>
      <p class="privacy-notice-review">공개 전 확인 · 가입 신청과 계정, 교육·인사·복무, 정산 및 첨부 등 자료별 보유기간과 기산점. 보관 처리된 자료, 복구 가능한 기록과 백업의 최종 파기 절차 및 방법.</p>
    </section>

    <section id="privacy-transfer" aria-labelledby="privacy-transfer-title">
      <h2 id="privacy-transfer-title">제공·위탁·국외이전</h2>
      <p>행정망은 계정 인증과 업무자료 저장에 Supabase를 사용하며, 사이트는 ChatGPT Sites에서 운영되는 구성이 확인되었습니다.</p>
      <p class="privacy-notice-review">공개 전 확인 · 운영 계약을 기준으로 제3자 제공 여부, 수탁·재수탁자와 위탁 업무를 확정합니다. 국외이전이 있는 경우 처리 근거, 대상 항목과 도착 국가, 이전 시기·방법, 받는 자와 연락처, 이용 목적·보유기간 및 거부 절차·효과를 공개합니다.</p>
    </section>

    <section id="privacy-protection" aria-labelledby="privacy-protection-title">
      <h2 id="privacy-protection-title">안전조치와 브라우저 저장</h2>
      <p>행정망은 로그인과 계정 승인 이후 역할·프로젝트에 따라 접근권한을 확인합니다. 로그인할 때 ‘이 기기에 이메일 저장’을 선택하면 해당 브라우저에 이메일이 저장됩니다. 로그인 화면에서 ‘저장한 이메일 지우기’로 제거할 수 있습니다.</p>
      <p class="privacy-notice-review">공개 전 확인 · 운영 환경의 접근기록과 계정·권한 관리, 암호화 등 안전성 확보조치와 서비스 제공자의 저장·자동 수집 정보.</p>
    </section>

    <section id="privacy-rights" aria-labelledby="privacy-rights-title">
      <h2 id="privacy-rights-title">권리 행사와 문의</h2>
      <p>정보주체 또는 법정대리인은 개인정보 열람, 정정·삭제, 처리정지, 동의 철회를 요청할 수 있습니다. 관계 법령에 따라 본인 또는 대리인 여부를 확인하고 요청을 처리합니다.</p>
      <p>기관 대표전화 <a href="tel:0613728396">061-372-8396</a></p>
      <ul>
        <li><a href="https://privacy.kisa.or.kr/">개인정보침해 신고센터 (118)</a></li>
        <li><a href="https://www.kopico.go.kr/">개인정보분쟁조정위원회 (1833-6972)</a></li>
      </ul>
      <p class="privacy-notice-review">공개 전 확인 · 보호책임자 또는 담당부서와 전용 연락처, 접수·처리 방법, 시행일과 이전 방침 열람 경로.</p>
    </section>
  </article>`;
}
