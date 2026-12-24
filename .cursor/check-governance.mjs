import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { marked } from 'marked';

const REQUIRED_EXCLUDES = [
  'AGENTS.md',
  'DESIGN.md',
  'docs/CURSOR_AUTOMATION_PROMPT.md',
  'docs/PROFILE_MAINTENANCE.md',
  'docs/PROFILE_SOURCES.md',
];

const REQUIRED_HEX_TOKENS = [
  '#070b14',
  '#0d1526',
  '#142038',
  '#2a3a5c',
  '#5a6f96',
  '#03050b',
  '#0a1830',
  '#0f1a33',
  '#31456e',
  '#6a80ab',
];

const REQUIRED_RADIUS_TOKENS = ['12px', '10px', '6px', '20px', '999px'];
const REQUIRED_CONTRAST_TOKENS = ['7.0:1', '4.5:1', '3.0:1'];

const PRIVACY_DENY_PATTERNS = [
  // Catch emails everywhere (including inside inline code); require alphabetic domain label so `pkg@1.0.rc` won't false-positive.
  { label: 'email address', re: /\b[A-Z0-9._%+-]+@[A-Z0-9-]*[A-Z][A-Z0-9-]*(?:\.[A-Z0-9-]+)*\.[A-Z]{2,12}\b/i },
  // Direct phone numbers (with or without parentheses, plus tel: URIs; negative lookbehind avoids 4-4-4-4 ORCID IDs).
  {
    label: 'direct phone number',
    re: /(?:(?<![\d-])(?:\+?1[-.\s])?(?:\(\d{3}\)\s*\d{3}[-.\s]\d{4}|\d{3}[-.\s]\d{3}[-.\s]\d{4})(?![\d-])|\btel:[+\d().-]{7,})/i,
  },
  {
    label: 'security clearance',
    re: /\b(?:security clearance|top[- ]secret|ts[/ -]sci|secret clearance|active clearance|confidential clearance|interim secret|clearance level|public trust|polygraph)\b/i,
  },
  {
    label: 'dollar amount',
    re: /(?:\$\s*(?:\d[\d,]*(?:\.\d+)?|\.\d+)\s*(?:mm|mn|mil|bn|million|billion|[kmb])?\b|\bUSD\s*\d[\d,]*(?:\.\d+)?\s*(?:mm|mn|mil|bn|million|billion|[kmb])?\b|\b\d[\d,]*(?:\.\d+)?\s*(?:million|billion|thousand)\s+dollars\b)/i,
  },
  {
    label: 'visitor counter or badge wall',
    re: /(?:shields\.io|badgen\.net|komarev\.com|github-readme-stats|visitor-badge|visitorbadge\.io|hits\.seeyoufarm|hits\.sh)/i,
  },
  {
    label: 'raw script or tracking pixel',
    re: /(?:<script\b|<img\b[^>]*\b(?:width|height)\s*=\s*(?:["'](?:0|1)(?:px)?["']|(?:0|1)(?:px)?(?=[\s/>]))|<img\b[^>]*\bstyle\s*=\s*["'][^"']*\b(?:width|height)\s*:\s*(?:0|1)px\b)/i,
  },
  { label: 'non-descriptive link text', re: /\[[^\]]*\bclick\s+here\b[^\]]*\](?:\(|\[)/i },
];

function stripYamlCommentOutsideQuotes(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\' && quote === '"') {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function unquoteYamlScalar(raw) {
  const s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function normalizeExcludePath(entry) {
  return entry.replace(/^(?:\.\/|\/)+/, '').replace(/\/+$/, '');
}

function globToRegExp(glob) {
  // Convert glob pattern (*, **, ?) into anchored regex to check if it matches README.md.
  let out = '^';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 2;
        } else {
          out += '.*';
          i += 1;
        }
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  out += '$';
  return new RegExp(out, 'i');
}

function matchesReadmeGlob(entry) {
  const trimmed = entry.trim();
  if (trimmed === '.' || trimmed === './' || trimmed === '/' || trimmed === '') return true;
  const norm = normalizeExcludePath(trimmed);
  if (norm === '' || norm === '.' || norm === 'README.md') return true;
  if (/[*?]/.test(norm)) {
    return globToRegExp(norm).test('README.md');
  }
  return /^readme\.md$/i.test(norm);
}

/**
 * Parse top-level YAML `exclude:` supporting unquoted or quoted keys (`exclude:`, `"exclude":`, `'exclude':`),
 * inline & multiline flow sequences (`exclude: [...]`), column-0 or indented block sequences,
 * and multiline block items (`-\n  README.md`), while rejecting duplicate or nested `exclude:` keys.
 */
function parseTopLevelExclude(configYml) {
  const lines = configYml.split(/\r?\n/);
  const items = [];
  let excludeKeyCount = 0;
  let mode = null; // null | 'block' | 'flow'
  let flowBuf = '';
  let pendingDash = false;

  function flushFlow(buf) {
    const inner = buf.replace(/^\[/, '').replace(/\]$/, '').trim();
    if (!inner) return;
    for (const part of inner.split(',')) {
      const val = unquoteYamlScalar(part);
      if (val) items.push(val);
    }
  }

  for (const rawLine of lines) {
    const cleaned = stripYamlCommentOutsideQuotes(rawLine);
    if (!cleaned.trim()) continue;

    if (mode === 'flow') {
      flowBuf += ' ' + cleaned.trim();
      if (cleaned.trim().endsWith(']')) {
        flushFlow(flowBuf);
        mode = null;
        flowBuf = '';
      }
      continue;
    }

    // Top-level key MUST start at column 0 (supports plain, single-quoted, or double-quoted key).
    const topKeyMatch = /^(?:([A-Za-z0-9_-]+)|"([^"]+)"|'([^']+)')\s*:(.*)$/.exec(cleaned);
    if (topKeyMatch) {
      pendingDash = false;
      const key = topKeyMatch[1] ?? topKeyMatch[2] ?? topKeyMatch[3];
      const rest = topKeyMatch[4].trim();
      if (key === 'exclude') {
        excludeKeyCount++;
        if (rest.startsWith('[')) {
          if (rest.endsWith(']')) {
            flushFlow(rest);
            mode = null;
          } else {
            mode = 'flow';
            flowBuf = rest;
          }
        } else if (rest === '') {
          mode = 'block';
        } else {
          mode = null;
          items.push(unquoteYamlScalar(rest));
        }
      } else {
        mode = null;
      }
      continue;
    }

    if (mode === 'block') {
      if (pendingDash) {
        const val = unquoteYamlScalar(cleaned);
        if (val) items.push(val);
        pendingDash = false;
        continue;
      }
      const inlineItem = /^\s*-\s+(.+)$/.exec(cleaned);
      if (inlineItem) {
        const val = unquoteYamlScalar(inlineItem[1]);
        if (val) items.push(val);
      } else if (/^\s*-\s*$/.test(cleaned)) {
        pendingDash = true;
      } else if (/^\S/.test(cleaned)) {
        mode = null;
      }
    }
  }

  return { items, excludeKeyCount };
}

/**
 * CommonMark heading extraction powered by `marked.lexer()` (already a pinned repo dependency).
 * Accurately handles ATX, Setext (including single `=`/`-`), inline triple backticks,
 * `~~~` and 4-backtick fences, CRLF, blockquotes, and raw HTML `<h1>`..`<h6>`.
 */
function extractMarkdownHeadings(md) {
  const headings = [];
  const tokens = marked.lexer(md);

  function walk(list) {
    for (const tok of list) {
      if (tok.type === 'heading') {
        headings.push(tok.depth);
      } else if (tok.type === 'html') {
        for (const m of tok.text.matchAll(/<h([1-6])\b/gi)) {
          headings.push(Number(m[1]));
        }
      } else if (tok.tokens && Array.isArray(tok.tokens)) {
        walk(tok.tokens);
      } else if (tok.items && Array.isArray(tok.items)) {
        for (const item of tok.items) {
          if (item.tokens) walk(item.tokens);
        }
      }
    }
  }

  walk(tokens);
  return headings;
}

/**
 * Verify public-profile privacy, accessible heading order, GitHub Pages excludes,
 * and DESIGN.md numeric token alignment.
 */
export function verifyProfileGovernance({ configYml, readmeMd, designMd }) {
  const errors = [];

  // 1. Jekyll top-level exclude verification
  const { items, excludeKeyCount } = parseTopLevelExclude(configYml);
  if (excludeKeyCount !== 1) {
    errors.push(`_config.yml must define exactly one top-level 'exclude:' key (found ${excludeKeyCount}).`);
  }
  const normalizedSet = new Set(items.map(normalizeExcludePath));
  for (const file of REQUIRED_EXCLUDES) {
    if (!normalizedSet.has(file)) {
      errors.push(`_config.yml missing required exclude entry: '${file}'.`);
    }
  }
  for (const rawEntry of items) {
    if (matchesReadmeGlob(rawEntry)) {
      errors.push(`_config.yml must NOT exclude README.md (matched '${rawEntry}').`);
    }
  }

  // 2. README.md privacy & accessible Markdown structure
  const headings = extractMarkdownHeadings(readmeMd);
  const h1Count = headings.filter((lvl) => lvl === 1).length;
  if (h1Count !== 1) {
    errors.push(`README.md must have exactly 1 top-level '#' heading (found ${h1Count}).`);
  }
  if (headings.length > 0 && headings[0] !== 1) {
    errors.push(`README.md must start with a level-1 heading before any subheadings (first heading was h${headings[0]}).`);
  }
  for (let i = 1; i < headings.length; i++) {
    if (headings[i] > headings[i - 1] + 1) {
      errors.push(`README.md skips a heading level (h${headings[i - 1]} -> h${headings[i]}).`);
    }
  }

  for (const rule of PRIVACY_DENY_PATTERNS) {
    if (rule.re.test(readmeMd)) {
      errors.push(`README.md privacy/style violation: matched ${rule.label}.`);
    }
  }

  // 3. Complete boundary-anchored DESIGN.md numeric token & shadow-ban verification
  for (const hex of REQUIRED_HEX_TOKENS) {
    const re = new RegExp(`(?<![0-9a-f])${hex}(?![0-9a-f])`, 'i');
    if (!re.test(designMd)) {
      errors.push(`DESIGN.md missing exact hex token: ${hex}`);
    }
  }
  for (const rad of REQUIRED_RADIUS_TOKENS) {
    const re = new RegExp(`(?<![0-9])${rad}(?![0-9a-z])`, 'i');
    if (!re.test(designMd)) {
      errors.push(`DESIGN.md missing exact radius token: ${rad}`);
    }
  }
  for (const floor of REQUIRED_CONTRAST_TOKENS) {
    const escaped = floor.replace('.', '\\.');
    const re = new RegExp(`(?<![0-9.])${escaped}(?![0-9])`);
    if (!re.test(designMd)) {
      errors.push(`DESIGN.md missing exact contrast floor: ${floor}`);
    }
  }
  if (!/`?prefers-reduced-motion:\s*reduce`?/i.test(designMd)) {
    errors.push('DESIGN.md missing prefers-reduced-motion: reduce rule.');
  }
  if (
    !/(?<![0-9])`?0`?\s+drop shadows\b/i.test(designMd) ||
    !/`?box-shadow`?\s+and\s+`?drop-shadow`?\s+disabled\b/i.test(designMd)
  ) {
    errors.push('DESIGN.md must explicitly declare 0 drop shadows (box-shadow and drop-shadow disabled).');
  }

  return { ok: errors.length === 0, errors };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const configYml = readFileSync(new URL('../_config.yml', import.meta.url), 'utf8');
  const readmeMd = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const designMd = readFileSync(new URL('../DESIGN.md', import.meta.url), 'utf8');
  const result = verifyProfileGovernance({ configYml, readmeMd, designMd });
  if (!result.ok) {
    for (const err of result.errors) console.error(`GOVERNANCE FAIL: ${err}`);
    process.exit(1);
  }
  console.log('profile governance check passed (excludes, privacy, heading order, DESIGN.md tokens)');
}
