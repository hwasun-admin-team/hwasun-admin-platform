import { institutionLogoUrl } from "./institution-brand";
import { inventoryAppActionHref, inventoryLoginHrefFor } from "./inventory-quick-scan";
import "./inventory-launcher.css";

export function updateInventoryManifest(active: boolean) {
  const icons: ReadonlyArray<readonly [string, string, string]> = [
    ["inventory-manifest", "manifest", "/inventory.webmanifest"],
    ["inventory-apple-icon", "apple-touch-icon", "/inventory-icon-192.png"],
  ];
  for (const [id, rel, href] of icons) {
    const previous = document.getElementById(id);
    if (!active) previous?.remove();
    else if (!previous) {
      const link = document.createElement("link");
      link.id = id; link.rel = rel; link.href = href;
      document.head.append(link);
    }
  }
}

export function inventoryLauncherView(signedIn: boolean, connecting: boolean) {
  const accountUrl = signedIn ? "/?view=account" : inventoryLoginHrefFor("launcher", true);
  return `<a class="skip" href="#main">본문 바로가기</a>
    <div class="inventory-launcher">
      <header class="inventory-launcher-header">
        <div><p>화순장평 행정망</p><h1>물품관리</h1></div>
        <a class="inventory-launcher-account" href="${accountUrl}">${signedIn ? "내 계정" : "로그인"}</a>
      </header>
      <main id="main" tabindex="-1">
        <p class="inventory-launcher-intro">이용할 업무를 선택하세요.</p>
        <nav class="inventory-launcher-grid" aria-label="물품관리 바로가기">
          <a class="inventory-launcher-tile" href="${inventoryAppActionHref("scan")}"><strong>QR배부</strong><small>물품 확인과 배부</small></a>
          <a class="inventory-launcher-tile" href="${inventoryAppActionHref("stock")}"><strong>재고현황</strong><small>수량과 보관 위치</small></a>
          <details class="inventory-launcher-options">
            <summary class="inventory-launcher-tile"><strong>재고등록</strong><small>품목 등록 · 입고·검수</small></summary>
            <div class="inventory-launcher-submenu">
              <a href="${inventoryAppActionHref("items")}">품목 등록</a>
              <a href="${inventoryAppActionHref("receive")}">입고·검수</a>
            </div>
          </details>
          <a class="inventory-launcher-tile" href="/?view=home"><strong>홈 화면</strong><small>행정망으로 돌아가기</small></a>
        </nav>
        <p id="notice" role="status">${connecting ? "로그인 상태를 확인하고 있습니다." : "재고 업무는 온라인에서 로그인하고 이용합니다."}</p>
      </main>
      <footer class="inventory-launcher-footer"><img src="${institutionLogoUrl}" width="1134" height="227" alt=""><p>화순장애인평생교육원</p></footer>
    </div>`;
}
