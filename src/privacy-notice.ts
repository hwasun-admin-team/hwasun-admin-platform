import "./privacy-notice.css";
import { showStatusToast } from "./status-toast";

export const privacyNoticeHref = "/privacy.html";
const institution = "화순장애인평생교육원";
const phone = '<a href="tel:0613728396">061-372-8396</a>';
const shield = '<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2 3.5 5.5v5C3.5 16 7 20 12 22c5-2 8.5-6 8.5-11.5v-5Z"/><path d="m8.5 11.8 2.4 2.4 4.8-5"/></svg>';
const title = "개인정보 처리 안내";
const noticeLink = `<a href="${privacyNoticeHref}" data-privacy-source="footer" aria-haspopup="dialog">${shield}${title}</a>`;

export function privacyFooterView(compact = false): string {
  return `<footer class="admin-footer portal-public-footer${compact ? " inventory-privacy-footer" : ""}">
    <p class="portal-footer-brand"><strong>${institution}</strong><span>오늘의 배움이 내일의 일상으로</span></p>
    <nav aria-label="행정망 공통 안내">
      ${noticeLink}
      <a href="tel:0613728396" aria-label="기관 문의 061-372-8396">061-372-8396</a>
    </nav>
    <button type="button" data-privacy-top aria-label="페이지 상단으로 이동">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M5 11l7-7 7 7M12 4v16"/>
      </svg>
    </button>
  </footer>`;
}

