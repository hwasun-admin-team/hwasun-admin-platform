import { useId, useLayoutEffect, useRef, type ReactNode } from "react";

export function FormsModal({title,close,locked,children,wide=false}:{
  title:string;close:()=>void;locked?:boolean;children:ReactNode;wide?:boolean
}) {
  const titleId=useId();
  const dialog=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{
    const opener=document.activeElement;
    const node=dialog.current!;
    node.showModal();
    node.querySelector<HTMLElement>("[data-wf-focus]")?.focus();
    return ()=>{
      node.close();
      if(opener instanceof HTMLElement && opener.isConnected) opener.focus({preventScroll:true});
    };
  },[]);
  return <dialog ref={dialog} className={"wf-modal"+(wide?" wf-wide":"")} aria-labelledby={titleId}
    onCancel={e=>{e.preventDefault();e.stopPropagation();if(!locked) close();}}>
    <header><h2 id={titleId}>{title}</h2>
      <button type="button" aria-label="닫기" disabled={locked} onClick={close}>×</button>
    </header>
    {children}
  </dialog>;
}
