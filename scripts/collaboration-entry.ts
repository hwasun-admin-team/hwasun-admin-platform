// Only the loopback collaboration entry loads these controls. Switching versions
// opens another tab so a background check can never discard a form or draft.
import './collaboration-entry.css';

type Workspace = { branch: string; hash: string; modified: boolean; baseline: number };
type Status = Workspace & { latest: string | null; checking: boolean; offline: boolean; personal: boolean };
declare const __TEAM_PREVIEW__: Workspace & { state: string; message: string; rendered?: string; workspace?: string };
const version = __TEAM_PREVIEW__;
if (!version || !['127.0.0.1','localhost','[::1]'].includes(location.hostname)) throw new Error('로컬 미리보기 전용입니다.');
const rendered = version.rendered;
const query = new URLSearchParams(location.search);
const preview = query.get('view') === 'common-staff-duties';
if (preview) {
  await import('./preview-duty/index');
} else {
  await import('../src/entry');
}

const app = document.getElementById('app')!;
const row = document.createElement('div');
row.className = 'local-source';
row.dataset.versionState = version.state;
const info = document.createElement('span');
const source = document.createElement('code');
const notice = document.createElement('strong');
notice.setAttribute('role', 'status');
row.append(info, source, notice);

function link(name: string, newTab = false) {
  const anchor = document.createElement('a');
  anchor.textContent = name;
  anchor.addEventListener('click', event => event.stopPropagation());
  if (newTab) {
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.title = '새 탭에서 열기';
  }
  row.append(anchor);
  return anchor;
}

const live = link('', true);
const work = link('개인 작업 보기', true);
const calendar = preview ? null : link('업무 캘린더');
const today = preview ? null : link('오늘의 업무');
let status: Status = {
  ...version, latest: null, checking: true, offline: false,
  personal: version.modified || query.get('preview') === 'work',
};

function setMode(anchor: HTMLAnchorElement, href: string, mode: string) {
  const url = new URL(href, location.href);
  url.searchParams.set('preview', mode);
  if (anchor.href !== url.href) anchor.href = url.href;
}

function syncLinks() {
  const mode = rendered == null ? 'work' : 'live';
  setMode(live, new URL(location.pathname + location.search + location.hash, version.workspace ?? location.origin).href, 'live');
  const local = new URL(location.pathname + location.search + location.hash, version.workspace ?? location.origin);
  setMode(work, local.href, 'work');
  if (calendar && today) {
    setMode(calendar, '/?view=common-staff-duties', mode);
    setMode(today, '/?view=common-staff-duties&dutyWindow=today', mode);
  } else {
    for (const anchor of Array.from(app.querySelectorAll<HTMLAnchorElement>('.preview-duty-guide nav a'))) {
      setMode(anchor, anchor.href, mode);
    }
  }
}

function updateLabel(element: HTMLElement, value: string) {
  if (element.textContent !== value) element.textContent = value;
  element.hidden = !value;
}

function display() {
  // Only the injected version identifies this document. The local server may
  // already have downloaded a newer one or switched to a different branch.
  const personal = status.personal || query.get('preview') === 'work';
  const workspace = personal ? '개인 작업' : '로컬 작업';
  updateLabel(info, rendered == null
    ? '운영 UI 기준 ' + version.baseline + '판 · ' + workspace
    : '운영 화면 · ' + rendered);
  updateLabel(source, rendered == null ? version.branch + ' @ ' + version.hash +
    (status.modified ? ' · 개인 변경 포함' : '') : '');
  updateLabel(notice, status.offline ? '운영판 확인 불가' : status.checking ? '운영판 확인 중' : '');
  row.dataset.offline = String(status.offline);
  const latest = status.latest;
  updateLabel(live, latest != null && latest !== rendered
    ? (rendered == null ? '운영 화면 보기' : '새 운영 화면 보기') : '');
  live.title = latest ? '운영 화면 · ' + latest + ' 새 탭에서 열기' : '';
  work.hidden = rendered == null;
  syncLinks();
}

function attach() {
  const surface = preview && app.querySelector('.today-timeline, .shared-calendar-focus-surface[data-calendar-focus]');
  const banner = surface || app.querySelector(preview ? '.preview-duty-guide > div' : '.demo-banner');
  if (!banner) return;
  if (row.parentElement !== banner) {
    if (surface) banner.prepend(row);
    else banner.append(row);
  }
  syncLinks();
}
display();
attach();
const updates = new MutationObserver(attach);
updates.observe(app, { childList: true, subtree: true, attributeFilter: ['data-calendar-focus'] });

let request: AbortController | undefined;
let disposed = false;
async function refresh() {
  if (disposed || request) return;
  const controller = new AbortController();
  request = controller;
  const timeout = window.setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch('/__team/status.json', {
      cache: 'no-store', mode: 'same-origin', redirect: 'error', signal: controller.signal,
    });
    if (!response.ok) throw new Error('Status unavailable');
    const next: Status = await response.json();
    if (next.latest !== null && (typeof next.latest !== 'string' || !/^[a-f0-9]{6,64}$/i.test(next.latest))) {
      throw new Error('Invalid version');
    }
    status = next;
  } catch {
    status = { ...status, checking: false, offline: true };
  } finally {
    window.clearTimeout(timeout);
    request = undefined;
    if (!disposed) display();
  }
}

function whenVisible() {
  if (!document.hidden) void refresh();
}
void refresh();
const timer = window.setInterval(whenVisible, 60000);
document.addEventListener('visibilitychange', whenVisible);
window.addEventListener('focus', whenVisible);
window.addEventListener('popstate', syncLinks);
if (import.meta.hot) import.meta.hot.dispose(() => {
  disposed = true;
  request?.abort();
  updates.disconnect();
  window.clearInterval(timer);
  document.removeEventListener('visibilitychange', whenVisible);
  window.removeEventListener('focus', whenVisible);
  window.removeEventListener('popstate', syncLinks);
  row.remove();
});
export {};
