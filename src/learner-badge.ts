import institutionLogo from "./assets/institution-logo.png";
import QRCode from "qrcode";
import type { PersonRecord } from "./people-types";
import type { OpsSnapshot } from "./operations-types";
import { escapeText as esc } from "./practical-workspace";
import "./learner-badge.css";
export async function learnerQR(projectId:string,personId:string):Promise<string>{
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(`hwasun:learner:v1:${projectId}:${personId}`));
 return `hwasun:learner:v1:${Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("")}`;
}
/** QR is an identifier only, never a credential or an attendance event. */
export async function renderLearnerBadge(root:HTMLElement,person:PersonRecord,projectId:string,snapshot:OpsSnapshot|null,isCurrent:()=>boolean){
 root.textContent="명찰·고유 QR을 준비합니다.";
 const payload=await learnerQR(projectId,person.id);
 const qr=await QRCode.toDataURL(payload,{errorCorrectionLevel:"M",margin:4,width:420});
 if(!root.isConnected||!isCurrent())return;
 const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
 const rows=snapshot?.enrollments.filter(e=>e.data.learnerId===person.id&&e.data.status==="active"&&(!e.data.assignedFrom||e.data.assignedFrom<=today)&&(!e.data.assignedTo||e.data.assignedTo>=today)).map(e=>snapshot.programs.find(p=>p.id===e.data.programId));
 root.innerHTML=`<section class="lb-workspace"><header><h2>교육생 명찰·고유 QR</h2><button type="button" id="lb-close">닫기</button></header><p>세로형 54 × 86mm · 앞면과 뒷면을 나란히 인쇄해 재단하세요. 양면 자동 맞춤 인쇄는 지원하지 않습니다.</p><div class="lb-controls"><label>명찰 사진 선택 · 이 창에서만 사용<input id="lb-photo" type="file" accept="image/jpeg,image/png,image/webp"></label><button type="button" id="lb-print">명찰 앞·뒷면 인쇄</button></div><p class="lb-status" role="status">사진은 서버에 저장되지 않습니다. 인쇄 전 이름·사진·시간표를 확인하세요.</p><div class="lb-pair"><article class="lb-card lb-front" aria-label="명찰 앞면"><h3>교육생</h3><div class="lb-photo"><span>사진 미등록</span></div><strong>${esc(person.data.name)}</strong><img class="lb-logo" src="${institutionLogo}" alt="화순장애인평생교육원"></article><article class="lb-card lb-back" aria-label="명찰 뒷면"><h3>나의 교육 QR</h3><img class="lb-qr" src="${qr}" alt="교육생 고유 식별 QR"><p>교육 식별용 초안 · 업무 스캔 미연결</p><h4>배정된 수업</h4>${rows?`<ul>${rows.map(p=>p?`<li><b>${["","월","화","수","목","금"][p.data.weekday]} ${esc(p.data.startTime)}–${esc(p.data.endTime)}</b> ${esc(p.data.title)}</li>`:"<li>배정된 과목 정보 확인 필요</li>").join("")||"<li>현재 유효한 수강배정 없음</li>"}</ul>`:"<p>수강배정 조회·권한 확인 전</p>"}</article></div><p>QR에는 이름·연락처·장애정보를 담지 않습니다. 현재는 고유 식별 QR 초안이며, 스캔만으로 출석·급간식·물품수령을 저장하지 않습니다. 이 QR은 구매·물품의 배부 스캐너와 호환되지 않습니다. 물품 배부에는 구매·물품에서 서버가 발급한 수령인 QR을 사용하세요. 출결·급간식 연결은 아직 준비 중입니다.</p></section>`;
 const back=root.querySelector<HTMLElement>(".lb-back")!;
 if(back.scrollHeight>back.clientHeight+1){back.classList.add("lb-compact");}
 if(back.scrollHeight>back.clientHeight+1){root.querySelector<HTMLButtonElement>("#lb-print")!.disabled=true;root.querySelector<HTMLElement>(".lb-status")!.textContent="배정 수업이 명찰 영역을 초과합니다. 잘림을 방지하기 위해 인쇄를 보류했습니다. 별도 시간표를 사용하세요.";}
 let photo="";
 const cleanup=()=>{if(photo)URL.revokeObjectURL(photo);delete document.body.dataset.learnerBadgePrint;};
 root.querySelector<HTMLButtonElement>("#lb-close")!.onclick=()=>{cleanup();root.replaceChildren();};
 root.querySelector<HTMLInputElement>("#lb-photo")!.onchange=async e=>{
  const file=(e.target as HTMLInputElement).files?.[0];if(!file)return;
  const status=root.querySelector<HTMLElement>(".lb-status")!;
  if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>10*1024*1024){status.textContent="사진은 JPG·PNG·WebP, 10MB 이하만 선택할 수 있습니다.";return;}
  const url=URL.createObjectURL(file);const image=new Image();image.src=url;
  try{await image.decode();if(!isCurrent()||!root.isConnected){URL.revokeObjectURL(url);return;}if(photo)URL.revokeObjectURL(photo);photo=url;image.alt="선택한 교육생 명찰 사진";root.querySelector(".lb-photo")!.replaceChildren(image);status.textContent="사진을 이 창에 임시 반영했습니다. 서버에는 저장하지 않았습니다.";}catch{URL.revokeObjectURL(url);status.textContent="사진을 열지 못했습니다.";}
 };
 root.querySelector<HTMLButtonElement>("#lb-print")!.onclick=()=>{if(!isCurrent())return;document.body.dataset.learnerBadgePrint="true";window.addEventListener("afterprint",()=>delete document.body.dataset.learnerBadgePrint,{once:true});window.print();};
}
