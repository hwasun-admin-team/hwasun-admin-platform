import { describe, expect, test, vi } from "vitest";
import { readDocumentFiles, documentFileLimit } from "../src/document-file-import";

const pdf = (name = "document.pdf") => new File(["%PDF-1.7\ncontent"], name);
describe("actual document batch reads", () => {
  test("retains all valid formats and repeated names as separate files", async () => {
    const files = [pdf("same.pdf"), new File([new Uint8Array([0x50,0x4b,3,4,0])],"form.HWPX"), new File([new Uint8Array([0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1])],"form.hwp"), pdf("same.pdf")];
    const r = await readDocumentFiles(files, 1024, () => true);
    expect(r?.accepted.map(f => f.filename)).toEqual(files.map(f => f.name));
    expect(r?.accepted.map(f => f.mime)).toEqual(["application/pdf","application/vnd.hancom.hwpx","application/x-hwp","application/pdf"]);
    expect(r?.issues).toEqual([]);
    expect(r?.accepted[0].bytes).not.toBe(r?.accepted[3].bytes);
  });
  test("invalid, empty, oversized and unreadable siblings do not discard valid files", async () => {
    const huge = { name:"large.pdf",size:documentFileLimit+1,arrayBuffer:vi.fn() } as unknown as File;
    const failed = pdf("unreadable.pdf"); vi.spyOn(failed,"arrayBuffer").mockRejectedValue(new Error("private diagnostic must not escape"));
    const r = await readDocumentFiles([pdf(),new File(["x"],"notes.txt"),new File([],"empty.pdf"),huge,failed,pdf("last.pdf")],1024,()=>true);
    expect(r?.accepted.map(f => f.filename)).toEqual(["document.pdf","last.pdf"]);
    expect(r?.issues.map(f => f.filename)).toEqual(["notes.txt","empty.pdf","large.pdf","unreadable.pdf"]);
    expect(huge.arrayBuffer).not.toHaveBeenCalled();
    expect(JSON.stringify(r?.issues)).not.toContain("private diagnostic");
  });
  test("bad signatures and changed byte lengths cannot bypass validation", async () => {
    const changed = pdf("changed.pdf"); vi.spyOn(changed,"arrayBuffer").mockResolvedValue(new TextEncoder().encode("%PDF-").buffer);
    const r = await readDocumentFiles([new File(["not a PDF"],"wrong.pdf"),new File(["PK"],"wrong.hwpx"),changed,pdf()],1024,()=>true);
    expect(r?.accepted.map(f => f.filename)).toEqual(["document.pdf"]);
    expect(r?.issues).toHaveLength(3);
  });
  test("the remaining memory budget rejects a large sibling without reading it and continues", async () => {
    const first=pdf(), skipped={name:"large.pdf",size:100,arrayBuffer:vi.fn()} as unknown as File;
    const r=await readDocumentFiles([first,skipped,pdf("small.pdf")],first.size*2,()=>true);
    expect(r?.accepted.map(f=>f.filename)).toEqual(["document.pdf","small.pdf"]);
    expect(r?.issues[0].reason).toContain("100 MB");
    expect(skipped.arrayBuffer).not.toHaveBeenCalled();
  });
  test("account/project cancellation discards a late batch instead of publishing partial files", async () => {
    let current=true, resolve!: (buffer:ArrayBuffer)=>void;
    const delayed=pdf("delayed.pdf");vi.spyOn(delayed,"arrayBuffer").mockImplementation(()=>new Promise(r=>{resolve=r;}));
    const promise=readDocumentFiles([pdf(),delayed,pdf("last.pdf")],1024,()=>current);
    await vi.waitFor(()=>expect(resolve).toBeTypeOf("function"));
    current=false;resolve(await pdf("delayed.pdf").arrayBuffer());
    expect(await promise).toBeNull();
  });
  test("an already cancelled batch never reads or imports a file", async () => {
    const file=pdf();const read=vi.spyOn(file,"arrayBuffer");
    expect(await readDocumentFiles([file],1024,()=>false)).toBeNull();expect(read).not.toHaveBeenCalled();
  });
});
