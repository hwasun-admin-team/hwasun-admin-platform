import {it,expect,vi} from 'vitest';
import {decodeTerm,encodeTerm,evaluationTransfer,EvaluationStorageError,type EvaluationConnection} from '../src/evaluation-storage';
import {FoundationCloudError, type FoundationMetadata, type FoundationScope} from '../src/foundation-cloud-repository';
import {parseEvaluation} from '../src/evaluation-results';
import {satisfactionHeaders} from '../src/evaluation-schema';
const blank=()=>({start:'2026-12-01',end:'2026-12-01',monitoringStart:'',monitoringEnd:'',satisfaction:null,monitoring:null,links:new Map([['synthetic course','synthetic id']]),comments:'합성 의견',commentsEdited:true,improvements:'합성 개선',improvementNotes:new Map([['교구','합성']]),improvementMappings:new Map([['합성 항목','교구']])});
it('roundtrips anonymous response rows, mappings and Korean multiline comments',()=>{
 const value={...blank(),satisfaction:parseEvaluation(satisfactionHeaders.join('\t')+'\n'+['time','SYNTHETIC COURSE','','',...Array(6).fill('5'),'','"합성\n의견"','그렇다'].join('\t'),'satisfaction','synthetic.tsv')};
 expect(decodeTerm(JSON.parse(JSON.stringify(encodeTerm(value))))).toEqual(value);
 expect(()=>decodeTerm({...encodeTerm(value),end:'2026-11-30'})).toThrow('종료일');
 expect(()=>decodeTerm({...encodeTerm(value),links:[[1,2]]})).toThrow();
});
it('restores an imported response table near the upload limit without re-quoting its cells', () => {
 const headers = satisfactionHeaders.join('\t') + '\n';
 const row = ['time', 'SYNTHETIC COURSE', '', '', ...Array(6).fill('5'), '', 'x'.repeat(512), 'yes'].join('\t') + '\n';
 const count = Math.floor((2 * 1024 * 1024 - 1024) / row.length);
 const satisfaction = parseEvaluation(headers + row.repeat(count), 'satisfaction', 'synthetic.tsv');
 const data = decodeTerm(encodeTerm({ ...blank(), satisfaction }));
 expect(data.satisfaction?.rows).toEqual(satisfaction.rows);
});
it('uses existing protected library and validates archive institution and semester',async()=>{
 const {evaluationArchive,readEvaluationArchive}=await import('../src/evaluation-storage');
 const archive=evaluationArchive('synthetic-project','2026-2',blank());
 expect(readEvaluationArchive(archive,'synthetic-project','2026-2')).toEqual(blank());
 expect(()=>readEvaluationArchive(archive,'other','2026-2')).toThrow('기관');
 expect(()=>readEvaluationArchive(archive,'synthetic-project','2026-1')).toThrow('기관');
 let actor='synthetic-user';let item:any=null;let stored='';let writes=0;
 const repository:any={list:async()=>({items:item?[item]:[]}),download:async()=>({item,version:{id:item.currentVersionId},bytes:new TextEncoder().encode(stored)}),uploadNew:async(scope:any,file:File,metadata:any,requestId:string,id:string)=>{writes++;stored=await file.text();return item={id,projectId:scope.projectId,revision:1,currentVersionId:requestId,metadata};},uploadRevision:async(scope:any,id:string,revision:number,file:File,metadata:any,requestId:string)=>{if(item.revision!==revision)throw new FoundationCloudError('conflict','다른 저장본이 먼저 반영');writes++;stored=await file.text();return item={id,projectId:scope.projectId,revision:revision+1,currentVersionId:requestId,metadata};}};
 const connection:any={userId:actor,projectId:'synthetic-project',canWrite:true,repository,client:{auth:{getUser:async()=>({data:{user:{id:actor}}})}}};
 expect(await evaluationTransfer(connection,'2026-2',null)).toEqual({revision:0,data:null});
 await evaluationTransfer(connection,'2026-2',{revision:0,requestId:crypto.randomUUID(),data:blank()});
 expect((await evaluationTransfer(connection,'2026-2',null)).data).toEqual(blank());
 await evaluationTransfer(connection,'2026-2',{revision:1,requestId:crypto.randomUUID(),data:{...blank(),comments:'수정'}});
 expect(item.revision).toBe(2);expect(writes).toBe(2);
 item.revision=3;
 await expect(evaluationTransfer(connection,'2026-2',{revision:2,requestId:crypto.randomUUID(),data:blank()})).rejects.toBeInstanceOf(EvaluationStorageError);
 actor='other';await expect(evaluationTransfer(connection,'2026-2',null)).rejects.toThrow('계정');
});

it('shares the term item ID across operators with separate attempt IDs', async () => {
 const projectId = 'synthetic-project';
 const firstRequest = crypto.randomUUID();
 const secondRequest = crypto.randomUUID();
 const reservations = new Map<string, string>();
 const uploadNew = vi.fn(async (scope: FoundationScope, _file: File, metadata: FoundationMetadata, requestId: string, itemId: string) => {
  const owner = reservations.get(requestId);
  if (owner && owner !== scope.userId) throw new FoundationCloudError('conflict', 'synthetic reserved request');
  reservations.set(requestId, scope.userId);
  if (scope.userId === 'first-operator') throw new FoundationCloudError('unavailable', 'synthetic lost upload');
  return { id: itemId, projectId, revision: 1, currentVersionId: requestId, metadata };
 });
 const connection = (userId: string) => ({
  userId, projectId, canWrite: true, repository: { uploadNew },
  client: { auth: { getUser: async () => ({ data: { user: { id: userId } } }) } },
 }) as unknown as EvaluationConnection;
 const first = connection('first-operator');
 const firstSave = { revision: 0, requestId: firstRequest, data: blank() };
 await expect(evaluationTransfer(first, '2026-2', firstSave)).rejects.toMatchObject({ code: 'unavailable' });
 await expect(evaluationTransfer(first, '2026-2', firstSave)).rejects.toMatchObject({ code: 'unavailable' });
 await expect(evaluationTransfer(connection('second-operator'), '2026-2', {
  revision: 0, requestId: secondRequest, data: { ...blank(), comments: '다른 합성 의견' },
 })).resolves.toMatchObject({ revision: 1 });

 const calls = uploadNew.mock.calls;
 expect(calls.map(call => call[3])).toEqual([firstRequest, firstRequest, secondRequest]);
 expect(new Set(calls.map(call => call[4])).size).toBe(1);
 expect(calls[0][4]).toMatch(/^[0-9a-f-]{36}$/);
 expect(calls[0][4]).not.toBe(firstRequest);
 expect(calls[0][4]).not.toBe(secondRequest);
});
