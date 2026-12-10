import { SupabaseFoundationRepository, FoundationCloudError, type FoundationItem } from "./foundation-cloud-repository";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Term } from "./evaluation-workspace";
import { parseEvaluationTable } from "./evaluation-results";

export class EvaluationStorageError extends Error {}
export type EvaluationConnection = {client: SupabaseClient; userId: string; projectId: string; canWrite: boolean; repository?: Pick<SupabaseFoundationRepository,"list"|"download"|"uploadNew"|"uploadRevision">};
export function encodeTerm(term: Term) {
  return {...term, links: [...term.links], improvementNotes: [...term.improvementNotes], improvementMappings: [...term.improvementMappings]};
}
export function decodeTerm(raw: unknown): Term {
  if (!raw || typeof raw !== "object") throw Error("저장 자료 형식을 확인해 주세요.");
  const v = raw as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const key of ["start", "end", "monitoringStart", "monitoringEnd", "comments", "improvements"]) {
    if (typeof v[key] !== "string" || (v[key] as string).length > 50000) throw Error("저장 자료의 문구·날짜를 확인해 주세요.");
    result[key] = v[key];
  }
  for (const key of ["start", "end", "monitoringStart", "monitoringEnd"]) {
    const date = String(result[key]).slice(0,10);
    if (date && (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date)) throw Error("날짜를 확인해 주세요.");
    result[key] = date;
  }
  if ((result.start && result.end && String(result.start) > String(result.end)) || (result.monitoringStart && result.monitoringEnd && String(result.monitoringStart) > String(result.monitoringEnd))) throw Error("종료일은 시작일과 같거나 이후여야 합니다.");
  if (typeof v.commentsEdited !== "boolean") throw Error("의견 편집 상태를 확인해 주세요.");
  result.commentsEdited = v.commentsEdited;
  for (const key of ["links", "improvementNotes", "improvementMappings"]) {
    const entries = v[key];
    if (!Array.isArray(entries) || entries.length > 10000 || entries.some(e => !Array.isArray(e) || e.length !== 2 || e.some(x => typeof x !== "string" || x.length > 20000))) throw Error("과목·개선과제 연결을 확인해 주세요.");
    result[key] = new Map(entries);
  }
  for (const kind of ["satisfaction", "monitoring"] as const) {
    const d = v[kind] as {headers?: unknown; rows?: unknown; sourceName?: unknown; kind?: unknown} | null;
    if (d === null) { result[kind] = null; continue; }
    if (!d || d.kind !== kind || typeof d.sourceName !== "string" || d.sourceName.length > 200 || !Array.isArray(d.headers) || !Array.isArray(d.rows) || d.rows.length > 10000) throw Error("저장된 응답 표를 확인해 주세요.");
    const rows = [d.headers, ...d.rows];
    if (rows.some(r => !Array.isArray(r) || r.some(c => typeof c !== "string" || c.length > 20000))) throw Error("저장된 응답 셀을 확인해 주세요.");
    result[kind] = parseEvaluationTable(d.headers as string[], d.rows as string[][], kind, d.sourceName);
  }
  return result as Term;
}

const repositories = new WeakMap<SupabaseClient, SupabaseFoundationRepository>();
const records = new WeakMap<object, Map<string, FoundationItem>>();
const archivePrefix = 'format,payload\nhwasun-evaluation-1,"';
export function evaluationArchive(projectId: string, term: string, data: Term) {
  return archivePrefix + JSON.stringify({projectId,term,data:encodeTerm(data)}).replaceAll('"','""') + '"\n';
}
export function readEvaluationArchive(text: string, projectId: string, term: string) {
  if (!text.startsWith(archivePrefix) || !text.endsWith('"\n') || text.length > 20*1024*1024) throw Error("평가 보관본 형식을 확인해 주세요.");
  const payload = text.slice(archivePrefix.length,-2).replaceAll('""','"');
  const v = JSON.parse(payload);
  if (archivePrefix + payload.replaceAll('"','""') + '"\n' !== text || v.projectId !== projectId || v.term !== term) throw Error("현재 기관·학기의 평가 보관본이 아닙니다.");
  return decodeTerm(v.data);
}
async function archiveItemId(projectId: string, term: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode("evaluation/archive/v1/"+projectId+"/"+term)));
  bytes[6]=(bytes[6]&15)|80; bytes[8]=(bytes[8]&63)|128;
  const h=Array.from(bytes.slice(0,16),b=>b.toString(16).padStart(2,"0")).join("");
  return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}
