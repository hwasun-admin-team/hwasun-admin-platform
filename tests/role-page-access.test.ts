import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { AccountAccessError } from "../src/account-access-repository";
import { RolePageAccessController } from "../src/role-page-access-controller";
import { parseRolePageCommand, parseRolePageReceipt, parseRolePageSnapshot, rolePageAllowed, rolePageMandatoryPages } from "../src/role-page-access-model";
import { SupabaseRolePageAccessRepository, type RolePageAccessRepository } from "../src/role-page-access-repository";
import { rolePageRoles, type RolePageAccessCommand, type RolePageAccessReceipt, type RolePageAccessSnapshot } from "../src/role-page-access-types";
import { actor, deferred, otherActor, otherProject, project, request, scope, target } from "./account-access-client-fixture";

const staff = (projectId = project): RolePageAccessSnapshot => ({ contractVersion:"role-page-5", actorId:actor, projectId, role:"staff", canManage:false, legacyWorkspace:false, personalPages:[], blockedPages:[], roleExceptionPages:[], revision:0, allowedPages:["dashboard-staff"], mandatoryPages:rolePageMandatoryPages("staff") });
const operator = (): RolePageAccessSnapshot => ({ ...staff(), role:"operator", canManage:true, mandatoryPages:rolePageMandatoryPages("operator",true), roles:rolePageRoles.map(role => ({ role, allowedPages:null, blockedPages:[], roleExceptionPages:[], defaultPages:["dashboard-staff"] })), assignments:[{ userId:target, displayName:"테스트 직원", role:"education", source:"default", canAssign:true, canCustomize:true, accountRevision:3, extraPages:[], eligiblePages:["dashboard-staff","operations-inventory"] }] });
const savePolicy = (): RolePageAccessCommand => ({ type:"saveRolePages", role:"education", expectedRevision:0, blockedPages:[], roleExceptionPages:[], allowedPages:["education-programs"] });
const assign = (): RolePageAccessCommand => ({ type:"assignPageRole", userId:target, role:"admin", expectedRevision:0, expectedAccountRevision:3 });
const receipt = (command: RolePageAccessCommand): RolePageAccessReceipt => {
  const base = { contractVersion:"role-page-5" as const, actorId:actor, projectId:project, requestId:request, revision:command.expectedRevision + 1, role:command.type === "savePersonPages" ? "education" as const : command.role ?? "staff" };
  return command.type === "saveRolePages" ? { ...base, type:command.type } : { ...base, type:command.type, userId:command.userId };
};
function repository() {
  let event: (key: string, session: {user:{id:string}} | null) => void = () => {};
  const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => ({data: staff() as unknown, error:null as {code:string} | null}));
  const getUser = vi.fn(async () => ({data:{user:{id:actor}},error:null}));
  const client = { rpc, auth:{ getUser, onAuthStateChange: (fn: typeof event) => { event=fn; return {data:{subscription:{unsubscribe() {}}}}; } } } as unknown as SupabaseClient;
  return { repo:new SupabaseRolePageAccessRepository(client), rpc, getUser, signOut:() => event("SIGNED_OUT",null) };
}
function controller() {
  const read = vi.fn<RolePageAccessRepository["read"]>().mockResolvedValue(operator());
  const save = vi.fn<RolePageAccessRepository["save"]>(async (_scope, _id, command) => receipt(command));
  const port = new RolePageAccessController({read,save,invalidate:vi.fn()}, () => request);
  return { read, save, port };
}

it("only accepts the stock tester scope on an inventory-only page snapshot", () => {
  const tester = { ...staff(), workScope: "library-inventory", allowedPages: ["operations-inventory"] };
  expect(parseRolePageSnapshot(tester, scope).workScope).toBe("library-inventory");
  for (const change of [
    { workScope: "unknown" }, { role: "operator" }, { legacyWorkspace: true },
    { allowedPages: ["operations-inventory", "education-learners"] }, { personalPages: ["operations-inventory"] },
  ]) expect(() => parseRolePageSnapshot({ ...tester, ...change }, scope)).toThrow();
});

