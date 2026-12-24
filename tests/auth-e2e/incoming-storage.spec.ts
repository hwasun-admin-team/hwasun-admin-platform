import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page, type Route } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { setupLedger } from "./office-ledger-fixture";

const bucket = "hwasun-incoming-official";
const recordTitle = "합성 공문 · 프로그램 운영 안내";
const pdf = { name:"교육 안내.pdf", mimeType:"application/pdf", buffer:Buffer.from("%PDF-1.7\nsynthetic test\n%%EOF") };
const csv = { name:"붙임 명단.csv", mimeType:"text/csv", buffer:Buffer.from("기관,분류\n합성기관,교육") };
const dialog = (page:Page) => page.locator(".ol-dialog");
const files = (page:Page) => dialog(page).locator(".ol-doc-list li");
const title = (page:Page) => dialog(page).getByLabel("제목",{ exact:true });
const button = (page:Page,name:string) => page.getByRole("button",{ name, exact:true });
const input = (page:Page,source:string) => dialog(page).locator("input[data-incoming="+source+"]");
const problem = (route:Route,status:number) =>
  route.fulfill({ status, json: { code:status===403?"42501":"upload_failed", message:"private diagnosis",statusCode:String(status) } });

type Meta = { id:string; path:string; name:string; mime:string; size:number; sha256:string };
async function setup(page:Page) {
  const ledger=await setupLedger(page,"official");
  const reserved=new Map<string, {record:string; file:Meta}>();
  const objects=new Map<string,Buffer>(), cancelled=new Set<string>();
  const uploads:string[]=[], reservations:string[]=[], reads:string[]=[];
  let failFile="", loseFile="", checks=0;
  function authorize(route:Route) {
    const token=route.request().headers().authorization?.split(".")[1];
    expect(token && JSON.parse(Buffer.from(token,"base64url").toString()).sub).toBe(ids.operator);
  }
  function links(record:string) {
    const item=ledger.records.find(r=>r.id===record);
    return item?.values.files?.split(",")??[];
  }
  await page.route("**/auth/v1/user", async route=>{
    authorize(route);
    checks++;
    return route.fallback();
  });
  await page.route("**/rest/v1/rpc/portal_office_ledgers_v1", async route=>{
    const request=route.request(), body=request.postDataJSON(), cmd=body.p_command;
    if (cmd.op==="save") {
      const linked=cmd.values.files?.split(",")??[];
      for (const id of linked) {
        expect(reserved.get(id)?.record).toBe(cmd.id);
        expect(objects.has(id)).toBe(true);
        expect(cancelled.has(id)).toBe(false);
      }
      return route.fallback();
    }
    if (!["prepareFile","cancelFile","listFiles"].includes(cmd.op)) return route.fallback();
    authorize(route);
    expect(body).toEqual({ p_project_id:ids.project,p_expected_actor_id:ids.operator,p_kind:"official",p_command:cmd });
    if (cmd.op==="listFiles") {
      const entries=links(cmd.id).map((id:string)=>reserved.get(id)?.file);
      return route.fulfill({json:{files:entries}});
    }
    const { id:record,fileId:id,name,mime,size,sha256 }=cmd;
    const path=ids.project+"/"+id;
    if (cmd.op==="cancelFile") {
      if (links(record).includes(id)) return problem(route,403);
      cancelled.add(id);
      return route.fulfill({json:{id}});
    }
    if (cancelled.has(id)) return problem(route,403);
    reservations.push(id);
    const item={record,file:{id,path,name,mime,size,sha256}};
    if (reserved.has(id)) expect(reserved.get(id)).toEqual(item);
    reserved.set(id,item);
    return route.fulfill({json:{id,path}});
  });
  await page.route("**/storage/v1/object/**", async route=>{
    authorize(route);
    const request=route.request(), url=new URL(request.url()), prefix="/storage/v1/object/"+bucket;
    if (request.method()==="DELETE") {
      const paths=request.postDataJSON().prefixes;
      expect(url.pathname).toBe(prefix);
      expect(paths).toHaveLength(1);
      const id=paths[0].split("/")[1];
      expect(paths[0]).toBe(ids.project+"/"+id);
      expect(cancelled.has(id)).toBe(true);
      objects.delete(id);
      return route.fulfill({json:[]});
    }
    const id=url.pathname.split("/").at(-1)!;
    const meta=reserved.get(id)?.file;
    if (!meta||cancelled.has(id)||url.pathname!==prefix+"/"+meta.path) return problem(route,403);
    if (request.method()==="GET") {
      reads.push(id);
      const content=objects.get(id);
      if (!content) return problem(route,404);
      return route.fulfill({body:content,contentType:meta.mime,headers:{"cache-control":"no-store"}});
    }
    expect(request.method()).toBe("POST");
    expect(request.headers()["x-upsert"]).not.toBe("true");
    uploads.push(id);
    if (failFile===meta.name) { failFile="";return problem(route,400); }
    if (objects.has(id)) return problem(route,409);
    const fields=await new Response(Uint8Array.from(request.postDataBuffer()!),{
      headers:{"content-type":request.headers()["content-type"]},
    }).formData();
    const blob=fields.get("");
    if (!blob||typeof blob==="string") throw Error("본문 파일이 없습니다.");
    const bytes=Buffer.from(await blob.arrayBuffer());
    expect(blob.type).toBe(meta.mime);
    expect(bytes.byteLength).toBe(meta.size);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(meta.sha256);
    objects.set(id,bytes);
    if (loseFile===meta.name) { loseFile="";return problem(route,400); }
    return route.fulfill({json:{Id:id,Key:bucket+"/"+meta.path}});
  });
  await button(page,"공문 등록").click();
  return { ledger,objects,uploads,reservations,reads,cancelled,checks:()=>checks,
    fail(name:string) {failFile=name;}, lost(name:string) {loseFile=name;} };
}

