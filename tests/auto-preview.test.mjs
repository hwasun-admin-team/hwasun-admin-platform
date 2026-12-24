import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { decodePack, preferLive } from '../scripts/auto-preview.mjs';

const clean = { branch: 'develop', state: 'includes', modified: false, localAhead: false };

test('자동 선택은 개인 작업이 없는 develop에서만 운영 화면을 연다', () => {
  for (const state of ['includes', 'behind']) {
    const status = { ...clean, state };
    assert.equal(preferLive(status, null), true);
    for (const override of [
      { modified: true }, { localAhead: true },
      { branch: 'collab/wngk1149-spec/new-ui' }, { branch: 'codex/preview' }, { branch: '' },
    ]) {
      assert.equal(preferLive({ ...status, ...override }, null), false, JSON.stringify(override));
    }
  }
  assert.equal(preferLive({ ...clean, state: 'unknown' }, null), false);
});

test('직접 선택한 작업 화면과 운영 화면이 자동 선택보다 우선한다', () => {
  const dirty = { ...clean, branch: 'collab/wngk1149-spec/new-ui', modified: true, localAhead: true };
  assert.equal(preferLive(clean, 'work'), false);
  assert.equal(preferLive(dirty, 'work'), false);
  assert.equal(preferLive(dirty, 'live'), true);
});

const entry = 'assets/app.js';
const style = 'assets/app.css';
const files = {
  [entry]: Buffer.from('js').toString('base64'),
  [style]: Buffer.from('css').toString('base64'),
};
const pack = { entry, styles: [style], files };
const checksum = bytes => createHash('sha256').update(bytes).digest('hex');
const encode = value => gzipSync(JSON.stringify(value));
function read(value) {
  const bytes = encode(value);
  return decodePack(bytes, checksum(bytes));
}

test('검증한 운영 묶음의 진입 파일과 스타일을 원래 바이트로 복원한다', () => {
  const result = read(pack);
  assert.equal(result.entry, entry);
  assert.deepEqual(result.styles, [style]);
  assert.deepEqual(result.files, new Map([[entry, Buffer.from('js')], [style, Buffer.from('css')]]));
});

test('압축된 내용의 체크섬이 다르거나 압축과 JSON이 손상되면 거부한다', () => {
  assert.throws(() => decodePack(encode(pack), checksum(Buffer.from('different'))));
  for (const invalid of [Buffer.from(JSON.stringify(pack)), gzipSync('{')]) {
    assert.throws(() => decodePack(invalid, checksum(invalid)));
  }
});

test('진입 파일이나 스타일 목록이 없거나 실제 파일과 일치하지 않으면 거부한다', () => {
  for (const override of [
    { entry: undefined }, { styles: undefined }, { styles: style }, { files: undefined },
    { entry: 'assets/missing.js' }, { styles: [style, 'assets/missing.css'] },
  ]) {
    assert.throws(() => read({ ...pack, ...override }), Object.keys(override)[0]);
  }
});

test('진입 파일과 별개로 포함된 모든 파일의 경로와 확장자를 검사한다', () => {
  for (const path of [
    '../other.js', 'assets/../other.js', '/assets/other.js', 'C:/assets/other.js',
    'assets\\other.js', 'assets/%2e%2e/other.js', 'assets/a%2Fb.js',
    'assets/.env', 'assets/config.env', 'assets/index.html',
  ]) {
    assert.throws(() => read({ ...pack, files: { ...files, [path]: files[entry] } }), path);
  }
});

test('유효하지 않은 base64 파일은 일부만 복원하지 않고 거부한다', () => {
  for (const encoded of ['!!!!', 'anM=!', 'anM===']) {
    assert.throws(() => read({ ...pack, files: { ...files, [entry]: encoded } }), encoded);
  }
});

import { watchPublication } from '../scripts/auto-preview.mjs';

test('배포 확인과 실행 중 변경, 통신 실패 및 이전 판 복귀', async () => {
  const a = encode(pack), b = encode({...pack,files:{...files,[entry]:Buffer.from('update').toString('base64')}});
  const one = checksum(a), two = checksum(b);
  let time=0, active=one, fail=false, corrupt=false, switchDuring=false, count=0;
  const started=[];
  const watcher=watchPublication({
    now:()=>time,
    fetchFile: async (input, options) => {
      const url=new URL(input);
      assert.equal(url.origin,'https://hwasun-admin-review-20261103.parkjuha.chatgpt.site');
      assert.equal(url.search,'');
      assert.equal(options.credentials,'omit');
      assert.equal(options.redirect,'error');
      count++;
      if(fail) throw Error('offline');
      if(url.pathname==='/') return new Response('<meta name="hwasun-local-ui" content="'+active+'">');
      assert.equal(url.pathname,'/local-ui/'+active+'.bin');
      const data=active===one?a:b;
      if(switchDuring)active=one;
      return new Response(corrupt?Buffer.from('incomplete'):data);
    },
    publish:async (verified,id)=>{started.push(id);return id;}
  });
  await Promise.all([watcher.check(),watcher.check()]);
  assert.deepEqual(started,[one]);assert.equal(count,3);
  await watcher.check();assert.equal(count,3);
  const check=async()=>{time+=60000;await watcher.check()};
  await check();assert.equal(count,4);
  fail=true;await check();assert.equal(watcher.status().offline,true);
  fail=false;active=two;corrupt=true;await check();assert.equal(watcher.current().id,one);
  corrupt=false;switchDuring=true;await check();assert.deepEqual(started,[one]);
  switchDuring=false;active=two;await check();
  assert.equal(watcher.current().id,two);assert.equal(watcher.status().offline,false);
  active=one;await check();assert.deepEqual(started,[one,two,one]);
});

test('통신을 끈 경우에는 운영 주소도 조회하지 않는다',async()=>{
  let reads=0;
  const watch=watchPublication({disabled:true,fetchFile:async()=>{reads++}});
  await watch.check();
  assert.equal(reads,0);
  assert.equal(watch.status().latest,null);
});
