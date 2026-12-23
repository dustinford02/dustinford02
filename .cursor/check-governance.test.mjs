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

test('handles flow sequences, column-0 block lists, duplicate exclude keys, nested exclude spoofing, and README globs', () => {
  const flowConfig =
    'exclude: [AGENTS.md, DESIGN.md, docs/CURSOR_AUTOMATION_PROMPT.md, docs/PROFILE_MAINTENANCE.md, docs/PROFILE_SOURCES.md]\n';
  assert.equal(verifyProfileGovernance({ configYml: flowConfig, readmeMd, designMd }).ok, true);

  const col0Config =
    'exclude:\n- AGENTS.md\n- DESIGN.md\n- docs/CURSOR_AUTOMATION_PROMPT.md\n- docs/PROFILE_MAINTENANCE.md\n- docs/PROFILE_SOURCES.md\n';
  assert.equal(verifyProfileGovernance({ configYml: col0Config, readmeMd, designMd }).ok, true);

  // Duplicate top-level exclude key must fail
  assert.equal(verifyProfileGovernance({ configYml: `${configYml}\nexclude: [README.md]\n`, readmeMd, designMd }).ok, false);

  // Nested plugin exclude must NOT satisfy top-level exclude
  const nestedConfig = `plugin:\n  exclude:\n    - AGENTS.md\n    - DESIGN.md\n    - docs/CURSOR_AUTOMATION_PROMPT.md\n    - docs/PROFILE_MAINTENANCE.md\n    - docs/PROFILE_SOURCES.md\n`;
  assert.equal(verifyProfileGovernance({ configYml: nestedConfig, readmeMd, designMd }).ok, false);

  // Path-normalized and wildcard README exclusions must fail
  for (const badEntry of ['README.md', './README.md', '/README.md', '"*.md"']) {
    const mutated = configYml.replace('  - AGENTS.md\n', `  - AGENTS.md\n  - ${badEntry}\n`);
    assert.equal(verifyProfileGovernance({ configYml: mutated, readmeMd, designMd }).ok, false, badEntry);
  }
});

test('detects privacy leaks, clearance terms, dollar variants, tracking pixels, and non-descriptive links', () => {
  for (const leak of [
    'Contact me at dustin@example.com',
    'Call (850) 555-0199 for details.',
    'Holds a DoD security clearance.',
    'Cleared at TS-SCI with CI polygraph.',
    'Delivered a $25MM program.',
    'Budget of $.5M and USD 12M.',
    '![](https://img.shields.io/badge/foo-bar-blue)',
    '![](https://api.visitorbadge.io/api/visitors)',
    '<script>alert(1)</script>',
    '<img src="https://tracker.example/p.gif" width="1" height="1" />',
    '[Click here for details](https://example.com)',
    '[click\nhere](https://example.com)',
  ]) {
    const res = verifyProfileGovernance({ configYml, readmeMd: `${readmeMd}\n${leak}\n`, designMd });
    assert.equal(res.ok, false, `Expected failure for: ${leak}`);
  }
});

test('enforces CommonMark heading order across ATX, Setext, CRLF, and fenced code blocks', () => {
  // Setext second H1 must fail
  const setextSecondH1 = `${readmeMd}\nSecond Title\n============\n`;
  assert.equal(verifyProfileGovernance({ configYml, readmeMd: setextSecondH1, designMd }).ok, false);

  // Premature H3 before H1 must fail
  const prematureH3 = `### Premature\n\n${readmeMd}`;
  assert.equal(verifyProfileGovernance({ configYml, readmeMd: prematureH3, designMd }).ok, false);

  // CRLF empty heading trick must not hide skipped H4
  const crlfSkip = '# Title\r\n\r\n##\r\n\r\n#### Skipped H4\r\n';
  assert.equal(verifyProfileGovernance({ configYml, readmeMd: crlfSkip, designMd }).ok, false);

  // Headings inside ~~~ and ```` fences must NOT trigger false extra-H1 errors
  const withFences = `${readmeMd}\n~~~bash\n# shell comment\n~~~\n\n\`\`\`\`markdown\n\`\`\`\n# fenced heading\n\`\`\`\n\`\`\`\`\n`;
  assert.equal(verifyProfileGovernance({ configYml, readmeMd: withFences, designMd }).ok, true);
});

test('verifies both Professional and Innovation Lab DESIGN.md tokens and shadow ban', () => {
  const mutatedLab = designMd.replace('#03050b', '#ffffff');
  assert.equal(verifyProfileGovernance({ configYml, readmeMd, designMd: mutatedLab }).ok, false);

  const mutatedShadow = designMd.replace('(`box-shadow` and `drop-shadow` disabled)', '(heavy shadows enabled)');
  assert.equal(verifyProfileGovernance({ configYml, readmeMd, designMd: mutatedShadow }).ok, false);
});