async function choose(page:Page) {
  await input(page,"initial").setInputFiles([pdf,csv]);
  await expect(files(page)).toHaveCount(2);
  await title(page).fill(recordTitle);
}
async function save(page:Page) {
  await button(page,"저장").click();
  await expect(dialog(page)).toHaveCount(0);
}
async function verifySaved(page:Page,state:Awaited<ReturnType<typeof setup>>,expected=[pdf,csv]) {
  expect(state.ledger.records).toHaveLength(1);
  const linked=state.ledger.records[0].values.files.split(",");
  expect(linked).toHaveLength(expected.length);
  expect(state.objects.size).toBe(expected.length);
  expected.forEach((source,i)=>expect(state.objects.get(linked[i])).toEqual(source.buffer));
  await page.reload();
  await button(page,recordTitle).click();
  await expect(files(page)).toHaveCount(expected.length);
  for (const source of expected) {
    const [file]=await Promise.all([page.waitForEvent("download"),button(page,source.name+" 내려받기").click()]);
    expect(file.suggestedFilename()).toBe(source.name);
    expect(await readFile(await file.path())).toEqual(source.buffer);
  }
  expect(state.reads.slice(-expected.length)).toEqual(linked);
  expect(state.checks()).toBeGreaterThanOrEqual(expected.length*2);
}

test("공문 본문과 붙임은 저장할 때만 전송하고 다시 연 공문에서 원본을 받는다",async({page})=>{
  const state=await setup(page);
  await choose(page);
  expect(state.reservations).toHaveLength(0);
  expect(state.uploads).toHaveLength(0);
  await save(page);
  await verifySaved(page,state);
});

test("모바일에서 본문을 교체하고 붙임을 제거하면 최종 선택만 전송한다",async({page})=>{
  await page.setViewportSize({width:320,height:740});
  const state=await setup(page);
  const next={...pdf,name:"수정본.pdf",buffer:Buffer.from("%PDF-1.7\nsecond sample\n%%EOF")};
  await input(page,"initial").setInputFiles(pdf);
  await expect(files(page)).toHaveCount(1);
  await input(page,"attachments").setInputFiles(csv);
  await expect(files(page)).toHaveCount(2);
  await button(page,csv.name+" 제거").click();
  await expect(files(page)).toHaveCount(1);
  await input(page,"replace").setInputFiles(next);
  await expect(files(page)).toContainText([next.name]);
  await title(page).fill(recordTitle);
  expect(state.reservations).toHaveLength(0);
  await save(page);
  await verifySaved(page,state,[next]);
});

test("두 번째 파일 전송이 실패하면 제목과 선택 파일을 유지하며 재시도 후 한 건만 저장한다",async({page})=>{
  const state=await setup(page);
  state.fail(csv.name);
  await choose(page);
  await button(page,"저장").click();
  await expect(dialog(page).getByRole("alert")).toBeVisible();
  await expect(dialog(page)).not.toContainText("private diagnosis");
  await expect(title(page)).toHaveValue(recordTitle);
  await expect(files(page)).toHaveCount(2);
  expect(state.ledger.records).toHaveLength(0);
  await dialog(page).getByRole("button",{name:/^(다시 시도|저장)$/}).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(new Set(state.reservations).size).toBe(2);
  await verifySaved(page,state);
});

test("본문을 올린 후 응답만 유실되면 저장된 파일을 검증한 뒤 계속한다",async({page})=>{
  const state=await setup(page);
  state.lost(pdf.name);
  await choose(page);
  await save(page);
  expect(state.reads).toEqual([state.uploads[0]]);
  await verifySaved(page,state);
});
