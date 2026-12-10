import {it,expect} from "vitest";
import {academicPreview,parseInstitutionEvents} from "../src/institution-calendar";
it("keeps academic draft provenance separate and does not write or promote it",()=>{
 const data={schema:1,revision:1,notes:{},teachingDays:{},events:[{id:"synthetic",start:"2026-12-10",end:"2026-12-10",text:"합성 초안",category:"event",academic:true,color:"#fff3a5"}]};
 const entries=academicPreview({getItem:()=>JSON.stringify(data)});
 expect(entries).toMatchObject([{id:"draft:synthetic",title:"합성 초안",source:"draft",revision:0}]);
 expect(()=>parseInstitutionEvents({projectId:"p",actorId:"u",canManage:false,events:entries},"p","u")).toThrow();
 expect(()=>parseInstitutionEvents({projectId:"other",actorId:"u",canManage:false,events:[]},"p","u")).toThrow();
});
