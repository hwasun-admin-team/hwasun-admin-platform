import {useId, useLayoutEffect, useRef, useState, type ReactNode} from "react";

export const managementLabels = {work:"내가 맡은 일", history:"완료 내역", trash:"임시 휴지통"} as const;
export type ManagementView = keyof typeof managementLabels;
function isManagement(target:string): target is ManagementView {
  return Object.hasOwn(managementLabels,target);
}

// Reserved for a future AI entry point. Navigation uses the menu symbol.
export function TodayRobotIcon() {
  return <svg width="40" height="40" viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <path d="M24 15V8" stroke="white" strokeWidth="3"/><circle cx="24" cy="6" r="4" fill="#ffe393"/>
    <rect x="5" y="13" width="38" height="28" rx="13" fill="white"/>
    <rect x="9" y="17" width="30" height="19" rx="9" fill="#0d473d"/>
    <path stroke="#a3ffe3" strokeWidth="4" d="M18 24v4m12-4v4" strokeLinecap="round"/>
    <path d="M21 30q3 4 6 0" stroke="#fff" strokeWidth="1.5" strokeLinecap="round"/>
  </svg>;
}

type OrbitProps = {
  children: ReactNode;
  hidden: boolean;
  disabled: boolean;
  workEnabled: boolean;
  onManage: (view:ManagementView, opener:HTMLButtonElement) => void;
  onPlan?: (opener: HTMLButtonElement) => void;
};

const groups = [
  { title:"내 일정", icon:"📋", items:[
    ["내 업무","📍",".today-personal"], ["기한 경과","⏰",".today-late-preview"], ["계획","✍️","plan"],
  ]},
  { title:"협조·공유", icon:"💬", items:[
    ["협조 업무","🔔",".today-cooperation"], ["확인 대기","⏳",".today-help-waiting > summary"], ["공유 업무","🤝",".today-shared"],
  ]},
  { title:"업무 관리", icon:"📂", items:[
    [managementLabels.work,"📥","work"], [managementLabels.history,"✅","history"], [managementLabels.trash,"🗑️","trash"],
  ]},
] as const;