it("uses only effective pages and keeps only the four recovery pages mandatory for non-managing director titles", () => {
  const ordinary = parseRolePageSnapshot(staff(), scope);
  expect(rolePageAllowed(ordinary, "dashboard-staff")).toBe(true);
  expect(rolePageAllowed(ordinary, "operations-inventory")).toBe(false);
  const restricted = parseRolePageSnapshot({...staff(), role:"operator", allowedPages:[]}, scope);
  for (const page of rolePageMandatoryPages("staff")) expect(rolePageAllowed(restricted, page)).toBe(true);
  expect(rolePageAllowed(restricted,"settings-access")).toBe(false);
  expect(rolePageAllowed(restricted,"operations-inventory")).toBe(false);
  const full = parseRolePageSnapshot({...operator(),allowedPages:[]},scope);
  expect(rolePageAllowed(full,"settings-access")).toBe(true);
});
it("rejects another tenant or identity, missing or overbroad mandatory pages, and private lists returned to non-managers", () => {
  for (const row of [{...staff(),actorId:otherActor}, staff(otherProject), {...staff(),canManage:true}, {...staff(),assignments:[]}, {...staff(),allowedPages:null}, {...staff(),legacyWorkspace:"true"},
    {...staff(),roles:[]}, {...staff(),mandatoryPages:["home"]}, {...staff(),mandatoryPages:[...rolePageMandatoryPages("staff"),"operations-inventory"]}]) {
    expect(() => parseRolePageSnapshot(row,scope)).toThrow();
  }
  for (const row of [{...operator(),role:"education"}, {...operator(),roles:operator().roles!.slice(1)},
    {...operator(),roles:rolePageRoles.map(() => ({role:"staff",allowedPages:null}))}, {...operator(),assignments:[...operator().assignments!,...operator().assignments!]},
    {...operator(),assignments:[{ ...operator().assignments![0], role:"volunteer" }]}]) expect(() => parseRolePageSnapshot(row,scope)).toThrow();
});
it("only accepts canonical catalogue slugs, exact commands and stable staff assignment roles", () => {
  for (const allowedPages of [["home"],["curriculum"],["education-programs","education-programs"],["no-such-page"],[null],{},new Array(1)]) {
    expect(() => parseRolePageCommand({...savePolicy(),allowedPages})).toThrow();
  }
  const getter = vi.fn(() => "education-programs"), accessor = Object.defineProperty([],0,{enumerable:true,get:getter});
  expect(() => parseRolePageCommand({...savePolicy(),allowedPages:accessor})).toThrow(); expect(getter).not.toHaveBeenCalled();
  expect(parseRolePageCommand({...savePolicy(),allowedPages:null})).toMatchObject({allowedPages:null});
  expect(parseRolePageCommand({...savePolicy(),allowedPages:[]})).toMatchObject({allowedPages:[]});
  for (const role of ["operator", "deputy", "education-lead"]) expect(parseRolePageCommand({...assign(),role})).toMatchObject({role});
  for (const role of ["instructor","volunteer","unknown"]) expect(() => parseRolePageCommand({...assign(),role})).toThrow();
  for (const bad of [{...assign(),expectedAccountRevision:0},{...assign(),permissions:{}},{...savePolicy(),expectedRevision:-1}]) expect(() => parseRolePageCommand(bad)).toThrow();
  expect(parseRolePageCommand({...assign(),role:null})).toMatchObject({type:"assignPageRole",role:null});
});
it("checks the actor, project, request, role, target and next revision on a save acknowledgement", () => {
  const action = assign();
  expect(parseRolePageReceipt(receipt(action),scope,request,action)).toEqual(receipt(action));
  for (const patch of [{actorId:otherActor},{projectId:otherProject},{requestId:otherActor},{userId:actor},{role:"staff"},{revision:3},{type:"saveRolePages"}]) {
    expect(() => parseRolePageReceipt({...receipt(action),...patch},scope,request,action)).toThrow();
  }
  const auto = parseRolePageCommand({...action,role:null});
  expect(parseRolePageReceipt({...receipt(auto),role:"education"},scope,request,auto)).toMatchObject({role:"education"});
  expect(() => parseRolePageReceipt({...receipt(auto),role:"volunteer"},scope,request,auto)).toThrow();
});
it("reads with verified auth on both sides and refuses a missing migration or a malformed response", async () => {
  const f = repository(); await expect(f.repo.read(scope)).resolves.toMatchObject({projectId:project,role:"staff"});
  expect(f.getUser).toHaveBeenCalledTimes(2); expect(f.rpc).toHaveBeenCalledWith("portal_role_page_read_v5",{p_project_id:project,p_expected_actor_id:actor});
  f.rpc.mockResolvedValueOnce({error:{code:"PGRST202"},data:null});
  await expect(f.repo.read(scope)).rejects.toMatchObject({code:"unavailable"});
  expect(f.rpc).toHaveBeenCalledTimes(2);
  f.rpc.mockResolvedValueOnce({error:null,data:staff(otherProject)}); await expect(f.repo.read(scope)).rejects.toMatchObject({code:"unavailable"});
  f.getUser.mockResolvedValueOnce({data:{user:{id:otherActor}},error:null});
  await expect(f.repo.read(scope)).rejects.toMatchObject({code:"access"}); expect(f.rpc).toHaveBeenCalledTimes(3);
});
it("freezes the original save and does not accept a late write acknowledgement after sign-out", async () => {
  const f=repository(), auth=deferred<Awaited<ReturnType<typeof f.getUser>>>(), network=deferred<Awaited<ReturnType<typeof f.rpc>>>();
  f.getUser.mockImplementationOnce(() => auth.promise); f.rpc.mockImplementationOnce(() => network.promise);
  const command = savePolicy(); const original = structuredClone(command);
  const result=f.repo.save(scope,request,command); if (command.type === "saveRolePages") command.allowedPages!.splice(0);
  auth.resolve({data:{user:{id:actor}},error:null});
  await vi.waitFor(() => expect(f.rpc).toHaveBeenCalledWith("portal_role_page_command_v5",{p_project_id:project,p_expected_actor_id:actor,p_request_id:request,p_command:original}));
  f.signOut(); network.resolve({error:null,data:receipt(original)});
  await expect(result).rejects.toMatchObject({code:"access",mayHaveCommitted:true});
});
it("reads the policy back after a verified save and blocks stale account revision or a fixed role before writing", async () => {
  const f=controller(); await f.port.connect(scope);
  expect(await f.port.save({...assign(),expectedAccountRevision:2} as RolePageAccessCommand)).toBe(false);
  expect(f.port.state().mutationOutcome).toBe("conflict"); expect(f.save).not.toHaveBeenCalled();
  f.read.mockResolvedValueOnce({...operator(),revision:1});
  expect(await f.port.save(assign())).toBe(true); expect(f.port.state().snapshot?.revision).toBe(1);
  const fixed=operator(); fixed.revision=1; fixed.assignments![0].canAssign=false;f.read.mockResolvedValueOnce(fixed); await f.port.refresh();
  expect(await f.port.save({...assign(),expectedRevision:1})).toBe(false); expect(f.save).toHaveBeenCalledTimes(1);
});
it("closes protected views on read failure or scope change and discards a late previous tenant response", async () => {
  const f=controller(); await f.port.connect(scope);
  const gate=deferred<RolePageAccessSnapshot>(); f.read.mockImplementationOnce(() => gate.promise);
  const old=f.port.refresh(); expect(f.port.state().snapshot).toBeNull();
  f.read.mockResolvedValueOnce(staff(otherProject)); await f.port.connect({userId:actor,projectId:otherProject});
  gate.resolve(operator()); expect(await old).toBe(false); expect(f.port.state().snapshot?.projectId).toBe(otherProject);
  f.read.mockRejectedValueOnce(new AccountAccessError("access","합성 권한 회수")); expect(await f.port.refresh()).toBe(false);
  expect(f.port.state()).toMatchObject({phase:"denied",snapshot:null});
});
it("retries only the original unknown write, and requires a fresh read after a CAS conflict", async () => {
  const f=controller(); await f.port.connect(scope);
  f.save.mockRejectedValueOnce(new AccountAccessError("indeterminate","합성 응답 유실",true));
  expect(await f.port.save(savePolicy())).toBe(false); expect(f.port.state()).toMatchObject({snapshot:null,pendingRequestId:request,mutationOutcome:"uncertain"});
  expect(await f.port.save(assign())).toBe(false);expect(f.save).toHaveBeenCalledTimes(1);
  f.read.mockResolvedValueOnce({...operator(),revision:1});
  expect(await f.port.retry()).toBe(true); expect(f.save.mock.calls[0]).toEqual(f.save.mock.calls[1]);
  f.save.mockRejectedValueOnce(new AccountAccessError("conflict","같은 기관의 다른 변경"));
  expect(await f.port.save({...savePolicy(),expectedRevision:1})).toBe(false);expect(f.port.state()).toMatchObject({phase:"unavailable",snapshot:null,mutationOutcome:"conflict"});
  expect(await f.port.save(savePolicy())).toBe(false);
});


