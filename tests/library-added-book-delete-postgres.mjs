import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifyAddedBookDeletion({context,project,secondProject,owner,manager,viewer,learner,auth,rpc,q,run,json,rejects,race}) {
  const readSql = query => `select public.portal_library_read_v1('${project}','${owner}',${q(JSON.stringify(query))}::jsonb);`;
  const read = async query => json(await run(auth() + readSql(query)));
  const commandSql = (cmd,request,actor = owner,scope = project) => rpc("portal_library_command_v1",cmd,request,actor,scope);
  const save = async (cmd,request = randomUUID(),actor = owner) => json(await run(auth(actor) + commandSql(cmd,request,actor)));
  const book = async id => (await read({kind:"book",id})).book;
  const remove = b => ({op:"delete",id:b.id,revision:b.revision});
  const tombstones = () => run(`select count(*) from portal_private.library_books where project_id='${project}' and deleted_at is not null;`);
  const page = async (query = {}) => json(await run(auth() +
    `select public.portal_library_catalog_v1('${project}','${owner}',${q(JSON.stringify(query))}::jsonb);`));

  await context.test("deletion requires recorded manual creation, current revision, and project-scoped delete permission", async () => {
    const {books} = await read({kind:"list",status:"all",limit:100});
    // These copies existed before the deletion migration. The higher serial is imported.
    const imported = books.find(b => b.serial === 40);
    const added = books.find(b => b.serial === 22);
    assert.deepEqual([imported.manuallyAdded, imported.needsInfo],[false,true]);
    assert.deepEqual([added.manuallyAdded,added.quick,added.needsInfo],[true,false,false]);
    assert.equal(await tombstones(),"0");
    await rejects(auth() + commandSql(remove(imported),randomUUID()),"library_original_book");
    await rejects(auth(manager) + commandSql(remove(added),randomUUID(),manager),"42501");
    await rejects(auth(viewer) + commandSql(remove(added),randomUUID(),viewer),"42501");
    await rejects(auth(manager) + commandSql(remove(added),randomUUID(),owner),"42501");
    await rejects(auth() + commandSql(remove(added),randomUUID(),owner,secondProject),"library_book_unavailable");
    await rejects(auth() + commandSql({...remove(added),revision:added.revision-1},randomUUID()),"40001");
    await rejects(auth() + `update portal_private.library_books set deleted_at=now() where id='${added.id}';`,"42501");
    assert.equal(await tombstones(),"0");
    assert.deepEqual(await book(imported.id),imported);
    assert.deepEqual(await book(added.id),added);

    await run(`update public.portal_access_accounts set permissions=jsonb_set(permissions,'{inventory,delete}','true'),
      revision=revision+1 where project_id='${project}' and user_id='${manager}';`);
    try {
      const request = randomUUID();
      const receipt = await save(remove(added),request,manager);
      assert.deepEqual(await save(remove(added),request,manager),receipt);
      assert.equal(await run(`select count(*) from portal_private.library_requests where project_id='${project}' and book_id='${added.id}'
        and actor_id='${manager}' and request_id='${request}' and operation='delete';`),"1");
    } finally {
      await run(`update public.portal_access_accounts set permissions=jsonb_set(permissions,'{inventory,delete}','false'),
        revision=revision+1 where project_id='${project}' and user_id='${manager}';`);
    }
    await rejects(auth() + readSql({kind:"book",id:added.id}),"library_book_unavailable");
    assert.equal(await tombstones(),"1");
  });

  await context.test("retirement preserves closed loans, rejects concurrent lending, releases the barcode and never reuses a serial", async () => {
    const barcode = "SYNTHETIC-RETIRE-ISBN", createRequest = randomUUID();
    const create = {op:"create",title:"SYNTHETIC RETIRE COPY",barcode,allowShared:false};
    const receipt = await save(create,createRequest);
    const opened = await book(receipt.id);
    await save({op:"loan",id:opened.id,revision:opened.revision,borrowerId:learner});
    const loaned = await book(opened.id);
    await rejects(auth() + commandSql(remove(loaned),randomUUID()),"library_book_on_loan");
    const loan = (await read({kind:"book",id:opened.id})).history[0];
    assert.equal(loan.returnedAt,null);
    await save({op:"return",id:opened.id,revision:loaned.revision});
    const returned = await read({kind:"book",id:opened.id});
    assert.ok(returned.history[0].returnedAt);

    const cmd = remove(returned.book), request = randomUUID();
    const results = await race(cmd,{op:"loan",id:cmd.id,revision:cmd.revision,borrowerId:learner},
      {commandSQL:commandSql,requestA:request,actorB:manager,error:"library_book_unavailable|40001"});
    assert.deepEqual(json(results.winner.output),await save(cmd,request));
    assert.deepEqual(await save(create,createRequest),receipt);
    await rejects(auth() + commandSql({...cmd,id:randomUUID()},request),"40001");
    assert.equal(await run(`select count(*) from portal_private.library_loans where project_id='${project}' and id='${loan.id}'
      and book_id='${opened.id}' and borrower_id='${learner}' and returned_at is not null;`),"1");
    assert.equal(await run(`select count(*) from portal_private.library_loans where project_id='${project}' and book_id='${opened.id}';`),"1");
    assert.equal(await run(`select count(*) from portal_private.library_requests where project_id='${project}' and book_id='${opened.id}'
      and operation='delete';`),"1");
    await rejects(auth() + readSql({kind:"book",id:opened.id}),"library_book_unavailable");
    await rejects(auth() + readSql({kind:"labels",ids:[opened.id]}),"library_labels_unavailable");
    assert.equal((await read({kind:"barcode",barcode})).total,0);
    assert.equal((await read({kind:"list",status:"all",search:create.title})).total,0);
    assert.equal((await page({search:create.title,needsInfo:true})).total,0);
    const next = await save({...create,title:"SYNTHETIC REPLACEMENT COPY"});
    const replacement = await book(next.id);
    assert.notEqual(next.id,opened.id);
    assert.equal(replacement.serial,opened.serial+1);
    assert.deepEqual((await read({kind:"barcode",barcode})).books.map(b => b.id),[next.id]);
    await save({op:"unverify",id:next.id,revision:replacement.revision});
    const undone = await book(next.id);
    await save(remove(undone));
    const peek = `select public.portal_library_walk_v1('${project}','${owner}',${opened.serial},null,null);`;
    assert.deepEqual(json(await run(auth()+peek)),{book:null});
  });
}
