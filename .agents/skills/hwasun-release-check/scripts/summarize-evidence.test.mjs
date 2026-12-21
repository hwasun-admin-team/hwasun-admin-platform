import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizeEvidence } from './summarize-evidence.mjs';

const h = n => String(n).repeat(40);
const github={sha:h(1),tree:h(2)};
const sites={siteId:'a',version:214,versionId:'v214',publishedVersionId:'v214',deploymentId:'dep214',status:'succeeded',sha:h(3)};
const previous={siteId:'a',version:213,versionId:'v213',publishedVersionId:'v213',status:'succeeded'};

test('214 pattern: successful publication without confirmed GitHub source',()=>{
  const result=summarizeEvidence({sites,checks:{focused:'passed'},previous});
  assert.deepEqual(result,{source:'unverified',overallTests:'unverified',focusedTests:'passed',publishedVersion:214,publication:'succeeded',previousSuccessfulVersion:213,databaseRecovery:'not_inferred'});
});
test('different commit IDs can be linked by independently verified source evidence',()=>{
  assert.equal(summarizeEvidence({github,sites,sourceLink:{githubSha:h(1),sitesSha:h(3),sourceTree:h(2),method:'verified_tree'}}).source,'linked');
});
test('a different file tree is a conflict, not a green check',()=>{
  assert.equal(summarizeEvidence({github,sites,sourceLink:{githubSha:h(1),sitesSha:h(3),sourceTree:h(4),method:'verified_tree'}}).source,'conflict');
});
test('save, pending deployment, and a receipt for another version are distinct',()=>{
  assert.equal(summarizeEvidence({sites:{...sites,deploymentId:null}}).publication,'unverified');
  assert.equal(summarizeEvidence({sites:{...sites,status:'pending'}}).publication,'pending');
  assert.equal(summarizeEvidence({sites:{...sites,publishedVersionId:'v213'}}).publication,'unverified');
});
test('focused success cannot overwrite earlier wider failures',()=>{
 const result=summarizeEvidence({sites,checks:{overall:'failed',focused:'passed'}});
 assert.equal(result.overallTests,'failed');
 assert.equal(result.focusedTests,'passed');
});
test('a pass for a different source is not a pass for this release',()=>{
 assert.equal(summarizeEvidence({github,sites,checks:{overall:'passed',testedSha:h(4)}}).overallTests,'unverified');
 assert.equal(summarizeEvidence({github,sites,checks:{overall:'passed',testedSha:h(3)}}).overallTests,'passed');
});
test('previous version from another site cannot be a rollback candidate',()=>{
 assert.equal(summarizeEvidence({sites,previous:{...previous,siteId:'other'}}).previousSuccessfulVersion,null);
});
