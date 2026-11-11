// This allowlist classifies content, not PR labels. Unknown changes use the full suite.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const SHA = /^[a-f0-9]{40}$/;
const properties = '(?:background-color|background|border-color|outline-color|color)';
const literal = '(?:#[a-f0-9]{8}|#[a-f0-9]{6}|#[a-f0-9]{4}|#[a-f0-9]{3}|aqua|black|blue|fuchsia|gray|green|lime|maroon|navy|olive|orange|purple|red|silver|teal|white|yellow|transparent|currentcolor)';
const colorDeclaration = new RegExp(`^(\\s*${properties}\\s*:\\s*)(${literal})(\\s*(?:!important)?\\s*)$`, 'i');
// The focused browser suite covers these exact document controls. A color in an
// untested screen, selector, media query, or animation still needs full checks.
const focusedSelectors = new Set([
  '.document-open', '.document-open:focus-within', '.document-library-open',
  '.document-library-open:hover', '.document-toolbar > .document-open.primary',
  '.document-toolbar > .document-open.primary:hover',
]);

// Keep selectors, property names, declaration order, comments, and all other bytes.
// Only complete, literal color values are replaceable. Strings and URL contents
// are never interpreted as declarations. Broken/unsupported syntax fails closed.
export function colorStructure(css) {
  if (typeof css !== 'string') return null;
  const frames = [], ranges = [];
  let quote = '', parentheses = 0, rootStart = 0;
  const declaration = (frame, end) => {
    const match = colorDeclaration.exec(css.slice(frame.start, end));
    if (match) ranges.push({ start: frame.start + match[1].length, end: frame.start + match[1].length + match[2].length, selector: frame.selector, nested: frames.length > 1 });
  };
  for (let i = 0; i < css.length; i++) {
    const char = css[i];
    if (quote) {
      if (char === '\\') i++;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end < 0) return null;
      i = end + 1;
      continue;
    }
    if (char === '"' || char === "'") { quote = char; continue; }
    // Escaped identifiers/selectors are deliberately outside this small parser.
    if (char === '\\') return null;
    if (char === '(') { parentheses++; continue; }
    if (char === ')') { if (--parentheses < 0) return null; continue; }
    if (parentheses) continue;
    if (char === '{') frames.push({ start: i + 1, selector: css.slice(frames.at(-1)?.start ?? rootStart, i).trim() });
    else if (char === ';' && frames.length) {
      declaration(frames.at(-1), i);
      frames.at(-1).start = i + 1;
    } else if (char === '}') {
      if (!frames.length) return null;
      declaration(frames.at(-1), i);
      frames.pop();
      if (frames.length) frames.at(-1).start = i + 1;
      else rootStart = i + 1;
    } else if (char === ';') rootStart = i + 1;
  }
  if (quote || parentheses || frames.length) return null;
  let result = '', cursor = 0;
  for (const { start, end } of ranges) { result += css.slice(cursor, start) + '<literal-color>'; cursor = end; }
  return { structure: result + css.slice(cursor), colors: ranges.map(range => ({ ...range, value: css.slice(range.start, range.end) })) };
}

export function classifyChange({ changedFiles, beforeText, afterText } = {}) {
  const full = reason => ({ lane: 'full', reason });
  if (!Array.isArray(changedFiles) || changedFiles.length !== 1 || changedFiles[0]?.path !== 'src/style.css' || changedFiles[0]?.status !== 'M') return full('non_color_or_mixed_files');
  if (typeof beforeText !== 'string' || typeof afterText !== 'string' || beforeText === afterText) return full('missing_or_unchanged_css');
  const before = colorStructure(beforeText), after = colorStructure(afterText);
  if (!before || !after || before.structure !== after.structure || !before.colors.length) return full('css_structure_or_non_literal_change');
  const changed = before.colors.filter((color, n) => color.value !== after.colors[n]?.value);
  if (!changed.length || changed.some(color => color.nested || !focusedSelectors.has(color.selector))) return full('color_selector_not_covered_by_focused_checks');
  return { lane: 'presentation', reason: 'only_existing_literal_css_color_values' };
}

export function classifyGitChange({ base, head, cwd = process.cwd() } = {}) {
  if (!SHA.test(base ?? '') || !SHA.test(head ?? '')) throw new Error('Use full commit SHAs for classification.');
  const git = args => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 4 * 1024 * 1024 });
  for (const sha of [base, head]) if (git(['cat-file', '-t', sha]).trim() !== 'commit') throw new Error('Classification source must be a commit.');
  const fields = git(['diff', '--no-renames', '--name-status', '-z', base, head, '--']).split('\0');
  if (fields.at(-1) === '') fields.pop();
  if (fields.length % 2) throw new Error('Unexpected Git file comparison.');
  const changedFiles = [];
  for (let n = 0; n < fields.length; n += 2) changedFiles.push({ status: fields[n], path: fields[n + 1] });
  let result = { lane: 'full', reason: 'non_color_or_mixed_files' };
  if (changedFiles.length === 1 && changedFiles[0].status === 'M' && changedFiles[0].path === 'src/style.css') {
    const regular = [base, head].every(sha => /^100644 blob [a-f0-9]{40}\tsrc\/style\.css\n$/.test(git(['ls-tree', sha, '--', 'src/style.css'])));
    result = regular ? classifyChange({ changedFiles, beforeText: git(['show', `${base}:src/style.css`]), afterText: git(['show', `${head}:src/style.css`]) }) : { lane: 'full', reason: 'css_file_mode_change' };
  }
  return { ...result, changedFiles };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 4 || args[0] !== '--base' || args[2] !== '--head') throw new Error('Use --base <full SHA> --head <full SHA>.');
    console.log(JSON.stringify(classifyGitChange({ base: args[1], head: args[3] })));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
