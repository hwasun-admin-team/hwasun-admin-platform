import React from "react";
import { createRoot } from "react-dom/client";
import "../../src/style.css";
import "../../src/administration.css";
import "../../src/common-staff-duty-workspace.css";
import { SharedStaffDuty } from "../../src/shared-staff-duty";
import { bindWorkReceipts, refreshWorkReceipts } from "../../src/work-receipts";
import { bindPendingMaterials } from "../../src/pending-materials";
import { client, primaryTitle, scope } from "./sample";
import "./preview.css";

if (!import.meta.env.DEV || import.meta.env.VITE_COLLABORATION_PREVIEW !== "true" ||
    import.meta.env.VITE_DATA_MODE !== "demo" || !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) {
  throw new Error("공동개발 로컬 미리보기에서만 열 수 있습니다.");
}

const host = document.getElementById("app")!;
const active = () => host.isConnected;
const release = bindWorkReceipts(client, scope, active);
refreshWorkReceipts();
const materials = bindPendingMaterials(client, scope, active, () => {});
materials.poll();
const root = createRoot(host);
const url = "?view=common-staff-duties";

root.render(
  <main className="preview-duty" id="main">
    <header className="preview-duty-guide">
      <div>
        <strong>공동개발 미리보기 · 합성 업무 · DB 미연결</strong>
        <p>‘{primaryTitle}’을 열어 진행 타임라인을 확인하세요. 업무 저장은 지원하지 않습니다. 실제 정보는 입력하지 마세요.</p>
      </div>
      <nav aria-label="미리보기 화면">
        <a href="?view=ai-development">공동개발 안내</a>
        <a href={url + "&dutyWindow=today"}>오늘의 업무</a>
      </nav>
    </header>
    <section id="common-staff-duty-workspace" aria-label="공통업무 통합 업무분장">
      <div className="common-duty-shared">
        <SharedStaffDuty client={client} scope={scope} canManage={false} canViewTeam active={active}
          allowedMenuKeys={["common-staff-duties"]} />
      </div>
    </section>
  </main>,
);

if (import.meta.hot) import.meta.hot.dispose(() => {
  root.unmount();
  materials.dispose();
  release();
});
