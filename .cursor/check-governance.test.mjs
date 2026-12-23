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

test('rejects missing DESIGN.md exclude or accidentally excluded README.md', () => {
  const noDesignExclude = configYml.replace('  - DESIGN.md\n', '');
  const r1 = verifyProfileGovernance({ configYml: noDesignExclude, readmeMd, designMd });
  assert.equal(r1.ok, false);
  assert.match(r1.errors.join('\n'), /DESIGN\.md/);

  const excludesReadme = configYml.replace('  - AGENTS.md\n', '  - AGENTS.md\n  - README.md\n');
  const r2 = verifyProfileGovernance({ configYml: excludesReadme, readmeMd, designMd });
  assert.equal(r2.ok, false);
  assert.match(r2.errors.join('\n'), /README\.md/);
});

test('rejects email, clearance, dollar amounts, badge walls, and skipped heading levels in README.md', () => {
  for (const leak of [
    'Contact me at dustin@example.com',
    'Holds an active clearance for DoD work.',
    'Delivered a $25M program.',
    '![](https://img.shields.io/badge/foo-bar-blue)',
    '[click here](https://example.com)',
  ]) {
    const res = verifyProfileGovernance({ configYml, readmeMd: `${readmeMd}\n${leak}\n`, designMd });
    assert.equal(res.ok, false, `Expected failure for: ${leak}`);
  }

  const skippedHeading = `${readmeMd}\n#### Skipped H3\n`;
  const rSkip = verifyProfileGovernance({ configYml, readmeMd: skippedHeading, designMd });
  assert.equal(rSkip.ok, false);
  assert.match(rSkip.errors.join('\n'), /skips a heading level/);
});
