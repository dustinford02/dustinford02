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
  '#070b14',
  '#0d1526',
  '#142038',
  '#2a3a5c',
  '#5a6f96',
  '12px',
  '`0` drop shadows',
];

const PRIVACY_DENY_PATTERNS = [
  { label: 'email address', re: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i },
  { label: 'security clearance', re: /\b(?:top secret|ts\/sci|secret clearance|active clearance|clearance level)\b/i },
  { label: 'dollar amount', re: /\$\s*\d[\d,]*(?:\.\d+)?(?:\s*[kmb])?\b/i },
  { label: 'visitor counter or badge wall', re: /(?:shields\.io|komarev\.com|github-readme-stats|visitor-badge|hits\.seeyoufarm)/i },
  { label: 'non-descriptive link text', re: /\[\s*click here\s*\]/i },
];

function parseExcludeItems(configYml) {
  const lines = configYml.split(/\r?\n/);
  const items = new Set();
  let inExclude = false;
  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, '');
    if (/^\s*exclude\s*:\s*$/.test(line)) {
      inExclude = true;
      continue;
    }
    if (inExclude) {
      if (/^\S/.test(line) && line.trim()) {
        inExclude = false;
        continue;
      }
      const m = /^\s*-\s+([^\s]+)\s*$/.exec(line);
      if (m) items.add(m[1].replace(/^['"]|['"]$/g, ''));
    }
  }
  return items;
}

/**
 * Verify public-profile privacy, accessible heading order, GitHub Pages excludes,
 * and DESIGN.md numeric token alignment.
 */
export function verifyProfileGovernance({ configYml, readmeMd, designMd }) {
  const errors = [];

  // 1. Jekyll exclude verification
  const excluded = parseExcludeItems(configYml);
  for (const file of REQUIRED_EXCLUDES) {
    if (!excluded.has(file)) {
      errors.push(`_config.yml missing required exclude entry: '${file}'.`);
    }
  }
  if (excluded.has('README.md')) {
    errors.push('_config.yml must NOT exclude README.md (it is the public homepage).');
  }

  // 2. README.md privacy & accessible Markdown structure
  const strippedReadme = readmeMd.replace(/```[\s\S]*?```/g, '');
  const headings = [...strippedReadme.matchAll(/^(#{1,6})\s+.+$/gm)].map((m) => m[1].length);
  const h1Count = headings.filter((lvl) => lvl === 1).length;
  if (h1Count !== 1) {
    errors.push(`README.md must have exactly 1 top-level '#' heading (found ${h1Count}).`);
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

  // 3. DESIGN.md numeric token contract presence
  const lowerDesign = designMd.toLowerCase();
  for (const token of REQUIRED_DESIGN_TOKENS) {
    if (!lowerDesign.includes(token.toLowerCase())) {
      errors.push(`DESIGN.md missing required numeric contract token: ${token}`);
    }
  }

  return { ok: errors.length === 0, errors };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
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