export function privacyNoticeView(inDialog = false): string {
  return `<article class="privacy-notice">
    <header>
      <div class="privacy-symbol">${shield}</div>
      <div><p class="privacy-institution">${institution} 행정망</p>
        ${inDialog ? `<h2 id="privacy-dialog-title">${title}</h2>` : `<h1>${title}</h1>`}
      </div>
      ${inDialog ? '<button type="button" data-privacy-close aria-label="개인정보 처리 안내 닫기" autofocus><svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="m4 4 12 12M16 4 4 16"/></svg></button>' : ""}
    </header>
    <nav aria-label="개인정보 처리 안내 목차">
      <a href="#collected">처리 항목</a>
      <a href="#access">접근·저장</a>
      <a href="#retention">보관·공유</a>
      <a href="#rights">권리·문의</a>
    </nav>
    <div class="privacy-reading">
    <div class="privacy-summary">
      <strong>행정망 가입 <span class="privacy-tag">필수 5개</span></strong>
      <p>이름, 전화번호, 가입 구분, 이메일, 비밀번호</p>
      <div class="privacy-meta">
        <small>안내 수정일 <time datetime="2026-12-15">2026. 12. 15.</time></small>
        <a href="#rights">권리 행사와 문의</a>
      </div>
    </div>
    <section id="collected" tabindex="-1" aria-labelledby="privacy-collected-title">
      <h2 id="privacy-collected-title">처리 목적과 항목</h2>
      <dl>
        <div><dt>가입 심사</dt><dd>이름, 전화번호, 가입 구분(외부강사·직원·자원봉사자)</dd></div>
        <div><dt>로그인</dt><dd>이메일, 비밀번호. 가입 시 ‘비밀번호 확인’은 기기에서 입력값을 대조할 때만 씁니다.</dd></div>
        <div><dt>교육생 지원</dt><dd>교육생 명부의 이름·생년월일, 본인·보호자 연락처, 장애 유형·정도, 수강 내역</dd></div>
        <div><dt>강사료 지급</dt><dd>강사 연락처, 계약·강의 내역, 지급 계좌</dd></div>
        <div><dt>직원 인사·복무</dt><dd>소속, 직책, 근무·휴가 기록</dd></div>
        <div><dt>업무 협조·결재</dt><dd>요청자와 담당자, 대화, 제출 자료, 승인 이력</dd></div>
        <div><dt>물품 배부</dt><dd>수령인, 품목, 수량, 처리 계정과 시각</dd></div>
        <div><dt>도서 대여</dt><dd>대여자, 도서명, 대여일과 반납일</dd></div>
      </dl>
    </section>
    <section id="access" tabindex="-1" aria-labelledby="privacy-access-title">
      <h2 id="privacy-access-title">접근권한과 브라우저 저장</h2>
      <p>자료 조회·수정 권한은 가입 신청 후 교육원이 업무별로 승인합니다.</p>
      <p>로그아웃 후에도 저장한 이메일은 남습니다. 공용 기기에서는 로그아웃한 뒤 로그인 화면에서 저장한 이메일을 지워 주세요.</p>
      <p><span class="privacy-tag is-optional">선택</span> <strong>이 기기에 이메일 저장</strong>을 켜면 다음 로그인 때 이메일이 자동 입력됩니다. <strong>저장한 이메일 지우기</strong>를 눌러도 계정은 유지됩니다.</p>
    </section>
    <section id="retention" tabindex="-1" aria-labelledby="privacy-retention-title">
      <h2 id="privacy-retention-title">보관과 외부 서비스 이용</h2>
      <p>행정망은 계정 인증과 공동 자료 저장에 Supabase를, 사이트 운영에 ChatGPT Sites를 사용합니다.</p>
      <p>물품을 대장에서 삭제해도 입출고 기록은 남습니다.</p>
      <p>물품 증빙을 ChatGPT에 직접 첨부할 때는 개인정보를 가린 뒤 교육원이 승인한 PDF만 사용하세요.</p>
      <p class="privacy-publication-status">업무별 보유 기간과 파기 절차, 제3자 제공·처리 위탁·국외 이전 여부는 교육원에 문의해 주세요.</p>
    </section>
    <section id="rights" tabindex="-1" aria-labelledby="privacy-rights-title">
      <h2 id="privacy-rights-title">권리 행사와 문의</h2>
      <p class="privacy-contact">교육원 대표전화 ${phone}</p>
      <p>본인 또는 법정대리인은 개인정보 열람, 정정·삭제, 처리정지나 동의 철회를 요청할 수 있습니다. 법령에 따라 일부 요청은 제한될 수 있습니다.</p>
      <p>대표전화로 대상 기록과 요청 사항을 알리고 신청 절차를 확인하세요.</p>
      <ul>
        <li><a target="_blank" rel="noopener noreferrer" title="새 창" href="https://www.kisa.or.kr/118/">개인정보 침해 상담·신고 (118)</a></li>
        <li><a target="_blank" rel="noopener noreferrer" title="새 창" href="https://www.privacy.go.kr/front/contents/cntntsView.do?contsNo=49">개인정보 분쟁조정 신청 (1833-6972)</a></li>
        <li><a target="_blank" rel="noopener noreferrer" title="새 창" href="https://www.law.go.kr/법령/개인정보보호법">개인정보 보호법</a></li>
      </ul>
    </section>
    <p class="privacy-publication-status">행정망 이용에 관한 요약입니다. 교육원의 정식 개인정보 처리방침과 보호책임자 연락처는 대표전화로 문의해 주세요.</p>
    ${inDialog ? "" : '<a href="/">행정망으로 돌아가기</a>'}
    </div>
    ${inDialog ? `<div class="privacy-actions">
      <span id="privacy-copy-help" hidden>공개 안내 주소를 선택해 복사하세요.</span>
      <input hidden readonly aria-label="공개 안내 주소">
      <button type="button" data-privacy-copy>안내 주소 복사</button>
      <button type="button" data-privacy-close>닫기</button>
    </div>` : ""}
  </article>`;
}