export async function evaluationTransfer(connection: EvaluationConnection, term: string, save: {revision: number; requestId: string; data: Term} | null) {
  const verify = async () => {
    const user = await connection.client.auth.getUser();
    if (user.error || user.data.user?.id !== connection.userId) throw new EvaluationStorageError("로그인 계정이 변경되었습니다. 다시 로그인해 주세요.");
  };
  await verify();
  if (!/^(20[2-9][0-9]|21[0-9]{2}|2200)-[12]$/.test(term)) throw new EvaluationStorageError("학기를 확인해 주세요.");
  let repository = connection.repository ?? repositories.get(connection.client);
  if (!repository) { const created = new SupabaseFoundationRepository(connection.client); repositories.set(connection.client,created); repository = created; }
  let cache = records.get(repository); if (!cache) {cache=new Map();records.set(repository,cache);}
  const scope={userId:connection.userId,projectId:connection.projectId}, key=scope.userId+":"+scope.projectId+":"+term;
  const reference="evaluation/archive/v1/"+term;
  try {
    if (!save) {
      const snapshot=await repository.list(scope);
      const items=snapshot.items.filter(i=>i.projectId===scope.projectId && i.metadata.referenceLocation===reference && i.metadata.visibility==="operators" && i.metadata.bundleId==="operations");
      if (items.length>1) throw new EvaluationStorageError("이 학기에 보관본이 여러 개 있습니다. 자료실에서 확인해 주세요.");
      if (!items.length) {await verify();cache.delete(key);return {revision:0,data:null};}
      const item=items[0];
      const result=await repository.download(scope,item.id,item.currentVersionId);
      if (result.item.projectId!==scope.projectId || result.item.revision!==item.revision || result.version.id!==item.currentVersionId) throw new EvaluationStorageError("조회 중 저장본이 바뀌었습니다. 다시 불러와 주세요.");
      const data=readEvaluationArchive(new TextDecoder("utf-8",{fatal:true}).decode(result.bytes),scope.projectId,term);
      await verify();cache.set(key,item);return {revision:item.revision,data};
    }
    if (!connection.canWrite) throw new EvaluationStorageError("현재 계정의 자료 보관 권한을 확인해 주세요.");
    const old=cache.get(key);
    if (save.revision>0 && (!old || old.revision!==save.revision)) throw new EvaluationStorageError("학기 서버 자료를 다시 불러와 주세요.");
    const data=decodeTerm(encodeTerm(save.data));
    const file=new File([evaluationArchive(scope.projectId,term,data)],term+"-평가-편집보관본.csv",{type:"text/csv"});
    const metadata={bundleId:"operations" as const,title:term.replace("-","년 ")+"학기 만족도·모니터링",documentKind:"personalRecord" as const,visibility:"operators" as const,academicYear:Number(term.split("-")[0]),semester:Number(term.split("-")[1]) as 1|2,referenceLocation:reference};
    // The archive ID is common to the term; each attempt has its own upload reservation.
    const item = save.revision === 0
      ? await repository.uploadNew(scope, file, metadata, save.requestId, await archiveItemId(scope.projectId, term))
      : await repository.uploadRevision(scope, old!.id, save.revision, file, metadata, save.requestId);
    await verify();
    cache.set(key,item);
    return {revision:item.revision,data};
  } catch(error) {
    if (error instanceof FoundationCloudError && ["access","conflict","contract"].includes(error.code)) throw new EvaluationStorageError(error.message);
    throw error;
  }
}
