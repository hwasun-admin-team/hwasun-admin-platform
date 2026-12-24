// Loaded only by the loopback collaboration Vite plugin.
import './collaboration-entry.css';
declare const __TEAM_PREVIEW__: {state:string;message:string;branch:string;hash:string;modified:boolean;baseline:number};
const version = __TEAM_PREVIEW__;
const description = '운영 UI 기준 '+version.baseline+'판 · '+version.message+
  (version.modified?' · 개인 변경 포함':'');
const title = version.branch+' @ '+version.hash;
const query = new URLSearchParams(location.search);
const preview = query.get('view') === 'common-staff-duties';
if (preview) {
  await import('./preview-duty/index');
} else {
  await import('../src/entry');
}
const app = document.getElementById('app')!;
const attach = () => {
  const banner = app.querySelector(preview ? '.preview-duty-guide > div' : '.demo-banner');
  if (!banner || banner.querySelector('.local-source')) return;
  const row = document.createElement('div');
  row.className = 'local-source';
  row.dataset.versionState = version.state;
  const info = document.createElement('span');
  info.textContent = description;
  const source = document.createElement('code');
  source.textContent = title;
  row.append(info,source);
  if(version.state==='behind'){
    const warning=document.createElement('strong');
    warning.textContent='서버를 종료하고 작업을 보존한 뒤 npm run team:update 를 실행하세요.';
    row.append(warning);
  }
  if (!preview) {
    for(const [name,path] of [['업무 캘린더',''],['오늘의 업무','&dutyWindow=today']]) {
      const link=document.createElement('a');
      link.href='/?view=common-staff-duties'+path;
      link.textContent=name;
      link.addEventListener('click',event=>event.stopPropagation());
      row.append(link);
    }
  }
  banner.append(row);
};
attach();
const updates=new MutationObserver(attach);
updates.observe(app,{ childList:true, subtree:true });
if(import.meta.hot) import.meta.hot.dispose(()=>updates.disconnect());
export {};
