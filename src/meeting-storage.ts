import { SupabaseFoundationRepository, FoundationCloudError, foundationMaxBytes, type FoundationItem } from "./foundation-cloud-repository";
import type { SupabaseClient } from "@supabase/supabase-js";

export type MeetingConnection = {client: SupabaseClient; userId: string; projectId: string; canWrite: boolean; repository?: Pick<SupabaseFoundationRepository,"list"|"download"|"uploadNew"|"uploadRevision">};
const prefix = "format,payload\nhwasun-meeting-1,\"";
export function meetingKey(date: string, round: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date || date < "1900-01-01" || date > "2200-12-31" || !Number.isInteger(round) || round < 1 || round > 999) throw Error("회의일과 회차를 확인하세요.");
  return date.slice(0,4)+"-"+round;
}
export function meetingArchive(project: string, key: string, bytes: Uint8Array) {
  if (bytes.byteLength > Math.floor((foundationMaxBytes-1024)*3/4)) throw Error("회의 서버 보관은 첨부 포함 약 15MB까지 가능합니다. 사진 크기를 줄이거나 묶음 파일로 별도 보관하세요.");
  let binary = "";
  for (let i=0;i<bytes.length;i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
  const text = prefix+JSON.stringify([project,key,btoa(binary)]).replaceAll('"','""')+'"\n';
  if (new TextEncoder().encode(text).length > foundationMaxBytes) throw Error("회의 서버 보관은 첨부 포함 약 15MB까지 가능합니다. 사진 크기를 줄이거나 묶음 파일로 별도 보관하세요.");
  return text;
}
export function readMeetingArchive(text: string, project: string, key: string) {
  if (text.length > foundationMaxBytes || !text.startsWith(prefix) || !text.endsWith('"\n')) throw Error("회의 보관본 형식을 확인하세요.");
  const payload=text.slice(prefix.length,-2).replaceAll('""','"');
  const v=JSON.parse(payload);
  if (prefix+payload.replaceAll('"','""')+'"\n' !== text || !Array.isArray(v) || v.length!==3 || v[0]!==project || v[1]!==key || typeof v[2]!=="string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(v[2])) throw Error("현재 기관·회차의 회의 보관본이 아닙니다.");
  return Uint8Array.from(atob(v[2]),c=>c.charCodeAt(0));
}
export class MeetingStorage {
  private repository: NonNullable<MeetingConnection["repository"]>;
  constructor(private connection: MeetingConnection) { this.repository=connection.repository ?? new SupabaseFoundationRepository(connection.client); }
  private async verify(write=false) {
    const c=this.connection, result=await c.client.auth.getUser();
    if(result.error || result.data.user?.id!==c.userId) throw Error("로그인 계정이 변경되었습니다.");
    if(write && !c.canWrite) throw Error("회의 자료 보관 권한을 확인하세요.");
  }
  async list() {
    await this.verify();
    const c=this.connection, snapshot=await this.repository.list(c);
    await this.verify();
    return snapshot.items.filter(i=>i.projectId===c.projectId && i.metadata.bundleId==="operations" && i.metadata.visibility==="operators" && /^meetings\/archive\/v1\/\d{4}-[1-9]\d{0,2}$/.test(i.metadata.referenceLocation ?? "")).sort((a,b)=>(b.metadata.academicYear??0)-(a.metadata.academicYear??0) || Number(b.metadata.referenceLocation!.split("-").at(-1))-Number(a.metadata.referenceLocation!.split("-").at(-1)));
  }
  async load(item: FoundationItem) {
    await this.verify();
    const c=this.connection;
    if(item.projectId!==c.projectId) throw Error("기관이 다른 보관본입니다.");
    const result=await this.repository.download(c,item.id,item.currentVersionId);
    await this.verify();
    if(result.item.projectId!==c.projectId || result.item.revision!==item.revision || result.version.id!==item.currentVersionId) throw Error("보관본이 변경되었습니다. 목록을 새로 불러오세요.");
    return readMeetingArchive(new TextDecoder("utf-8",{fatal:true}).decode(result.bytes),c.projectId,item.metadata.referenceLocation!.split("/").at(-1)!);
  }
  async save(key: string, bytes: Uint8Array, old: FoundationItem | null, requestId: string) {
    await this.verify(true);
    if(!/^\d{4}-[1-9]\d{0,2}$/.test(key)) throw Error("회차를 확인하세요.");
    const c=this.connection, reference="meetings/archive/v1/"+key;
    if(old && (old.projectId!==c.projectId || old.metadata.referenceLocation!==reference)) throw Error("저장 회차를 확인하세요.");
    const metadata={bundleId:"operations" as const,title:key.split("-")[0]+"년 "+key.split("-")[1]+"차 주간회의",documentKind:"personalRecord" as const,visibility:"operators" as const,academicYear:Number(key.slice(0,4)),referenceLocation:reference};
    const file=new File([meetingArchive(c.projectId,key,bytes)],key+"-회의보관본.csv",{type:"text/csv"});
    const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(reference+"/"+c.projectId)));
    hash[6]=(hash[6]&15)|80;hash[8]=(hash[8]&63)|128;
    const h=Array.from(hash.slice(0,16),b=>b.toString(16).padStart(2,"0")).join("");
    const id=`${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
    const item=old ? await this.repository.uploadRevision(c,old.id,old.revision,file,metadata,requestId) : await this.repository.uploadNew(c,file,metadata,requestId,id);
    await this.verify(true);
    return item;
  }
}
export { FoundationCloudError };
