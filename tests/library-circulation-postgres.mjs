import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Reuse the authenticated inventory fixture and its independently observed PostgreSQL locks.
export async function verifyLibraryCirculation({
  context, project, secondProject, owner, manager, viewer, learner, token, auth, rpc, q, run, json, rejects, race,
}) {
  const readSql = (query, actor = owner, scope = project) =>
    `select public.portal_library_read_v1('${scope}','${actor}',${q(JSON.stringify(query))}::jsonb);`;
  const read = async (query, actor = owner, scope = project) =>
    json(await run(auth(actor) + readSql(query, actor, scope)));
  const commandSql = (command, request = randomUUID(), actor = owner, scope = project) =>
    rpc("portal_library_command_v1", command, request, actor, scope);
  const save = async (command, request = randomUUID(), actor = owner) =>
    json(await run(auth(actor) + commandSql(command, request, actor)));
  const fail = (command, state, request = randomUUID(), actor = owner) =>
    rejects(auth(actor) + commandSql(command, request, actor), state);
  const list = (status = "all", search = "", offset = 0, limit = 10) => ({kind:"list", status, search, offset, limit});
  const detail = id => read({kind:"book", id});
  const copies = [randomUUID(), randomUUID()];
  const title = "SYNTHETIC MATCHING TITLE";
  const isbn = "9780000000002";
  const inactive = randomUUID();
  const staffReader = randomUUID();

  await run(`insert into auth.users(id,email,email_confirmed_at) values('${staffReader}','synthetic-library-reader@example.invalid',now());
    insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by)
      values('${project}','${staffReader}','SYNTHETIC_LIBRARY_READER','staff','active',null,
        jsonb_set(portal_private.access_none(),'{inventory,read}','true'),1,'${owner}');
    insert into portal_private.library_books(project_id,id,serial,title,author,publisher,note)
      values('${project}','${copies[0]}',7,'${title}','','',''),
            ('${project}','${copies[1]}',21,'${title}','','','');`);
  const learnerDraft = {type:"save",entity:"learner",id:inactive,expectedRevision:0,
    data:{institutionNumber:"",name:"SYNTHETIC_INACTIVE_BORROWER",phone:"",guardianName:"",guardianPhone:"",status:"inactive",notes:""}};
  await run(auth() + rpc("portal_operations_command", learnerDraft));
  const inventoryState = () => run(`select coalesce(jsonb_agg(to_jsonb(r) order by entity,id),'[]'::jsonb)
    from public.portal_operations_records r where project_id='${project}' and entity in ('item','purchase','movement');
    select revision from public.portal_inventory_revisions where project_id='${project}';`);
  const originalInventory = await inventoryState();

  await context.test("library access and paging keep unverified source copies separate and confined to their project", async () => {
    assert.equal(await run("select has_function_privilege('anon','public.portal_library_read_v1(uuid,uuid,jsonb)','execute') or has_function_privilege('anon','public.portal_library_command_v1(uuid,uuid,uuid,jsonb)','execute')"),"f");
    await rejects(auth() + "select title from portal_private.library_books limit 1;", "42501");
    await rejects(auth(viewer) + readSql(list(),viewer), "42501");
    await rejects(auth(manager) + readSql(list(),owner), "42501");
    await rejects(auth(manager) + readSql(list(),manager,secondProject), "42501");
    assert.equal((await read(list(),owner,secondProject)).total,0);
    await rejects(auth() + readSql({kind:"book",id:copies[0]},owner,secondProject), "22023");
    const first = await read(list("unverified","",0,1),staffReader);
    assert.deepEqual(first.counts,{all:2,unverified:2,available:0,loaned:0});
    assert.equal(first.total,2);
    assert.deepEqual(first.books.map(b => [b.id,b.serial,b.title,b.verified,b.loaned,b.barcode]), [[copies[0],7,title,false,false,null]]);
    assert.deepEqual((await read(list("all",title,1,1))).books.map(b => b.id),[copies[1]]);
    assert.deepEqual((await read(list("all","21"))).books.map(b => b.id),[copies[1]]);
    assert.equal((await read(list("verified"))).total,0);
    assert.equal((await read(list("available"))).total,0);
    await rejects(auth() + readSql({kind:"labels",ids:copies}),"library_labels_unavailable");
    await fail({op:"loan",id:copies[0],revision:1,borrowerId:learner},"23514");
    await fail({op:"verify",id:copies[0],revision:1,barcode:isbn,allowShared:false},"42501",randomUUID(),staffReader);
    await rejects(auth(staffReader) + readSql({kind:"borrowers",search:"",offset:0,limit:10},staffReader),"42501");
  });

  await context.test("book and recipient cards cannot be saved as a physical barcode", async () => {
    const before = await detail(copies[0]);
    const codes = [
      `hwasun:library:v1:book:${project}:${copies[1]}`,
      `hwasun:inventory:v1:recipient:${project}:${token}`,
      `  HWI1-${copies[1]}  `,
      `  Hwasun:Inventory:v1:Item:${project}:${copies[1]}  `,
    ];
    for (const barcode of codes) {
      await fail({op:"create",title:"SYNTHETIC INVALID CARD",barcode,allowShared:true},"23514");
      await fail({op:"verify",id:copies[0],revision:before.book.revision,barcode,allowShared:true},"23514");
    }
    assert.deepEqual(await detail(copies[0]),before);
    const result = await read(list());
    assert.deepEqual(result.counts,{all:2,unverified:2,available:0,loaned:0});
    assert.equal((await read(list("all","SYNTHETIC INVALID CARD"))).total,0);
    assert.equal(await run(`select count(*) from portal_private.library_requests where project_id='${project}';`),"0");
  });

  await context.test("barcode verification requires explicit shared ISBN confirmation and preserves each copy's identity", async () => {
    const verify = copies.map(id => ({op:"verify",id,revision:1,barcode:isbn,allowShared:false}));
    await race(verify[0],verify[1],{commandSQL:commandSql,error:"library_shared_barcode"});
    assert.equal((await detail(copies[1])).book.verified,false);
    await save({...verify[1],allowShared:true});
    const shared = await read({kind:"barcode",barcode:isbn});
    assert.equal(shared.total,2);
    assert.deepEqual(new Set(shared.books.map(b => b.id)),new Set(copies));
    assert.equal((await read({kind:"barcode",barcode:isbn},owner,secondProject)).total,0);
    const found = await read(list("verified"));
    assert.equal(found.total,2);
    assert.deepEqual(found.counts,{all:2,unverified:0,available:2,loaned:0});
    const ordered = [copies[1],copies[0]];
    assert.deepEqual((await read({kind:"labels",ids:ordered})).books.map(b => b.id),ordered);
    await rejects(auth() + readSql({kind:"labels",ids:[copies[0],randomUUID()]}),"library_labels_unavailable");
    await rejects(auth() + readSql({kind:"labels",ids:ordered},owner,secondProject),"library_labels_unavailable");
    await rejects(auth() + readSql({kind:"labels",ids:[copies[0],copies[0]]}),"22023");
  });

  await context.test("quick registration allocates distinct serials under contention and permits later metadata edits", async () => {
    const create = {op:"create",title:"SYNTHETIC NEW BOOK",barcode:"003001",allowShared:false};
    const another = {...create,barcode:"003002"};
    const added = await race(create,another,{commandSQL:commandSql,error:null,equalReceipt:false});
    const books = await Promise.all([added.winner,added.loser].map(async r => (await detail(json(r.output).id)).book));
    assert.deepEqual(books.map(b => b.serial),[22,23]);
    assert.ok(books.every(b => b.verified && !b.loaned));
    const {id,revision} = books[0];
    const edit = {op:"edit",id,revision,title:"SYNTHETIC REVIEWED TITLE",author:"SYNTHETIC AUTHOR",publisher:"SYNTHETIC PRESS",note:"SYNTHETIC NOTE"};
    const request = randomUUID();
    const receipt = await save(edit,request,manager);
    assert.deepEqual(await save(edit,request,manager),receipt);
    await fail({...edit,note:"SYNTHETIC OTHER NOTE"},"40001",request,manager);
    await fail({...edit,note:"SYNTHETIC STALE NOTE"},"40001",randomUUID(),manager);
    const saved = (await detail(id)).book;
    assert.deepEqual([saved.title,saved.author,saved.publisher,saved.note,saved.serial,saved.barcode],
      [edit.title,edit.author,edit.publisher,edit.note,22,"003001"]);
    await fail({...create,barcode:isbn},"library_shared_barcode");
    await fail({...create,title:"   ",barcode:"003003"},"22023|23514");
    await fail({...create,barcode:"  "},"22023|23514");
    assert.equal((await read(list())).total,4);
  });

  await context.test("card and roster share a single active loan; return, replay and borrowing again preserve history", async () => {
    // This staff member can edit a copy, but still cannot read the learner roster or lend to one.
    await run(`update public.portal_access_accounts set permissions=jsonb_set(permissions,'{inventory,write}','true'),
      revision=revision+1 where project_id='${project}' and user_id='${staffReader}';`);
    const other = (await detail(copies[1])).book;
    await save({op:"edit",id:other.id,revision:other.revision,title,author:"",publisher:"",note:"SYNTHETIC CHECK"},randomUUID(),staffReader);
    await rejects(auth(staffReader) + readSql({kind:"borrowers",search:"",offset:0,limit:10},staffReader),"42501");
    const roster = await read({kind:"borrowers",search:"SYNTHETIC_RECIPIENT",offset:0,limit:10},manager);
    assert.equal(roster.total,1);
    assert.deepEqual(roster.borrowers.map(b => [b.id,b.name]),[[learner,"SYNTHETIC_RECIPIENT"]]);
    assert.equal((await read({kind:"borrowers",search:"SYNTHETIC_INACTIVE_BORROWER",offset:0,limit:10})).total,0);
    assert.equal((await read({kind:"borrowers",search:"SYNTHETIC_RECIPIENT",offset:0,limit:10},owner,secondProject)).total,0);
    const id = copies[0], revision = (await detail(id)).book.revision;
    const card = {op:"loan",id,revision,recipientToken:token};
    const rosterLoan = {op:"loan",id,revision,borrowerId:learner};
    await fail({...rosterLoan,borrowerId:inactive},"23514");
    await fail({...card,recipientToken:randomUUID()},"23514");
    await fail(card,"42501",randomUUID(),staffReader);
    const firstRequest = randomUUID();
    const committed = await race(card,rosterLoan,{commandSQL:commandSql,requestA:firstRequest,error:"40001|23514"});
    assert.deepEqual(await save(card,firstRequest),json(committed.winner.output));
    const first = await detail(id);
    assert.equal(first.book.loaned,true);
    assert.equal(first.history.length,1);
    assert.equal(first.history[0].borrowerName,"SYNTHETIC_RECIPIENT");
    assert.equal(first.history[0].returnedAt,null);
    const redacted = await read({kind:"book",id},staffReader);
    assert.equal(redacted.book.loaned,true);
    assert.doesNotMatch(JSON.stringify(redacted),/SYNTHETIC_RECIPIENT/);
    const counts = (await read(list("loaned"))).counts;
    assert.equal(counts.loaned,1);
    assert.equal(counts.available,3);
    await fail({...rosterLoan,revision:first.book.revision},"23514");
    const returnBook = {op:"return",id,revision:first.book.revision};
    const returnRequest = randomUUID();
    await race(returnBook,returnBook,{commandSQL:commandSql,requestA:returnRequest,requestB:returnRequest,error:null});
    const returned = await detail(id);
    assert.equal(returned.book.loaned,false);
    assert.ok(returned.history[0].returnedAt);
    await fail({...returnBook,revision:returned.book.revision},"23514");
    await save({...rosterLoan,revision:returned.book.revision},randomUUID(),manager);
    const borrowedAgain = await detail(id);
    assert.equal(borrowedAgain.book.loaned,true);
    assert.equal(borrowedAgain.history.length,2);
    assert.equal(borrowedAgain.history.filter(h => h.returnedAt === null).length,1);
    assert.equal(new Set(borrowedAgain.history.map(h => h.id)).size,2);
    assert.equal(await inventoryState(),originalInventory);
  });

  await context.test("correcting a shelf match preserves copy identity and the complete closed loan history", async () => {
    const id = copies[0];
    const out = (await detail(id)).book;
    await fail({op:"unverify",id,revision:out.revision},"23514");
    await save({op:"return",id,revision:out.revision});
    const before = await detail(id);
    const undo = {op:"unverify",id,revision:before.book.revision};
    const request = randomUUID();
    await save(undo,request);
    await save(undo,request);
    const reset = await detail(id);
    assert.equal(reset.book.verified,false);
    assert.equal(reset.book.barcode,null);
    assert.equal(reset.book.revision,before.book.revision+1);
    assert.deepEqual(reset.history,before.history);
    assert.ok(reset.history.every(h => h.returnedAt));
    await rejects(auth() + readSql({kind:"labels",ids:copies}),"library_labels_unavailable");
    assert.deepEqual((await read({kind:"barcode",barcode:isbn})).books.map(b => b.id),[copies[1]]);
    await fail({op:"loan",id,revision:reset.book.revision,borrowerId:learner},"23514");
    await fail({...undo,revision:reset.book.revision},"23514");
    await save({op:"verify",id,revision:reset.book.revision,barcode:"004005",allowShared:false});
    const fixed = await detail(id);
    assert.deepEqual([fixed.book.id,fixed.book.serial,fixed.book.barcode,fixed.book.verified],[id,7,"004005",true]);
    assert.deepEqual(fixed.history,before.history);
    assert.equal(await inventoryState(),originalInventory);
  });

  const shelf = Array.from({length: 5}, () => randomUUID());
  const foreignCopy = randomUUID();
  const walkSql = ({after, command}, request = null, actor = owner, scope = project) =>
    `select public.portal_library_walk_v1('${scope}','${actor}',${after},
      ${request ? q(request) : "null"},${command ? q(JSON.stringify(command)) + "::jsonb" : "null"});`;
  const walk = async (after, command, request, actor = owner, scope = project) =>
    json(await run(auth(actor) + walkSql({after,command},request,actor,scope)));
  const verify = (id,barcode) => ({op:"verify",id,revision:1,barcode,allowShared:false});
  const requestCount = () => run(`select count(*) from portal_private.library_requests where project_id='${project}';`);

  await context.test("the shelf cursor skips missing and verified copies without mutating or crossing projects", async () => {
    const serials = [40,60,66,90,99];
    const fixture = serials.map((serial,i) => `('${project}','${shelf[i]}',${serial},'SYNTHETIC SHELF ${serial}')`);
    fixture.push(`('${secondProject}','${foreignCopy}',65,'SYNTHETIC FOREIGN SHELF')`);
    await run(`insert into portal_private.library_books(project_id,id,serial,title) values ${fixture.join(",")};`);
    await save(verify(shelf[2],"SHELF-66"));
    await run(`update public.portal_access_accounts set permissions=jsonb_set(permissions,'{inventory,write}','false'),
      revision=revision+1 where project_id='${project}' and user_id='${staffReader}';`);

    assert.equal(await run("select has_function_privilege('anon','public.portal_library_walk_v1(uuid,uuid,integer,uuid,jsonb)','execute');"),"f");
    await rejects(auth(viewer) + walkSql({after:40},null,viewer),"42501");
    await rejects(auth(manager) + walkSql({after:40},null,owner),"42501");
    await rejects(auth(manager) + walkSql({after:40},null,manager,secondProject),"42501");
    const before = (await detail(shelf[0])).book;
    const count = await requestCount();
    assert.deepEqual((await walk(23,null,null,staffReader)).book,before);
    assert.deepEqual((await walk(40)).book,(await detail(shelf[1])).book);
    assert.deepEqual((await walk(60)).book,(await detail(shelf[3])).book);
    assert.deepEqual((await walk(60,null,null,owner,secondProject)).book.id,foreignCopy);
    assert.deepEqual(await walk(99),{book:null});
    await rejects(auth(staffReader) + walkSql({after:40,command:verify(shelf[0],"READER-40")},randomUUID(),staffReader),"42501");
    await rejects(auth() + walkSql({after:40,command:verify(shelf[0],"NO-REQUEST")}),"22023");
    await rejects(auth() + walkSql({after:40},randomUUID()),"22023");
    await rejects(auth() + walkSql({after:60,command:verify(shelf[0],"WRONG-ROW")},randomUUID()),"library_walk_target_changed");
    await rejects(auth() + walkSql({after:65,command:verify(foreignCopy,"WRONG-PROJECT")},randomUUID()),"22023|40001");
    await rejects(auth() + walkSql({after:40,command:{op:"unverify",id:shelf[0],revision:1}},randomUUID()),"22023");
    assert.deepEqual((await detail(shelf[0])).book,before);
    assert.equal(await requestCount(),count);
  });

  await context.test("atomic shelf verification returns the next copy, safely replays, and never moves a competing barcode", async () => {
    const command = verify(shelf[1],"SHELF-60");
    const request = randomUUID();
    const startCount = Number(await requestCount());
    const next = await walk(60,command,request);
    assert.deepEqual(next.book,(await detail(shelf[3])).book);
    assert.deepEqual(await walk(60,command,request),next);
    await rejects(auth() + walkSql({after:60,command:{...command,barcode:"CHANGED"}},request),"40001");
    assert.equal((await detail(shelf[1])).book.revision,2);
    assert.equal(Number(await requestCount()),startCount+1);

    const pending = verify(shelf[3],"SHELF-60");
    await rejects(auth() + walkSql({after:90,command:pending},randomUUID()),"library_shared_barcode");
    assert.equal((await detail(shelf[3])).book.verified,false);
    const ok = {after:90,command:{...pending,allowShared:true}};
    const competing = {after:90,command:{...pending,barcode:"SHELF-COMPETING"}};
    const outcome = await race(ok,competing,{commandSQL:walkSql,actorB:manager,error:"40001"});
    assert.deepEqual(json(outcome.winner.output).book,(await detail(shelf[4])).book);
    assert.equal((await detail(shelf[3])).book.barcode,"SHELF-60");
    assert.equal((await detail(shelf[4])).book.barcode,null);
    assert.equal((await detail(shelf[0])).book.verified,false);
    assert.equal(Number(await requestCount()),startCount+2);

    const finalRequest = randomUUID(), last = verify(shelf[4],"SHELF-99");
    assert.deepEqual(await walk(99,last,finalRequest),{book:null});
    assert.deepEqual(await walk(99,last,finalRequest),{book:null});
    assert.equal((await detail(shelf[4])).book.revision,2);
    assert.equal(Number(await requestCount()),startCount+3);
    assert.equal((await walk(23)).book.id,shelf[0]);
    assert.equal(await inventoryState(),originalInventory);
  });
}