// Underdamped spring, starting at rest. Only compositor properties animate.
const spring = Array.from({length: 32}, (_,i)=>{
  const t=i/60;
  return i===31?0:Math.exp(-11*t)*(Math.cos(19*t)+11/19*Math.sin(19*t));
});
function unfold(row: HTMLElement, from: HTMLElement) {
  const win = row.ownerDocument.defaultView;
  if (!win || win.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const start=from.getBoundingClientRect();
  const targets=Array.from(row.querySelectorAll("button"), button=>({button,rect:button.getBoundingClientRect()}));
  for (const [index,{button,rect}] of targets.entries()) {
    const dx=start.left+start.width/2-rect.left-rect.width/2;
    const dy=start.top+start.height/2-rect.top-rect.height/2;
    button.animate?.(spring.map((d,i)=>({
      transform:`translate(${dx*d}px, ${dy*d}px) scale(${1-d*.7}) rotate(${-14*d}deg)`,
      opacity:Math.min(i/5,1),
    })), {duration:510,delay:index*60,fill:"backwards"});
  }
}

export function TodayOrbit({children,hidden,disabled,onPlan,workEnabled,onManage}: OrbitProps) {
  const id=useId();
  const root=useRef<HTMLButtonElement>(null);
  const toolbar=useRef<HTMLDivElement>(null);
  const [open,setOpen]=useState(false);
  const [branch,setBranch]=useState("");
  const [available,setAvailable]=useState<string[]>([]);
  const visible=open&&!disabled&&!hidden;
  const close=()=>{setOpen(false);setBranch("");};
  const locate=(selector:string)=>root.current?.closest(".today-timeline")?.querySelector<HTMLElement>(selector);
  // Mirror only the destinations actually rendered by this user's settings.
  useLayoutEffect(()=>{
    if (!visible) {if(open) close();return;}
    const next:string[]=[];
    for(const group of groups) for(const [, ,selector] of group.items) {
      if(isManagement(selector)) {
        if(selector!=="work" || workEnabled) next.push(selector);
      } else if(selector==="plan"?onPlan:locate(selector)) next.push(selector);
    }
    if (next.join()!==available.join()) setAvailable(next);
  });
  const selected=groups.find(group=>group.title===branch);
  const items=selected?.items.filter(([, ,selector])=>available.includes(selector))??[];
  const groupNames=groups.filter(group=>group.items.some(([, ,selector])=>available.includes(selector)));
  const groupKey=groupNames.map(group=>group.title).join();
  const itemKey=items.map(item=>item[2]).join();
  const moveFocus=(next?:HTMLButtonElement|null)=>{
    const bar=toolbar.current;
    if (!bar) return;
    const buttons=Array.from(bar.querySelectorAll("button"));
    const target=next||buttons[0];
    buttons.forEach(button=>{button.tabIndex=button===target?0:-1});
    target?.focus({preventScroll:true});
  };
  useLayoutEffect(()=>{
    if(!visible || !root.current || !toolbar.current || !groupKey)return;
    const bar=toolbar.current;
    const home=root.current;
    unfold(bar.querySelector(".orbit-groups")!,home);
    moveFocus();
    const outside=(event:Event)=>{
      if (!bar.contains(event.target as Node)&&event.target!==home&&!home.contains(event.target as Node)) close();
    };
    const doc=home.ownerDocument;
    doc.addEventListener("pointerdown",outside,true);
    doc.addEventListener("focusin",outside,true);
    return ()=>{
      doc.removeEventListener("pointerdown",outside,true);
      doc.removeEventListener("focusin",outside,true);
    };
  },[visible,groupKey]);
  useLayoutEffect(()=>{
    if (!visible || !branch || !toolbar.current) return;
    const bar=toolbar.current;
    const active=bar.querySelector<HTMLButtonElement>(".orbit-groups button[aria-expanded=true]");
    const row=bar.querySelector<HTMLElement>(".orbit-choices");
    if (!active || !row){setBranch("");moveFocus(active);return;}
    unfold(row,active);
    moveFocus(row.querySelector<HTMLButtonElement>("button"));
  },[branch,visible,itemKey]);
  const go=(selector:string)=>{
    close();
    const home=root.current;
    if (!home) return;
    home.focus({preventScroll:true});
    if(selector==="plan"){onPlan?.(home);return;}
    if(isManagement(selector)){onManage(selector,home);return;}
    const destination=locate(selector);
    if(!destination)return;
    if(destination.matches("summary")&&!destination.parentElement?.hasAttribute("open")) destination.click();
    if(!destination.matches("button,summary"))destination.tabIndex=-1;
    destination.focus({preventScroll:true});
    destination.scrollIntoView({block:"start"});
  };
  return <div className="today-footer today-orbit" hidden={hidden}>
    {children}
    <button type="button" className="orbit-home" disabled={disabled} ref={root} aria-expanded={visible}
      aria-label={visible?"메뉴 닫기":"메뉴 열기"} aria-controls={visible?id:undefined}
      onClick={()=>visible?close():setOpen(true)}
      onKeyDown={e=>{if(e.key==="Escape")close();}}>
      <svg width="44" height="44" viewBox="0 0 36 36" aria-hidden="true" fill="none"
        stroke="white" strokeWidth="2.75" strokeLinecap="round">
        <path d={visible?"M10 10L26 26M26 10L10 26":"M8 11H28M8 18H28M8 25H28"}/>
      </svg>
      {visible?"닫기":"메뉴"}
    </button>
    {visible&&<div role="toolbar" ref={toolbar} id={id} aria-label="메뉴" className="orbit-panel"
      onKeyDown={e=>{
        if (e.key==="Escape"){
          e.preventDefault();e.stopPropagation();
          if(branch){
            moveFocus(e.currentTarget.querySelector<HTMLButtonElement>(".orbit-groups button[aria-expanded=true]"));
            setBranch("");
          } else {close();root.current?.focus();}
          return;
        }
        const buttons=Array.from(e.currentTarget.querySelectorAll("button"));
        const index=buttons.indexOf(e.target as HTMLButtonElement);
        const offset:Record<string,number>={ArrowLeft:-1,ArrowRight:1,ArrowDown:-1,ArrowUp:1,Home:-index,End:buttons.length-index-1};
        if(Object.hasOwn(offset,e.key)){
          e.preventDefault();
          moveFocus(buttons[(index+offset[e.key]+buttons.length)%buttons.length]);
        }
      }}>
      <div className="orbit-groups">
        {groupNames.map(group=><button type="button" key={group.title} aria-expanded={branch===group.title}
          onClick={e=>{moveFocus(e.currentTarget);setBranch(branch===group.title?"":group.title);}}>
          <span aria-hidden="true">{group.icon}</span>{group.title}
        </button>)}
      </div>
      {items.length>0 && <div className="orbit-choices" key={branch}>
        {items.map(([title,icon,selector])=><button type="button" key={selector} aria-label={title+" 이동"}
          onClick={()=>go(selector)}><span aria-hidden="true">{icon}</span>{title}</button>)}
      </div>}
    </div>}
  </div>;
}
