import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { verifyProfileGovernance } from './check-governance.mjs';

const configYml = readFileSync(new URL('../_config.yml', import.meta.url), 'utf8');
const readmeMd = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const designMd = readFileSync(new URL('../DESIGN.md', import.meta.url), 'utf8');

test('live repository _config.yml, README.md, and DESIGN.md pass governance check', () => {
  const res = verifyProfileGovernance({ configYml, readmeMd, designMd });
  assert.equal(res.ok, true, res.errors.join('\n'));
});

test('handles inline/multiline flow sequences, quoted duplicate keys, multiline items, nested spoofing, and README globs', () => {
  const flowConfig =
    'exclude: [AGENTS.md, DESIGN.md, docs/CURSOR_AUTOMATION_PROMPT.md, docs/PROFILE_MAINTENANCE.md, docs/PROFILE_SOURCES.md]\n';
  assert.equal(verifyProfileGovernance({ configYml: flowConfig, readmeMd, designMd }).ok, true);

  const multilineFlow =
    'exclude: [\n  AGENTS.md,\n  DESIGN.md,\n  docs/CURSOR_AUTOMATION_PROMPT.md,\n  docs/PROFILE_MAINTENANCE.md,\n  docs/PROFILE_SOURCES.md\n]\n';
  assert.equal(verifyProfileGovernance({ configYml: multilineFlow, readmeMd, designMd }).ok, true);

  // Quoted duplicate top-level exclude key must fail
  assert.equal(verifyProfileGovernance({ configYml: `${configYml}\n"exclude": [README.md]\n`, readmeMd, designMd }).ok, false);
  assert.equal(verifyProfileGovernance({ configYml: `${configYml}\n'exclude': [README.md]\n`, readmeMd, designMd }).ok, false);

  // Multiline YAML list item excluding README.md must fail
  const multilineItem = `${configYml}  -\n    README.md\n`;
  assert.equal(verifyProfileGovernance({ configYml: multilineItem, readmeMd, designMd }).ok, false);

  // Path-normalized and glob README exclusions must fail
  for (const badEntry of ['README.md', './README.md', '/README.md', '"*.md"', '**/README.md', 'README.*', '**/*', 'READ*.md', '.']) {
    const mutated = configYml.replace('  - AGENTS.md\n', `  - AGENTS.md\n  - ${badEntry}\n`);
    assert.equal(verifyProfileGovernance({ configYml: mutated, readmeMd, designMd }).ok, false, badEntry);
  }
});

test('detects inline-code emails, unparenthesized phones, clearance variants, tracking pixels (not 100px imgs), and ref links', () => {
  for (const leak of [
    'Email: `dustin@example.com`',
    'Phone: 850-555-0199',
    'Phone: +1-850-555-0199',
    '[Call](tel:+18505550199)',
    'Worked in a Top-Secret facility.',
    'Cleared at TS-SCI with CI polygraph.',
    'Delivered a $25MM program.',
    '![](https://api.visitorbadge.io/api/visitors)',
    '<img src="https://tracker.example/p.gif" width="0" height="0" />',
    '<img src="https://tracker.example/p.gif" style="width:1px;height:1px" />',
    '[Click here][1]',
  ]) {
    assert.equal(verifyProfileGovernance({ configYml, readmeMd: `${readmeMd}\n${leak}\n`, designMd }).ok, false, leak);
  }

  // Normal 100px image and dotted package version string must NOT false-positive
  const benign = `${readmeMd}\n<img src="diagram.png" alt="Diagram" width="100" />\nUses \`pkg@1.0.rc\`.\n`;
  assert.equal(verifyProfileGovernance({ configYml, readmeMd: benign, designMd }).ok, true);
});

test('enforces CommonMark headings across inline triple-backticks, single-char Setext, blockquotes, and fences', () => {
  // Inline triple backticks must NOT blind subsequent heading checks!
  const inlineTriple = '# Title\n\n```inline``` text\n\n# Second H1\n\n#### Skipped H4\n';
  assert.equal(verifyProfileGovernance({ configYml, readmeMd: inlineTriple, designMd }).ok, false);

  // Single-char Setext underline H1 must be caught
  const setextSingle = `${readmeMd}\nSecond H1\n=\n`;
  assert.equal(verifyProfileGovernance({ configYml, readmeMd: setextSingle, designMd }).ok, false);

  // Headings inside ~~~ and ```` fences must NOT trigger false extra-H1 errors
  const withFences = `${readmeMd}\n~~~bash\n# shell comment\n~~~\n\n\`\`\`\`markdown\n\`\`\`\n# fenced heading\n\`\`\`\n\`\`\`\`\n`;
  assert.equal(verifyProfileGovernance({ configYml, readmeMd: withFences, designMd }).ok, true);
});

test('enforces exact boundary-anchored DESIGN.md hex, radius, and shadow tokens', () => {
  for (const [from, to] of [
    ['#070b14', '#070b1480'],
    ['`6px`', '`16px`'],
    ['`10px`', '`110px`'],
    ['`0` drop shadows', '10 drop shadows'],
  ]) {
    assert.equal(
      verifyProfileGovernance({ configYml, readmeMd, designMd: designMd.replace(from, to) }).ok,
      false,
      `${from} -> ${to}`,
    );
  }
});
