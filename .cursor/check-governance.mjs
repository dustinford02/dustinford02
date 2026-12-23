import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const REQUIRED_EXCLUDES = [
  'AGENTS.md',
  'DESIGN.md',
  'docs/CURSOR_AUTOMATION_PROMPT.md',
  'docs/PROFILE_MAINTENANCE.md',
  'docs/PROFILE_SOURCES.md',
];

const REQUIRED_DESIGN_TOKENS = [
  // Professional mode (3 surfaces + 2 borders)
  '#070b14',
  '#0d1526',
  '#142038',
  '#2a3a5c',
  '#5a6f96',
  // Innovation Lab mode (3 surfaces + 2 borders)
  '#03050b',
  '#0a1830',
  '#0f1a33',
  '#31456e',
  '#6a80ab',
  // Radius scale
  '12px',
  '10px',
  '6px',
  '20px',
  '999px',
  // Accessibility floors
  '7.0:1',
  '4.5:1',
  '3.0:1',
  'prefers-reduced-motion: reduce',
];

const PRIVACY_DENY_PATTERNS = [
  { label: 'email address', re: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i },
  { label: 'direct phone number', re: /(?:\+1[-.\s]?)?\(\d{3}\)\s*\d{3}[-.\s]\d{4}\b/ },
  {
    label: 'security clearance',
    re: /\b(?:security clearance|top secret|ts[/ -]sci|secret clearance|active clearance|confidential clearance|interim secret|clearance level|public trust|polygraph)\b/i,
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
    label: 'raw script or 1x1 tracking pixel',
    re: /(?:<script\b|<img\b[^>]*\b(?:width|height)\s*=\s*["']?1["']?)/i,
  },
  { label: 'non-descriptive link text', re: /\[[^\]]*\bclick\s+here\b[^\]]*\]\(/i },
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

function matchesReadmeGlob(entry) {
  const norm = normalizeExcludePath(entry);
  if (norm === 'README.md') return true;
  if (norm === '*' || norm === '*.md' || norm === '**/*.md') return true;
  if (/^readme\*?(\.md)?$/i.test(norm)) return true;
  return false;
}

/**
 * Parse top-level YAML `exclude:` supporting both block sequences (indented or column-0)
 * and inline flow sequences `[a, b]`, while rejecting nested or duplicate `exclude:` keys.
 */
function parseTopLevelExclude(configYml) {
  const lines = configYml.split(/\r?\n/);
  const items = [];
  let excludeKeyCount = 0;
  let inExclude = false;

  for (const rawLine of lines) {
    const cleaned = stripYamlCommentOutsideQuotes(rawLine);
    if (!cleaned.trim()) continue;

    // Top-level key MUST start at column 0 (never indented under another mapping).
    const topKeyMatch = /^([A-Za-z0-9_-]+)\s*:(.*)$/.exec(cleaned);
    if (topKeyMatch) {
      const key = topKeyMatch[1];
      const rest = topKeyMatch[2].trim();
      if (key === 'exclude') {
        excludeKeyCount++;
        if (rest.startsWith('[') && rest.endsWith(']')) {
          inExclude = false;
          const inner = rest.slice(1, -1).trim();
          if (inner) {
            for (const part of inner.split(',')) {
              const val = unquoteYamlScalar(part);
              if (val) items.push(val);
            }
          }
        } else if (rest === '') {
          inExclude = true;
        } else {
          inExclude = false;
          items.push(unquoteYamlScalar(rest));
        }
      } else {
        inExclude = false;
      }
      continue;
    }

    if (inExclude) {
      // Allow both indented (`  - item`) and column-0 (`- item`) block sequence entries.
      const itemMatch = /^\s*-\s+(.+)$/.exec(cleaned);
      if (itemMatch) {
        const val = unquoteYamlScalar(itemMatch[1]);
        if (val) items.push(val);
      } else if (/^\S/.test(cleaned)) {
        inExclude = false;
      }
    }
  }

  return { items, excludeKeyCount };
}

/**
 * CommonMark-aware heading extractor:
 * - Handles CRLF/LF, backtick fences (>=3) and tilde fences (>=3).
 * - Handles ATX headings with 0..3 leading spaces and horizontal whitespace only.
 * - Handles Setext H1 (`===`) and H2 (`---`) headings.
 */
function extractMarkdownHeadings(md) {
  const lines = md.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const headings = [];
  let fenceChar = null;
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Check fenced code block open/close (0..3 leading spaces)
    const fenceOpen = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceChar) {
      const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(line)) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }
    if (fenceOpen) {
      fenceChar = fenceOpen[1][0];
      fenceLen = fenceOpen[1].length;
      continue;
    }

    // ATX heading (0..3 leading spaces, 1..6 #, horizontal space/tab or EOL)
    const atx = /^ {0,3}(#{1,6})(?:[ \t]+(.+?))?[ \t]*#*$/.exec(line);
    if (atx && (atx[2] ?? '').trim().length > 0) {
      headings.push(atx[1].length);
      continue;
    }

    // Setext heading: non-empty paragraph line followed by === (H1) or --- (H2)
    if (line.trim() && !/^ {0,3}(?:[-*+]|\d+\.|>)\s/.test(line) && i + 1 < lines.length) {
      const next = lines[i + 1];
      if (/^ {0,3}={2,}[ \t]*$/.test(next)) {
        headings.push(1);
        i++;
      } else if (/^ {0,3}-{2,}[ \t]*$/.test(next)) {
        headings.push(2);
        i++;
      }
    }
  }
  return headings;
}

function stripInlineCodeForPrivacyScan(md) {
  return md.replace(/`[^`\n]+`/g, '');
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

  const proseForEmail = stripInlineCodeForPrivacyScan(readmeMd);
  for (const rule of PRIVACY_DENY_PATTERNS) {
    const target = rule.label === 'email address' ? proseForEmail : readmeMd;
    if (rule.re.test(target)) {
      errors.push(`README.md privacy/style violation: matched ${rule.label}.`);
    }
  }

  // 3. Complete DESIGN.md numeric token & shadow-ban contract verification
  const lowerDesign = designMd.toLowerCase();
  for (const token of REQUIRED_DESIGN_TOKENS) {
    if (!lowerDesign.includes(token.toLowerCase())) {
      errors.push(`DESIGN.md missing required numeric contract token: ${token}`);
    }
  }
  if (!/`?0`?\s+drop shadows/i.test(designMd) || !/`?box-shadow`?\s+and\s+`?drop-shadow`?\s+disabled/i.test(designMd)) {
    errors.push('DESIGN.md must explicitly disable both box-shadow and drop-shadow (0 drop shadows).');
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