it("never repopulates an old policy after a confirmed save and keeps a lost read separate from a lost write", async () => {
  const f = controller(); await f.port.connect(scope);
  expect(await f.port.save(savePolicy())).toBe(false);
  expect(f.port.state()).toMatchObject({phase:"unavailable",snapshot:null,mutationOutcome:"saved"});
  expect(f.port.state().pendingRequestId).toBeUndefined(); expect(await f.port.retry()).toBe(false);
  f.read.mockResolvedValueOnce({...operator(),revision:1});
  expect(await f.port.refresh()).toBe(true);
  f.save.mockRejectedValueOnce(new AccountAccessError("unavailable","합성 인증 조회 중단"));
  expect(await f.port.save({...savePolicy(),expectedRevision:1})).toBe(false);
  expect(f.port.state()).toMatchObject({phase:"unavailable",snapshot:null,mutationOutcome:"none"});
  expect(f.port.state().pendingRequestId).toBeUndefined();
});

it("allows an individual page change only against a current customizable account and validates the matching receipt", async () => {
  const extras: RolePageAccessCommand = { type:"savePersonPages", userId:target, expectedRevision:0, expectedAccountRevision:3, extraPages:["finance-budgets","operations-inventory"] };
  expect(parseRolePageCommand(extras)).toEqual(extras);
  expect(() => parseRolePageCommand({...extras,extraPages:["home"]})).toThrow();
  expect(() => parseRolePageReceipt({...receipt(extras),userId:actor},scope,request,extras)).toThrow();
  expect(parseRolePageReceipt(receipt(extras),scope,request,extras)).toEqual(receipt(extras));
  const f = controller();
  const fixed = operator();
  fixed.assignments![0].canAssign = false;
  fixed.assignments![0].role = "instructor";
  fixed.roles!.find(policy => policy.role === "instructor")!.allowedPages = ["dashboard-staff", "finance-budgets"];
  f.read.mockResolvedValueOnce(fixed);
  await f.port.connect(scope);
  expect(await f.port.save({...extras,extraPages:["account"]})).toBe(false);
  expect(f.port.state().mutationOutcome).toBe("invalid");
  expect(await f.port.save({...extras,expectedAccountRevision:2})).toBe(false);
  expect(f.save).not.toHaveBeenCalled();
  f.read.mockResolvedValueOnce({...fixed,revision:1});
  expect(await f.port.save(extras)).toBe(true);
  fixed.assignments![0].canCustomize = false;
  f.read.mockResolvedValueOnce({...fixed,revision:1});
  await f.port.refresh();
  expect(await f.port.save({...extras,expectedRevision:1})).toBe(false);
  expect(f.save).toHaveBeenCalledTimes(1);
});