// Both views keep the full document available to text search, printing and screen readers.
export function bindPrivacyContents(root: HTMLElement, initialSection?: string) {
  const reading = root.querySelector<HTMLElement>(".privacy-reading")!;
  const nav = root.querySelector<HTMLElement>(".privacy-notice nav")!;
  const links = Array.from(nav.querySelectorAll<HTMLAnchorElement>("a"));
  const sections = Array.from(reading.querySelectorAll<HTMLElement>("section"));
  const modal = root.matches("dialog");
  const scroller = modal ? reading : document.documentElement;
  function markCurrent() {
    const atEnd = scroller.scrollTop > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
    const top = nav.getBoundingClientRect().bottom;
    // On a tall display the last two anchors can share a scroll position.
    const focused = sections.findIndex(s => s === document.activeElement && s.getBoundingClientRect().top >= top);
    const index = atEnd ? (focused >= 0 ? focused : sections.length - 1)
      : Math.max(0, sections.filter(s => s.getBoundingClientRect().top <= top + 20).length - 1);
    links.forEach((link, i) => {
      if (i === index && !link.hasAttribute("aria-current")) link.setAttribute("aria-current", "location");
      else if (i !== index) link.removeAttribute("aria-current");
    });
  }
  const jump = (section: HTMLElement) => {
    section.focus({ preventScroll: true });
    if (modal) reading.scrollTop += section.getBoundingClientRect().top - reading.getBoundingClientRect().top - 12;
    else section.scrollIntoView({ block: "start" });
    markCurrent();
  };
  // Only the standalone document may update the URL.
  if (modal) root.querySelectorAll<HTMLAnchorElement>('a[href^="#"]').forEach(link => {
    const section = sections.find(s => s.id === link.hash.slice(1));
    if (section) link.onclick = event => { event.preventDefault(); jump(section); };
  });
  (modal ? reading : document).addEventListener("scroll", markCurrent, { passive: true });
  reading.addEventListener("focusin", markCurrent);
  const destination = sections.find(s => s.id === initialSection);
  if (destination) jump(destination);
  else markCurrent();
}

// Render only the public notice. Keep the underlying form and current route intact.
function showNotice(opener: HTMLAnchorElement, root: HTMLElement) {
  const dialog = document.createElement("dialog");
  dialog.className = "privacy-dialog";
  dialog.setAttribute("aria-labelledby", "privacy-dialog-title");
  dialog.innerHTML = privacyNoticeView(true);
  document.body.append(dialog);
  const source = opener.dataset.privacySource;
  dialog.querySelectorAll<HTMLButtonElement>("[data-privacy-close]").forEach(button => {
    button.onclick = () => dialog.close();
  });
  dialog.querySelector<HTMLButtonElement>("[data-privacy-copy]")!.onclick = async () => {
    // Never copy an account, task or recovery URL from the host page.
    const address = new URL(privacyNoticeHref, location.origin).href;
    const hint = dialog.querySelector<HTMLElement>("#privacy-copy-help")!;
    const fallback = dialog.querySelector<HTMLInputElement>("input")!;
    try {
      await navigator.clipboard.writeText(address);
      if (!dialog.open) return;
      hint.hidden = fallback.hidden = true;
      showStatusToast("공개 안내 주소를 복사했습니다.");
    } catch {
      if (!dialog.open) return;
      hint.hidden = fallback.hidden = false;
      fallback.setAttribute("aria-describedby", hint.id);
      fallback.value = address;
      fallback.select();
    }
  };
  dialog.onclose = () => {
    dialog.remove();
    const target = opener.isConnected ? opener : root.querySelector<HTMLElement>(`[data-privacy-source="${source}"]`)
      ?? root.querySelector<HTMLElement>('[data-privacy-source="footer"]');
    target?.focus({ preventScroll: true });
  };
  dialog.showModal();
  bindPrivacyContents(dialog, source);
}

export function bindPrivacyNotice(root: HTMLElement) {
  root.querySelectorAll<HTMLAnchorElement>("a[data-privacy-source]").forEach(link => {
    link.onclick = event => {
      if (typeof HTMLDialogElement === "undefined" || !HTMLDialogElement.prototype.showModal) return;
      event.preventDefault();
      showNotice(link, root);
    };
  });
  const top = root.querySelector<HTMLButtonElement>("[data-privacy-top]");
  if (top) top.onclick = () => {
    root.querySelector<HTMLElement>("#main")?.focus({ preventScroll: true });
    root.scrollIntoView({ block: "start" });
  };
}
