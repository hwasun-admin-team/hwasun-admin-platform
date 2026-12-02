import {describe,it,expect,vi} from "vitest";
import {MeetingStorage,meetingArchive,readMeetingArchive,meetingKey} from "../src/meeting-storage";
import {FoundationCloudError} from "../src/foundation-cloud-repository";

describe("meeting protected round archives",()=>{
 it("preserves attachment bytes and isolates project, year and round",()=>{
   const bytes=Uint8Array.from([0,255,1,128,42]);
   const text=meetingArchive("synthetic-project","2026-7",bytes);
   expect(readMeetingArchive(text,"synthetic-project","2026-7")).toEqual(bytes);
   expect(()=>readMeetingArchive(text,"other","2026-7")).toThrow();
   expect(()=>readMeetingArchive(text,"synthetic-project","2027-7")).toThrow();
   expect(()=>meetingKey("2026-02-30",1)).toThrow();
   expect(meetingKey("2026-12-01",7)).toBe("2026-7");
   expect(()=>meetingArchive("p","2026-7",new Uint8Array(16*1024*1024))).toThrow("15MB");
 });
 it("restores attachments large enough to exercise the full encoded archive",()=>{
   const bytes=new Uint8Array(4*1024*1024).fill(169);
   bytes[bytes.length-1]=37;
   const text=meetingArchive("synthetic-project","2026-7",bytes);
   const restored=readMeetingArchive(text,"synthetic-project","2026-7");
   expect(restored.byteLength).toBe(bytes.byteLength);
   expect(restored.every((byte,index)=>byte===bytes[index])).toBe(true);
 });
 it("reloads a round in a new session, revises with optimistic locking and denies changed actors",async()=>{
   let actor="synthetic-operator",stored="",item:any=null;
   const repository:any={
     list:async()=>({items:item?[item]:[]}),
     download:async()=>({item,version:{id:item.currentVersionId},bytes:new TextEncoder().encode(stored)}),
     uploadNew:vi.fn(async(scope:any,file:File,metadata:any,requestId:string,id:string)=>{
       if(item) throw new FoundationCloudError("conflict","회차 중복");
       stored=await file.text();return item={id,projectId:scope.projectId,revision:1,currentVersionId:requestId,metadata};
     }),
     uploadRevision:vi.fn(async(scope:any,id:string,revision:number,file:File,metadata:any,requestId:string)=>{
       if(item.revision!==revision) throw new FoundationCloudError("conflict","다른 담당자가 수정했습니다.");
       stored=await file.text();return item={id,projectId:scope.projectId,revision:revision+1,currentVersionId:requestId,metadata};
     })
   };
   const connection:any={userId:actor,projectId:"synthetic-project",canWrite:true,repository,client:{auth:{getUser:async()=>({data:{user:{id:actor}}})}}};
   const store=new MeetingStorage(connection),bytes=Uint8Array.from([10,20,30]);
   const first=await store.save("2026-7",bytes,null,crypto.randomUUID());
   const next=new MeetingStorage(connection);
   expect(await next.list()).toEqual([first]);expect(await next.load(first)).toEqual(bytes);
   await next.save("2026-7",bytes,first,crypto.randomUUID());
   await expect(store.save("2026-7",bytes,first,crypto.randomUUID())).rejects.toMatchObject({code:"conflict"});
   await expect(store.save("2026-7",bytes,null,crypto.randomUUID())).rejects.toMatchObject({code:"conflict"});
   connection.canWrite=false;await expect(store.save("2026-8",bytes,null,crypto.randomUUID())).rejects.toThrow("권한");
   actor="other";await expect(store.list()).rejects.toThrow("계정");
 });
 it("keeps the same round identity with distinct retry reservations",async()=>{
   const uploadNew=vi.fn(async(_s:any,_f:any,_m:any,requestId:string,id:string)=>({id,revision:1,currentVersionId:requestId}));
   const c:any={userId:"operator",projectId:"synthetic",canWrite:true,repository:{uploadNew},client:{auth:{getUser:async()=>({data:{user:{id:"operator"}}})}}};
   await new MeetingStorage(c).save("2026-1",new Uint8Array([1]),null,"request-one");
   await new MeetingStorage(c).save("2026-1",new Uint8Array([1]),null,"request-two");
   expect(uploadNew.mock.calls[0][4]).toBe(uploadNew.mock.calls[1][4]);
   expect(uploadNew.mock.calls[0][3]).not.toBe(uploadNew.mock.calls[1][3]);
 });
});