it("lets a verified foundation operator with no managed account change only their personal pages", async () => {
  const snapshot = operator(), person = snapshot.assignments![0];
  Object.assign(person, { role: "operator", source: "default", canAssign: false, canCustomize: true, accountRevision: 0, operatorVersion: "synthetic-grant-1", extrasSource: "legacy_v1",
    eligiblePages: ["finance-budgets", "settings-access"], extraPages: ["finance-budgets"] });
  expect(parseRolePageSnapshot(snapshot, scope).assignments![0]).toMatchObject({canCustomize:true,canAssign:false,accountRevision:0});
  const update = { type:"savePersonPages",userId:target,expectedRevision:0,expectedAccountRevision:0,expectedOperatorVersion:"synthetic-grant-1",extraPages:[] } as const;
  const command = parseRolePageCommand(update);
  expect(() => parseRolePageCommand({...update,expectedOperatorVersion:""})).toThrow();
  expect(() => parseRolePageCommand({...update,expectedAccountRevision:5})).toThrow();
  const f = controller();
  f.read.mockResolvedValueOnce(snapshot);
  await f.port.connect(scope);
  expect(await f.port.save({...assign(),expectedAccountRevision:0} as RolePageAccessCommand)).toBe(false);
  expect(await f.port.save({...update,extraPages:[],expectedOperatorVersion:"synthetic-old-grant"})).toBe(false);
  expect(f.port.state().mutationOutcome).toBe("conflict");
  expect(f.save).not.toHaveBeenCalled();
  f.read.mockResolvedValueOnce({...snapshot,revision:1});
  expect(await f.port.save(command)).toBe(true);
});