export async function verifyLibraryCatalog({context,project,secondProject,owner,manager,viewer,learner,auth,rpc,q,run,json,rejects}) {
  const catalogSql = (query,actor = owner,scope = project) =>
    `select public.portal_library_catalog_v1('${scope}','${actor}',${q(JSON.stringify(query))}::jsonb);`;
  const catalog = async (options = {}, actor = owner, scope = project) => {
    const query = {search:"",status:"all",offset:0,limit:100,sort:"serial",needsInfo:false,...options};
    return json(await run(auth(actor) + catalogSql(query,actor,scope)));
  };
  const legacy = async query => json(await run(auth() +
    `select public.portal_library_read_v1('${project}','${owner}',${q(JSON.stringify(query))}::jsonb);`));
  const save = async cmd => json(await run(auth() + rpc("portal_library_command_v1",cmd)));
  const serials = page => page.books.map(b => b.serial);
  await context.test("catalogue upgrade derives quick flags from creation history and includes incomplete imported copies", async () => {
    const source = await catalog();
    const imported = source.books.find(b => b.serial === 40);
    const completed = source.books.find(b => b.serial === 22);
    const quick = source.books.find(b => b.serial === 23);
    assert.deepEqual([imported.quick,imported.needsInfo], [false,true]);
    assert.deepEqual([completed.quick,completed.needsInfo], [false,false]);
    assert.deepEqual([quick.quick,quick.needsInfo], [true,true]);
    assert.ok(imported.serial > quick.serial);
    const missing = await catalog({needsInfo:true});
    assert.equal(missing.total,source.counts.needsInfo);
    assert.ok(missing.books.every(b => b.needsInfo));
    assert.ok(missing.books.some(b => b.id === imported.id));
    assert.ok(missing.books.some(b => b.id === quick.id));

    const edit = {op:"edit",id:quick.id,revision:quick.revision,title:quick.title,author:"SYNTHETIC AUTHOR",publisher:"",note:""};
    await save(edit);
    const partial = (await legacy({kind:"book",id:quick.id})).book;
    assert.deepEqual([partial.quick,partial.needsInfo],[true,true]);
    await save({...edit,revision:partial.revision,publisher:"SYNTHETIC PRESS"});
    const full = (await legacy({kind:"book",id:quick.id})).book;
    assert.deepEqual([full.quick,full.needsInfo],[false,false]);
    const after = await catalog({needsInfo:true});
    assert.equal(after.total,missing.total-1);
    assert.equal(after.counts.needsInfo,source.counts.needsInfo-1);
    assert.ok(after.books.every(b => b.id !== quick.id));
    assert.deepEqual(serials(await legacy({kind:"list",status:"all",limit:100})),serials(source));
  });

  await context.test("status order, search and metadata filters apply to the complete scoped catalogue before pagination", async () => {
    const titles = "SYNTHETIC SORT FIXTURE";
    const records = [
      {serial:105,author:"",publisher:"PRESS",verified:true},
      {serial:108,author:"AUTHOR",publisher:"",verified:false},
      {serial:114,author:"AUTHOR",publisher:"PRESS",verified:true},
      {serial:118,author:"",publisher:"",verified:true},
      {serial:122,author:"AUTHOR",publisher:"PRESS",verified:false},
    ].map(r => ({...r,id:randomUUID()}));
    const rows = records.map(r => `('${project}','${r.id}',${r.serial},${q(titles)},${q(r.author)},${q(r.publisher)},
      ${r.verified ? `'SORT-${r.serial}',now()` : "null,null"})`);
    await run(`insert into portal_private.library_books(project_id,id,serial,title,author,publisher,barcode,verified_at)
      values ${rows.join(",")};`);
    await save({op:"loan",id:records[0].id,revision:1,borrowerId:learner});

    const filters = {search:titles,sort:"status"};
    const page1 = await catalog({...filters,limit:2});
    const page2 = await catalog({...filters,limit:2,offset:2});
    const page3 = await catalog({...filters,limit:2,offset:4});
    assert.deepEqual([page1.total,page2.total,page3.total],[5,5,5]);
    assert.deepEqual([...serials(page1),...serials(page2),...serials(page3)],[108,122,114,118,105]);
    assert.deepEqual(serials(await catalog({...filters,sort:"serial"})),[105,108,114,118,122]);
    assert.deepEqual(serials(await catalog({...filters,needsInfo:true})),[108,118,105]);
    const available = await catalog({...filters,status:"available",needsInfo:true});
    assert.equal(available.total,1);
    assert.deepEqual(serials(available),[118]);
    assert.deepEqual(available.counts,page1.counts);

    assert.equal((await catalog(filters,owner,secondProject)).total,0);
    await rejects(auth(manager) + catalogSql(filters,owner),"42501");
    await rejects(auth(manager) + catalogSql(filters,manager,secondProject),"42501");
    await rejects(auth(viewer) + catalogSql(filters,viewer),"42501");
    assert.equal(await run("select has_function_privilege('anon','public.portal_library_catalog_v1(uuid,uuid,jsonb)','execute');"),"f");
    await rejects(auth() + "select title from portal_private.library_books limit 1;","42501");
  });
}
