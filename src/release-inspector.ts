const repository = "hwasun-admin-team/hwasun-admin-platform";
const projectId = "appgprj_6ae94f0251048191b9645ccf5f5eca2d";
const shaPattern = /^(?!0{40}$)[a-f0-9]{40}$/;
const scriptPattern = /^\/assets\/[A-Za-z0-9_-][A-Za-z0-9._-]*\.js$/;
export type ReleaseRecord = {
  schemaVersion: 1;
  kind: "build_source_record";
  repository: typeof repository;
  projectId: typeof projectId;
  githubSha: string | null;
  sitesSha: string;
  sourceTree: string;
  builtAt: string;
  entryScripts: string[];
  privacyEntryScripts?: string[];
  receiptOcrManifest?: { size: number; sha256: string };
};
const fields = ["schemaVersion", "kind", "repository", "projectId", "githubSha", "sitesSha", "sourceTree", "builtAt", "entryScripts"];
const invalid = (): never => { throw new Error("게시본 기록의 형식을 확인할 수 없습니다."); };

const allowedFields = new Set([...fields, "receiptOcrManifest", "privacyEntryScripts"]);
function validScripts(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 8 &&
    value.every(path => typeof path === "string" && scriptPattern.test(path) && !path.includes("..")) &&
    new Set(value).size === value.length;
}

// Match the size and digest contract in scripts/receipt-ocr-assets.mjs without importing Node crypto.
function parseManifest(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 2 ||
      !Object.hasOwn(value, "size") || !Object.hasOwn(value, "sha256")) return invalid();
  const { size, sha256 } = value as Record<string, unknown>;
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0 || size > 16 * 1024 ||
      typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256)) return invalid();
  return { size, sha256 };
}

export function parseReleaseRecord(value: unknown): ReleaseRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const record = value as Record<string, unknown>;
  if (!fields.every(key => Object.hasOwn(record, key)) || !Object.keys(record).every(key => allowedFields.has(key))) return invalid();
  if (record.schemaVersion !== 1 || record.kind !== "build_source_record" || record.repository !== repository || record.projectId !== projectId) return invalid();
  if ((record.githubSha !== null && (typeof record.githubSha !== "string" || !shaPattern.test(record.githubSha))) ||
      typeof record.sitesSha !== "string" || !shaPattern.test(record.sitesSha) ||
      typeof record.sourceTree !== "string" || !shaPattern.test(record.sourceTree)) return invalid();
  if (typeof record.builtAt !== "string" || !Number.isFinite(Date.parse(record.builtAt)) || new Date(record.builtAt).toISOString() !== record.builtAt) return invalid();
  const entries = record.entryScripts;
  if (!validScripts(entries)) return invalid();
  const privacy = Object.hasOwn(record, "privacyEntryScripts") ? record.privacyEntryScripts : null;
  const manifest = Object.hasOwn(record, "receiptOcrManifest") ? parseManifest(record.receiptOcrManifest) : null;
  if (Object.hasOwn(record, "privacyEntryScripts") && (!validScripts(privacy) || !privacy.length ||
      privacy.some(path => entries.includes(path)))) return invalid();
  return {
    schemaVersion: 1, kind: "build_source_record", repository, projectId,
    githubSha: record.githubSha as string | null, sitesSha: record.sitesSha,
    sourceTree: record.sourceTree, builtAt: record.builtAt,
    entryScripts: [...entries],
    ...(Array.isArray(privacy) ? { privacyEntryScripts: [...privacy] } : {}),
    ...(manifest ? { receiptOcrManifest: manifest } : {}),
  };
}

export function compareEntryScripts(record: ReleaseRecord, current: readonly string[] | null): "same" | "different" | "unknown" {
  if (!record.entryScripts.length || !current?.length) return "unknown";
  const expected = [...record.entryScripts].sort(), actual = [...new Set(current)].sort();
  return expected.length === actual.length && expected.every((path, index) => path === actual[index]) ? "same" : "different";
}