it("accepts actor-specific grants only from the verified current version and rejects contradictory, foreign or legacy responses", () => {
  const own = { ...staff(), allowedPages: ["education-programs", "finance-budgets"], personalPages: ["finance-budgets"] };
  expect(parseRolePageSnapshot(own, scope).personalPages).toEqual(["finance-budgets"]);
  for (const malformed of [{ ...own, contractVersion: "role-page-2" }, { ...own, actorId:otherActor }, { ...own, personalPages:undefined },
    { ...own, personalPages:["finance-budgets","finance-budgets"] }, { ...own, personalPages:["settings-access"] },
    { ...own, allowedPages:["help"], personalPages:["help"] }]) {
    expect(() => parseRolePageSnapshot(malformed,scope)).toThrow();
  }
});

it("requires an explicit role exception to be a selected non-recovery page and distinguishes it from a personal addition", () => {
  const cmd = { ...savePolicy(), allowedPages:["settings-access", "education-programs", "finance-budgets"], roleExceptionPages:["settings-access", "finance-budgets"] };
  expect(parseRolePageCommand(cmd)).toMatchObject({roleExceptionPages:["finance-budgets","settings-access"]});
  for (const wrong of [{...cmd,allowedPages:null}, {...cmd,allowedPages:[]}, {...cmd,roleExceptionPages:["help"]},
    {...cmd,roleExceptionPages:["missing"]}, {...cmd,roleExceptionPages:["finance-budgets","finance-budgets"]}]) {
    expect(() => parseRolePageCommand(wrong)).toThrow();
  }
  const scoped = { ...staff(), allowedPages:["finance-budgets"], roleExceptionPages:["finance-budgets"] };
  expect(parseRolePageSnapshot(scoped,scope).roleExceptionPages).toEqual(["finance-budgets"]);
  for (const wrong of [{...scoped,personalPages:["finance-budgets"]}, {...scoped,allowedPages:[]}, {...scoped,contractVersion:"role-page-3"}]) {
    expect(()=>parseRolePageSnapshot(wrong, scope)).toThrow();
  }
});
it("counts a role-wide page as inherited for an individual even when the underlying records are out of scope", async () => {
  const f = controller(), admin = operator();
  Object.assign(admin.roles!.find(policy=>policy.role==="education")!,{allowedPages:["finance-budgets"],roleExceptionPages:["finance-budgets"]});
  f.read.mockResolvedValueOnce(admin);
  await f.port.connect(scope);
  expect(await f.port.save({type:"savePersonPages",userId:target,expectedAccountRevision:3,expectedRevision:0,extraPages:["finance-budgets"]})).toBe(false);
  expect(f.port.state().mutationOutcome).toBe("invalid");
  expect(f.save).not.toHaveBeenCalled();
});

it("validates a role block independently of defaults and keeps it disjoint from grants and recovery", () => {
  const blocked = {...savePolicy(), allowedPages:null, roleExceptionPages:[], blockedPages:["settings-access", "education-programs"]};
  expect(parseRolePageCommand(blocked)).toMatchObject({blockedPages:["education-programs","settings-access"]});
  for (const patch of [
    {allowedPages:["education-programs"]}, {roleExceptionPages:["education-programs"]}, {blockedPages:["profile"]},
    {blockedPages:["education-programs","education-programs"]}, {blockedPages:undefined},
  ]) expect(() => parseRolePageCommand({...blocked,...patch})).toThrow();

  const snapshot = {...staff(), blockedPages:["education-programs"]};
  expect(parseRolePageSnapshot(snapshot,scope).blockedPages).toEqual(["education-programs"]);
  for (const patch of [
    {allowedPages:["education-programs"]}, {personalPages:["education-programs"]}, {roleExceptionPages:["education-programs"]},
    {blockedPages:["help"]}, {contractVersion:"role-page-4"}, {blockedPages:undefined},
  ]) expect(() => parseRolePageSnapshot({...snapshot,...patch},scope)).toThrow();
});

it("prevents a blocked individual addition from being submitted while accepting a separate optional page", async () => {
  const f = controller(), admin = operator();
  admin.roles!.find(policy => policy.role === "education")!.blockedPages = ["operations-inventory"];
  const command: RolePageAccessCommand = {type:"savePersonPages", userId:target, expectedRevision:0, expectedAccountRevision:3, extraPages:["operations-inventory"]};
  f.read.mockResolvedValueOnce(admin);
  await f.port.connect(scope);
  expect(await f.port.save(command)).toBe(false);
  expect(f.port.state()).toMatchObject({mutationOutcome:"invalid",message:expect.stringContaining("차단")});
  expect(f.save).not.toHaveBeenCalled();
  f.read.mockResolvedValueOnce({...admin,revision:1});
  expect(await f.port.save({...command,extraPages:["finance-budgets"]})).toBe(true);
});
