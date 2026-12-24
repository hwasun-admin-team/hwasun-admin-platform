import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { db, project, other, admin, openAccountLinkDatabase, asActor } from "./account-link-db-fixture";

const member = randomUUID(), peer = randomUUID(), outsider = randomUUID();
type List = { choices: string[]; items: {id: string; name: string; userId: string; status: string; page: string}[] };
function request(actor: string, action = "read", id: string | null = null, page: string | null = null, scope = project, expected = actor) {
  return asActor<List>(actor,"select public.portal_account_page_requests($1,$2,$3,$4,$5) result",[scope,expected,action,id,page]);
}
function account(actor: string, scope: string | null, command: object) {
  return asActor<{id:string; revision:number}>(actor,"select public.portal_account_command($1,$2,$3,$4) result",[scope, actor, randomUUID(), JSON.stringify(command)]);
}
const pages = (actor: string) => asActor<{allowedPages:string[]; personalPages:string[]; revision:number; role:string}>(
  actor, "select public.portal_role_page_read_v5($1,$2) result", [project,actor]);

beforeAll(async () => {
  await openAccountLinkDatabase(["account_page_requests"]);
  for (const [i,user] of [member,peer,outsider].entries()) {
    await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())",[user,"synthetic-" + i + "@example.invalid"]);
    if (user===outsider) continue;
    const row = await account(user,null,{type:"requestSignup",institutionCode:"hwasun",name:"Synthetic person",phone:"010-0000-0000",kind:"staff"});
    await account(admin,project,{type:"approveSignup",requestId:row.id,expectedRevision:row.revision,preset:"education",instructorId:null,
      expectedInstructorRevision:null,expectedAccountRevision:0});
  }
},90000);
afterAll(async()=>db?.close());

it("limits reading and requesting to active accounts and non-recovery areas in their own institution", async()=>{
  for (const read of [() => request(outsider), () => request(member,"review"),
    () => request(member,"read",null,null,other), () => request(member,"read",null,null,project,peer)]) {
    await expect(read()).rejects.toMatchObject({code:"42501"});
  }
  await expect(asActor(member,"select * from portal_private.account_page_requests",[])).rejects.toMatchObject({code:"42501"});
  await expect(asActor(member,"select public.portal_account_page_requests($1,$2,$3,$4,$5) result",
    [project,member,"request",null,"education-programs"])).rejects.toMatchObject({code:"22023"});
  const rights=await pages(member);
  const available=await request(member);
  expect(available.choices.length).toBeGreaterThan(2);
  for (const page of ["settings-access","account","unknown","common-staff-duties","dashboard-staff", ...rights.allowedPages.slice(0,2)]) {
    expect(available.choices).not.toContain(page);
    await expect(request(member,"request",randomUUID(),page)).rejects.toMatchObject({code:"23514"});
  }
});

it("does not offer suppressed inherited pages that cannot be added as v5 exceptions", async()=>{
  const rights = await pages(member);
  await db.query("update public.portal_access_accounts set personal_pages_only=true where project_id=$1 and user_id=$2",[project,member]);
  try {
    const before=await request(member);
    expect(rights.allowedPages).toContain("education-programs");
    expect((await pages(member)).allowedPages).not.toContain("education-programs");
    expect(before.choices).not.toContain("education-programs");
  } finally {
    await db.query("update public.portal_access_accounts set personal_pages_only=false where project_id=$1 and user_id=$2",[project,member]);
  }
});

it("prevents duplicates and self-approval, isolates histories and records cancellation and rejection", async()=>{
  const [first,second]=(await request(member)).choices;
  const id=randomUUID(), later=randomUUID();
  await request(member,"request",id,first);
  const repeated=await request(member,"request",id,first);
  expect(repeated.choices).not.toContain(first);
  expect(repeated.choices).toContain(second);
  expect(repeated.items).toHaveLength(1);
  await expect(request(member,"request",randomUUID(),first)).rejects.toMatchObject({code:"23505"});
  await expect(request(member,"approve",id)).rejects.toMatchObject({code:"42501"});
  await expect(request(admin,"approve",id,null,other)).rejects.toMatchObject({code:"42501"});
  await expect(request(peer,"cancel",id)).rejects.toMatchObject({code:"42501"});
  expect((await request(peer)).items).toHaveLength(0);
  expect((await request(admin,"review")).items[0]).toMatchObject({id,userId:member,name:"Synthetic person",status:"pending"});
  expect((await request(member,"cancel",id)).items[0].status).toBe("cancelled");
  await request(member,"request",later,first);
  await request(admin,"reject",later);
  await expect(request(admin,"approve",later)).rejects.toMatchObject({code:"40001"});
  expect((await request(member)).items.find(item=>item.id===later)?.status).toBe("rejected");
  expect((await pages(member)).allowedPages).not.toContain(first);
});

it("extends only the applicant’s explicit menu, retaining prior additions and existing data rights", async()=>{
  const [first,second]=(await request(member)).choices;
  const raw=async()=>db.query("select permissions,kind,revision from public.portal_access_accounts where project_id=$1 and user_id=$2",[project,member]);
  const original=await raw();
  const prior=await pages(member);
  for (const page of [first,second]) {
    const id=randomUUID();
    await request(member,"request",id,page);
    expect((await pages(member)).allowedPages).not.toContain(page);
    await request(admin,"approve",id);
    await request(admin,"approve",id);
    expect((await request(member)).items.find(row=>row.id===id)?.status).toBe("approved");
    expect((await request(member)).choices).not.toContain(page);
  }
  const after=await pages(member);
  expect(after.personalPages).toEqual(expect.arrayContaining([first,second]));
  expect(after.revision).toBe(prior.revision+2);
  expect((await pages(peer)).personalPages).toEqual([]);
  expect((await raw()).rows).toEqual(original.rows);
});

it("does not grant a page blocked after submission or accept a stale account", async()=>{
  const [first,second]=(await request(peer)).choices, id=randomUUID(), later=randomUUID();
  await request(peer,"request",id,first);
  const rights=await pages(peer);
  await asActor(admin,"select public.portal_role_page_command_v5($1,$2,$3,$4) result",[project,admin,randomUUID(),JSON.stringify({
    type:"saveRolePages",expectedRevision:rights.revision,role:rights.role,allowedPages:[],blockedPages:[first],roleExceptionPages:[]
  })]);
  await expect(request(admin,"approve",id)).rejects.toMatchObject({code:"23514"});
  expect((await request(member)).choices).not.toContain(first);
  expect((await request(peer)).items[0].status).toBe("pending");
  await request(peer,"request",later,second);
  await account(admin,project,{type:"unlinkAccount",userId:peer,expectedRevision:1});
  await expect(request(admin,"approve",later)).rejects.toMatchObject({code:"40001"});
  await expect(request(peer)).rejects.toMatchObject({code:"42501"});
});