type Inspection = { kind: "idle" } | { kind: "loading" } | { kind: "unavailable" } | { kind: "record"; record: ReleaseRecord };
let inspection: Inspection = { kind: "idle" }, opened = false, requestId = 0;
const escape = (value: string) => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
const hash = (value: string) => `<code>${value.match(/.{1,10}/g)!.join("<wbr>")}</code>`;
function currentEntryScripts(): string[] | null {
  const scripts = Array.from(document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]'));
  const paths: string[] = [];
  for (const script of scripts) {
    const url = new URL(script.src, window.location.href);
    if (url.origin !== window.location.origin || url.search || url.hash) return null;
    paths.push(url.pathname);
  }
  return paths;
}
function recordView(): string {
  if (inspection.kind === "idle") return '<p>버튼을 눌러 이 주소의 최신 소스 패키징 기록을 확인합니다.</p>';
  if (inspection.kind === "loading") return '<p role="status">게시본 기록을 확인하고 있습니다.</p>';
  if (inspection.kind === "unavailable") return '<p role="status">게시본 기록을 읽지 못했습니다. 로컬 실행이나 이전 게시본에는 기록이 없을 수 있습니다. 업무 화면은 계속 이용할 수 있으며 잠시 후 다시 확인할 수 있습니다.</p>';
  const record = inspection.record, comparison = compareEntryScripts(record, currentEntryScripts());
  const message = comparison === "same"
    ? "현재 탭의 스크립트 경로가 패키징 기록과 같습니다. 오래 열린 탭을 찾기 위한 비교이며 실제 배포 결과는 Sites 게시 기록에서 확인합니다."
    : comparison === "different"
      ? "현재 탭과 서버 기록의 스크립트 경로가 다릅니다. 오래 열린 탭일 수 있으니 작성한 작업을 저장한 뒤 새로고침하여 다시 확인하세요."
      : "현재 탭의 스크립트 경로를 비교할 수 없습니다. 작성한 작업을 저장한 뒤 새로고침하여 다시 확인할 수 있습니다.";
  return `<p class="${comparison === "different" ? "warning" : "subtle"}" data-release-comparison="${comparison}" role="status">${message}</p><h3>소스 패키징 기록</h3><p>${record.githubSha ? "패키징할 때 GitHub와 사이트 소스의 파일 트리 일치를 확인했습니다." : "GitHub 비교 정보가 없는 패키징 기록입니다. GitHub 반영 여부는 별도로 확인해야 합니다."}</p><dl><dt>GitHub 소스 커밋</dt><dd>${record.githubSha ? `<a href="https://github.com/${repository}/commit/${record.githubSha}" target="_blank" rel="noopener noreferrer">${hash(record.githubSha)}</a>` : "비교 정보 없음"}</dd><dt>사이트 소스 커밋</dt><dd>${hash(record.sitesSha)}</dd><dt>파일 트리</dt><dd>${hash(record.sourceTree)}</dd><dt>패키징 시각 (한국)</dt><dd>${escape(new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "medium" }).format(new Date(record.builtAt)))}</dd></dl>`;
}

export function releaseInspectorView(): string {
  return `<details class="release-inspector" ${opened ? "open" : ""}><summary>게시본 확인</summary><p>GitHub 반영 여부를 대조할 수 있는 소스·패키징 기록입니다. 실제 배포 성공, 로그인 권한, 공동 자료 교환은 각각의 검증 결과에서 확인합니다.</p><button type="button" id="release-inspector-refresh" ${inspection.kind === "loading" ? "disabled" : ""}>게시본 기록 새로 확인</button><div id="release-inspector-record" aria-live="polite">${recordView()}</div></details>`;
}

export function bindReleaseInspector(): void {
  const details = document.querySelector<HTMLDetailsElement>(".release-inspector");
  if (!details) return;
  details.ontoggle = () => { opened = details.open; };
  const button = details.querySelector<HTMLButtonElement>("#release-inspector-refresh")!;
  button.onclick = async () => {
    if (inspection.kind === "loading") return;
    const id = ++requestId;
    inspection = { kind: "loading" }; button.disabled = true;
    details.querySelector("#release-inspector-record")!.innerHTML = recordView();
    try {
      const response = await fetch("/release.json", {
        cache: "no-store", credentials: "omit", redirect: "error",
        headers: { Accept: "application/json" }, signal: AbortSignal.timeout(5000),
      });
      if (!response.ok || !response.headers.get("content-type")?.toLowerCase().includes("application/json")) throw new Error("unavailable");
      const text = await response.text();
      if (text.length > 4096) throw new Error("unavailable");
      const record = parseReleaseRecord(JSON.parse(text));
      if (id === requestId) inspection = { kind: "record", record };
    } catch {
      if (id === requestId) inspection = { kind: "unavailable" };
    } finally {
      if (id === requestId) {
        const current = document.querySelector("#release-inspector-record");
        if (current) current.innerHTML = recordView();
        const refresh = document.querySelector<HTMLButtonElement>("#release-inspector-refresh");
        if (refresh) refresh.disabled = false;
      }
    }
  };
}
