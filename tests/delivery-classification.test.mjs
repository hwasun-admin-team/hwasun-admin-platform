import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { classifyChange, classifyGitChange, colorStructure } from '../scripts/delivery-classification.mjs';

const changedFiles = [{ path: 'src/style.css', status: 'M' }];
const original = '.document-toolbar > .document-open.primary { background:#facc15; color:#213b36; border-color:#facc15; }\n.document-toolbar > .document-open.primary:hover { background:#eab308; border-color:#eab308; }';
const classify = afterText => classifyChange({ changedFiles, beforeText: original, afterText });

test('existing toolbar literal colors can use the focused presentation checks', () => {
  assert.equal(classify(original.replaceAll('#facc15', '#fde047')).lane, 'presentation');
  assert.equal(classify(original.replace('#213b36', 'black')).lane, 'presentation');
});

test('layout, selectors, new declarations, imports, functions, comments and whitespace do not qualify', () => {
  for (const candidate of [
    original.replace('background:#facc15', 'background:url(https://example.invalid/image)'),
    original.replace('background:#facc15', 'background:var(--color)'),
    original.replace('background:#facc15', 'background:linear-gradient(red,blue)'),
    original.replace('background:#facc15', 'display:none'),
    original.replace('.document-toolbar >', 'body >'),
    original + '\na { color:red }',
    '@import "other.css";\n' + original,
    original.replace('background:#facc15', 'background:#fde047 !important'),
    original.replace('background:#facc15', 'background:#fde047; opacity:0'),
    original.replace('color:#213b36', 'color:/* change */#213b36'),
    original.replace('color:#213b36', 'color: #213b36'),
  ]) assert.equal(classify(candidate).lane, 'full', candidate);
});

test('unknown or mixed paths, additions, deletions, rename, and missing CSS use full checks', () => {
  for (const files of [
    [], [{ path: 'src/main.ts', status: 'M' }], [{ path: 'AGENTS.md', status: 'M' }],
    [...changedFiles, { path: 'package-lock.json', status: 'M' }],
    ...['A', 'D', 'R100', 'T'].map(status => [{ path: 'src/style.css', status }]),
  ]) assert.equal(classifyChange({ changedFiles: files, beforeText: original, afterText: original.replace('#facc15', '#abc') }).lane, 'full');
  assert.equal(classifyChange({ changedFiles }).lane, 'full');
  assert.equal(classify(original).lane, 'full');
});

test('strings, comments and URL contents cannot smuggle a color declaration edit', () => {
  for (const text of [
    '.document-open { content:";color:red;"; color:#123; }',
    '.document-open { background:url(data:text/plain;color:red;); color:#123; }',
  ]) {
    assert.equal(classifyChange({ changedFiles, beforeText: text, afterText: text.replace('color:red', 'color:blue') }).lane, 'full');
    assert.equal(classifyChange({ changedFiles, beforeText: text, afterText: text.replace('#123', '#456') }).lane, 'presentation');
  }
  const comment = '.document-open { /* ;color:red; */ color:#123; }';
  assert.equal(classifyChange({ changedFiles, beforeText: comment, afterText: comment.replace('color:red', 'color:blue') }).lane, 'full');
});

test('untested selectors and media-only changes use full checks, malformed CSS fails closed', () => {
  const text = '@media (max-width: 600px) { .x:hover { color:#abc; } .y { background:white } }';
  assert.equal(classifyChange({ changedFiles, beforeText: text, afterText: text.replace('#abc', '#fff') }).lane, 'full');
  const other = '.auth-error { color:#123; }';
  assert.equal(classifyChange({ changedFiles, beforeText: other, afterText: other.replace('#123', '#456') }).lane, 'full');
  const nested = '@media(max-width:600px){.document-open { color:#123; }}';
  assert.equal(classifyChange({ changedFiles, beforeText: nested, afterText: nested.replace('#123', '#456') }).lane, 'full');
  for (const malformed of ['.x{color:#fff', '.x{color:#fff}}', '.x{color:"unfinished}', '/* unfinished', '.x{background:var(--x}']) assert.equal(colorStructure(malformed), null);
  assert.equal(colorStructure('.x\\:hover{color:#fff}'), null);
});

test('Git comparison includes mixed changes and rejects mode or rename shortcuts', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'hwasun-color-classify-'));
  const git = args => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = () => { git(['add', '.']); git(['commit', '--quiet', '-m', 'classification fixture']); return git(['rev-parse', 'HEAD']); };
  try {
    git(['init', '--quiet']); git(['config', 'user.name', 'Local test']); git(['config', 'user.email', 'test@example.invalid']);
    mkdirSync(join(cwd, 'src')); writeFileSync(join(cwd, 'src/style.css'), original);
    const base = commit();
    writeFileSync(join(cwd, 'src/style.css'), original.replaceAll('#facc15', '#fde047'));
    const color = commit();
    assert.equal(classifyGitChange({ cwd, base, head: color }).lane, 'presentation');
    git(['update-index', '--chmod=+x', 'src/style.css']);
    git(['commit', '--quiet', '-m', 'mode fixture']);
    assert.equal(classifyGitChange({ cwd, base, head: git(['rev-parse', 'HEAD']) }).reason, 'css_file_mode_change');
    writeFileSync(join(cwd, 'AGENTS.md'), 'Changed policy\n');
    const mixed = commit();
    assert.equal(classifyGitChange({ cwd, base, head: mixed }).lane, 'full');
    assert.throws(() => classifyGitChange({ cwd, base: 'HEAD', head: color }), /full commit SHAs/);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
