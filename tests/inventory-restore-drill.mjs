import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Called only after the PostgreSQL test verifies its network-isolated, synthetic
// container. Object bytes are backed up separately, as in remote object storage.
export async function verifyInventoryRestore({ database, container, project, owner, run, launch, auth, rpc, json, q, intake, execute, context }) {
  const evidence = randomUUID(), upload = randomUUID(), purchase = randomUUID();
  const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO5WSCsAAAAASUVORK5CYII=", "base64");
  const digest = data => createHash("sha256").update(data).digest("hex");
  const open = { type: "prepare", itemId: evidence, expectedRevision: 0, filename: "fixture.png", mime: "image/png", size: bytes.length,
    sha256: digest(bytes), metadata: {bundleId: "operations", programId: "", title: "Synthetic inventory receipt", documentKind: "evidence", visibility: "operators"} };
  const library = value => run(auth() + rpc("portal_foundation_command", value, upload));
  const doc = json(await library(open));
  await run(auth() + "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-foundation'," + q(doc.path) + "," + q(owner) + "," +
    q(JSON.stringify({size:bytes.length,mimetype:"image/png"})) + "::jsonb)");
  await library({type:"commit"});
  await execute({...intake(purchase, randomUUID(), 2), documentType:"receipt", evidenceId:evidence});

  const restored = "restore_" + database;
  const archive = "/tmp/" + database + ".dump";
  const directory = await mkdtemp(join(tmpdir(), "inventory-restore-"));
  const dumpTool = async (...args) => {
    const result = await launch(["exec", container, ...args]).done;
    assert.equal(result.code, 0, result.error);
  };
  const load = "select public.portal_inventory_field_read_v1('" + project + "','" + owner + "',true,true,true,true,true,true,true)";
  const readLedger = async db => json(await run(auth() + load, db));
  const ledger = await readLedger(database);
  const readBooks = async db => {
    const queryLibrary = async query => json(await run(auth() + `select public.portal_library_read_v1('${project}','${owner}',${q(JSON.stringify(query))}::jsonb);`, db));
    const list = await queryLibrary({kind:"list",status:"all",limit:100});
    assert.equal(list.total,list.books.length);
    return Promise.all(list.books.map(book => queryLibrary({kind:"book",id:book.id})));
  };
  const books = await readBooks(database);
  const retiredBookAudit = db => run(`
    select b.id,b.serial,b.deleted_at,
      (select jsonb_agg(to_jsonb(r) order by r.created_at,r.request_id) from portal_private.library_requests r
       where r.project_id=b.project_id and r.book_id=b.id),
      (select jsonb_agg(to_jsonb(l) order by l.loaned_at,l.id) from portal_private.library_loans l
       where l.project_id=b.project_id and l.book_id=b.id)
      from portal_private.library_books b where b.project_id=${q(project)} and b.deleted_at is not null order by b.serial;`,db);
  const retired = await retiredBookAudit(database);
  assert.match(retired,/"operation": "delete"/);
  assert.match(retired,/"returned_at": "/);
  const manifestsSQL = "select v.path,v.sha256 from public.portal_operations_records r join public.portal_foundation_versions v on v.project_id=r.project_id and v.item_id=(r.data->>'evidenceId')::uuid join storage.objects o on o.name=v.path and o.bucket_id='hwasun-foundation' where r.project_id=" + q(project) + " and r.entity='purchase' and r.id=" + q(purchase);
  let clone = false;
  try {
    const manifest = await run(manifestsSQL, database);
    assert.equal(manifest, doc.path + "|" + digest(bytes));
    const live = join(directory, "source-object");
    const backup = join(directory, "backup-object");
    const recovered = join(directory, "restored", "object");
    await writeFile(live, bytes, {mode:0o600});
    await dumpTool("pg_dump", "-Fc", "-U", "postgres", "-f", archive, database);
    await copyFile(live, backup);
    // The restore can no longer read the live object.
    await rm(live);
    const started = performance.now();
    await run("create database " + restored, "postgres"); clone = true;
    await dumpTool("pg_restore", "--single-transaction", "--exit-on-error", "-U", "postgres", "--dbname", restored, archive);
    await mkdir(join(directory, "restored"));
    await copyFile(backup, recovered);
    assert.equal(await run(manifestsSQL, restored), manifest);
    assert.equal(digest(await readFile(recovered)), digest(bytes));
    assert.deepEqual(await readLedger(restored), ledger);
    assert.deepEqual(await readBooks(restored),books);
    assert.equal(await retiredBookAudit(restored),retired);
    assert.equal(await run("select has_table_privilege('authenticated','public.portal_inventory_requests','SELECT')", restored), "f");
    assert.equal(await run("select has_function_privilege('anon','public.portal_inventory_dispatch_lookup_v1(uuid,uuid,uuid)','EXECUTE')", restored), "f");
    context.diagnostic("Synthetic restore: full ledger, receipt link, object metadata, file SHA-256, and access grants matched in " +
      Math.round(performance.now()-started) + " ms (" + ledger.operations.items.length + " items, " + ledger.transactions.length + " transactions, one object).");
  } finally {
    if (clone) await run("drop database " + restored, "postgres");
    await dumpTool("rm","-f",archive);
    await rm(directory,{recursive:true,force:true});
  }
}
