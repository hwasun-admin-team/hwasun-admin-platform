import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizeEvidence } from './summarize-evidence.mjs';

const h = n => String(n).repeat(40);
const github={sha:h(1),tree:h(2)};
const sites={siteId:'a',version:214,versionId:'v214',publishedVersionId:'v214',deploymentId:'dep214',status:'succeeded',sha:h(3)};
const previous={siteId:'a',version:213,versionId:'v213',publishedVersionId:'v213',status:'succeeded'};

const unknown = {overall:'unverified',focused:'unverified'};
const evidence = {githubSha:h(1),sitesSha:h(3),sourceTree:h(2),method:'verified_tree'};
const checks = (testedSha, overall='passed', focused='passed') => ({testedSha,overall,focused});

test('214 pattern: successful publication without confirmed source tests',()=>{
  const result=summarizeEvidence({sites,checks:{focused:'passed'},previous});
  assert.deepEqual(result,{source:'unverified',githubTests:unknown,savedVersion:214,savedSourceTests:unknown,publishedVersion:214,publishedSourceTests:unknown,publication:'succeeded',previousSuccessfulVersion:213,databaseRecovery:'not_inferred'});
});
test('verified source evidence carries GitHub results to a matching successful publication',()=>{
  const result=summarizeEvidence({github,sites,sourceLink:evidence,checks:checks(h(1))});
  assert.equal(result.source,'linked');
  assert.deepEqual(result.githubTests,{overall:'passed',focused:'passed'});
  assert.deepEqual(result.publishedSourceTests,result.githubTests);
});
test('a different file tree makes the source result a conflict and does not carry tests',()=>{
  const result=summarizeEvidence({github,sites,sourceLink:{...evidence,sourceTree:h(4)},checks:checks(h(1))});
  assert.equal(result.source,'conflict');
  assert.equal(result.githubTests.overall,'passed');
  assert.deepEqual(result.publishedSourceTests,unknown);
});
test('a saved version exists without claiming publication or published-source tests',()=>{
  const result=summarizeEvidence({sites:{...sites,deploymentId:null},checks:checks(h(3))});
  assert.equal(result.savedVersion,214);
  assert.equal(result.publishedVersion,null);
  assert.equal(result.publication,'unverified');
  assert.equal(result.savedSourceTests.overall,'passed');
  assert.deepEqual(result.publishedSourceTests,unknown);
});
test('pending, failed, and mismatched receipts do not produce a published version',()=>{
  for (const [overrides,state] of [[{status:'pending'},'pending'],[{status:'failed'},'failed'],[{publishedVersionId:'v213'},'unverified']]) {
    const result=summarizeEvidence({sites:{...sites,...overrides},checks:checks(h(3))});
    assert.equal(result.publishedVersion,null);
    assert.equal(result.publication,state);
    assert.deepEqual(result.publishedSourceTests,unknown);
  }
});
test('focused success cannot overwrite earlier wider failures on the same Sites source',()=>{
  const result=summarizeEvidence({sites,checks:checks(h(3),'failed')});
  assert.deepEqual(result.publishedSourceTests,{overall:'failed',focused:'passed'});
  assert.deepEqual(result.githubTests,unknown);
});
test('an unlinked GitHub pass is not a pass for the published Sites version',()=>{
  const result=summarizeEvidence({github,sites,checks:checks(h(1))});
  assert.equal(result.githubTests.overall,'passed');
  assert.equal(result.publication,'succeeded');
  assert.deepEqual(result.publishedSourceTests,unknown);
});
test('a failed check for a different source is also unverified for this release',()=>{
  const result=summarizeEvidence({github,sites,checks:checks(h(4),'failed','failed')});
  assert.deepEqual(result.githubTests,unknown);
  assert.deepEqual(result.publishedSourceTests,unknown);
});
test('a Sites hash without a valid saved version is not attributable to a release',()=>{
  const result=summarizeEvidence({sites:{...sites,versionId:null},checks:checks(h(3))});
  assert.equal(result.savedVersion,null);
  assert.deepEqual(result.savedSourceTests,unknown);
});
test('previous version from another site cannot be a rollback candidate',()=>{
  assert.equal(summarizeEvidence({sites,previous:{...previous,siteId:'other'}}).previousSuccessfulVersion,null);
});
