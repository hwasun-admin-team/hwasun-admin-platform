import { test, expect } from '@playwright/test';
test('evaluation server roundtrip and date-only ranges',async({page})=>{
 await page.goto('/?view=evaluation-feedback');
 await page.evaluate(async()=>{
  const {EvaluationWorkspace}=await import(String('/src/evaluation-workspace.ts'));
  const server=new Map();
  const client={auth:{getUser:async()=>({data:{user:{id:'synthetic-user'}}})}};
  const repository={
   list:async()=>({items:[...server.values()].map(x=>x.item)}),
   download:async(_scope:any,id:string)=>{const x=[...server.values()].find(x=>x.item.id===id);return {...x,version:{id:x.item.currentVersionId}};},
   uploadNew:async(scope:any,file:File,metadata:any,requestId:string,id:string)=>{const item={id,projectId:scope.projectId,revision:1,currentVersionId:requestId,metadata};server.set(metadata.referenceLocation,{item,bytes:new Uint8Array(await file.arrayBuffer())});return item;},
   uploadRevision:async(scope:any,id:string,revision:number,file:File,metadata:any,requestId:string)=>{const item={id,projectId:scope.projectId,revision:revision+1,currentVersionId:requestId,metadata};server.set(metadata.referenceLocation,{item,bytes:new Uint8Array(await file.arrayBuffer())});return item;}
  };
  const context=()=>({key:'synthetic-user:synthetic-project',storage:{client,repository,userId:'synthetic-user',projectId:'synthetic-project',canWrite:true},programs:null,engagement:null});
  const mount=()=>{const old=(window as any).syntheticWorkspace;old?.clear();document.body.innerHTML='<section id="synthetic-host"></section>';const workspace=new EvaluationWorkspace(context);(window as any).syntheticWorkspace=workspace;workspace.view();workspace.mount(document.querySelector('#synthetic-host')!);};
  (window as any).remountSynthetic=mount; mount();
 });
 await expect(page.getByRole('status')).toContainText('저장 자료가 없습니다');
 await page.locator('#ew-start').fill('2026-12-01');await page.locator('#ew-end').fill('2026-12-01');
 await expect(page.locator('.ew-report-period').first()).toContainText('2026-12-01 ~ 2026-12-01');
 await page.locator('#ew-save').click();await expect(page.getByRole('status')).toContainText('서버 저장을 확인');
 await page.evaluate(()=>(window as any).remountSynthetic());
 await expect(page.locator('#ew-start')).toHaveValue('2026-12-01');await expect(page.getByRole('status')).toContainText('불러왔습니다');
 await page.locator('#ew-semester').selectOption('1');await expect(page.getByRole('status')).toContainText('저장 자료가 없습니다');await expect(page.locator('#ew-start')).toHaveValue('');
 await page.locator('#ew-semester').selectOption('2');await expect(page.locator('#ew-start')).toHaveValue('2026-12-01');
});
test('both result panels accept dropped files and reject multiple files',async({page})=>{
 await page.goto('/?view=evaluation-feedback');
 for(const kind of ['satisfaction','monitoring']){
  await page.locator(`[data-ew-tab=${kind}]`).click();
  const dt=await page.evaluateHandle(async(kind)=>{const {satisfactionHeaders,monitoringHeaders}=await import(String('/src/evaluation-schema.ts'));const headers=kind==='satisfaction'?satisfactionHeaders:monitoringHeaders;const row=kind==='satisfaction'?['time','SYNTHETIC COURSE','','',...Array(6).fill('5'),'','','그렇다']:['time','SYNTHETIC COURSE','','','','','(부원장) SYNTHETIC',...Array(10).fill('8'),'',''];const d=new DataTransfer();d.items.add(new File([headers.join('\t')+'\n'+row.join('\t')],'synthetic.tsv',{type:'text/tab-separated-values'}));return d;},kind);
  await page.locator(`[data-ew-drop=${kind}]`).dispatchEvent('drop',{dataTransfer:dt});
  await expect(page.locator('.ew-metrics')).toContainText('1건');await dt.dispose();
 }
 const multiple=await page.evaluateHandle(()=>{const d=new DataTransfer();d.items.add(new File(['synthetic'],'a.tsv'));d.items.add(new File(['synthetic'],'b.tsv'));return d;});
 await page.locator('[data-ew-drop=monitoring]').dispatchEvent('drop',{dataTransfer:multiple});
 await expect(page.locator('#evaluation-workspace [role=status]')).toContainText('한 번에 하나씩');
 await expect(page.locator('.ew-metrics')).toContainText('1건');await multiple.dispose();
 await page.locator('[data-ew-drop=monitoring]').scrollIntoViewIfNeeded();
 await page.screenshot({path:'.cache/evaluation-updated.png',fullPage:false});
});
