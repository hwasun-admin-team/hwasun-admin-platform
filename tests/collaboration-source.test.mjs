import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, writeFileSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {sourceChecker,previewPort} from '../scripts/collaboration-source.mjs';

test('실행 포트를 명확히 선택하고 다른 호스트 옵션은 받지 않는다',()=>{
  assert.equal(previewPort([]),4173);
  assert.equal(previewPort(['--port','4301']),4301);
  for (const args of [['--port','0'],['--port','65536'],['--host','0.0.0.0'],['--port','4301','--open']])
    assert.throws(()=>previewPort(args));
});

test('공동 작업자와 같은 기록을 보존하고 안전한 경우만 최신화한다', t=>{
  const base=mkdtempSync(join(tmpdir(),'collab-fixture-'));
  t.after(()=>rmSync(base,{recursive:true,force:true}));
  const upstream=join(base,'upstream'), local=join(base,'local');
  const git=(cwd,...args)=>execFileSync('git',['-c','user.name=Preview','-c','user.email=preview@example.test','-c','commit.gpgsign=false',...args],{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  const commit=(cwd,name)=>{
    writeFileSync(join(cwd,name),name);
    git(cwd,'add',name);
    git(cwd,'commit','-m',name);
  };
  git(base,'init','-b','develop',upstream);
  commit(upstream,'first');
  git(base,'clone',upstream,local);
  const checker=sourceChecker(local);
  const synced=checker.inspect();
  assert.equal(synced.state,'includes');
  assert.equal(checker.workspace(synced).localAhead,false);
  writeFileSync(join(local,'first'),'temporary');
  assert.equal(checker.workspace(synced).modified,true);
  writeFileSync(join(local,'first'),'first');
  assert.equal(checker.inspect(false).state,'unknown');
  commit(upstream,'second');
  const behind = checker.inspect();
  assert.equal(behind.state,'behind');
  assert.equal(checker.workspace(behind).localAhead,false);
  assert.equal(git(local,'rev-parse','origin/develop'),git(local,'rev-parse','HEAD'));
  git(local,'switch','-c','collab/team/local-test');
  assert.equal(checker.inspect().state,'behind');
  const first=git(local,'rev-parse','HEAD');
  writeFileSync(join(local,'first'),'draft');
  assert.throws(()=>checker.update(),/변경/);
  assert.equal(readFileSync(join(local,'first'),'utf8'),'draft');
  assert.equal(git(local,'rev-parse','HEAD'),first);
  writeFileSync(join(local,'first'),'first');
  assert.match(checker.update(),/반영 완료/);
  assert.equal(git(local,'rev-parse','HEAD'),git(upstream,'rev-parse','HEAD'));
  commit(local,'individual');
  assert.equal(checker.inspect().localAhead,true);
  assert.equal(checker.inspect().state,'includes');
  commit(upstream,'third');
  assert.equal(checker.inspect().localAhead,true);
  const before=git(local,'rev-parse','HEAD');
  assert.throws(()=>checker.update(),/갈라져/);
  assert.equal(git(local,'rev-parse','HEAD'),before);
  assert.equal(git(local,'status','--porcelain'),'');
  assert.equal(git(local,'branch','--show-current'),'collab/team/local-test');
});
