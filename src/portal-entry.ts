if (new URLSearchParams(window.location.search).get("view") === "privacy-policy") {
  await import("./style.css");
  const { privacyNoticeView } = await import("./privacy-notice");
  document.title = "개인정보 처리방침 · 화순장애인평생교육원";
  document.querySelector("#app")!.innerHTML = `<a href="#main" class="skip">본문 바로가기</a>
    <main id="main" tabindex="-1">${privacyNoticeView()}</main>`;
} else {
  await import("./main");
}

export {};
