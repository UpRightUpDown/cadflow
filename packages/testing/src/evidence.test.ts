import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { beginScenario, endScenario, keepPicture, startProving, writeEvidence } from './evidence.ts';

it('notes every assert with its line, passed or failed, and the pictures, in evidence.md', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'cadflow-evidence-test-'));
  startProving(folder);
  beginScenario('demo');
  for (const theme of ['light', 'dark']) assert.equal(theme.length > 0, true);
  await assert.rejects(Promise.reject(new Error('turned off')), /turned off/);
  expect(() => assert.deepEqual({ shown: false }, { shown: true })).toThrow(/deep-equal/);
  const picture = join(folder, 'panel-dark.png');
  writeFileSync(picture, 'png');
  keepPicture(picture);
  endScenario(new Error('Expected values to be strictly deep-equal'));

  const evidence = readFileSync(writeEvidence(), 'utf8');
  expect(evidence).toContain('### Scenario `demo` failed');
  expect(evidence).toContain('> Expected values to be strictly deep-equal');
  expect(evidence).toContain("✓ <code>for (const theme of ['light', 'dark']) assert.equal(theme.length > 0, true);</code> evidence.test.ts:12 ×2");
  expect(evidence).toContain('✓ <code>assert.rejects(Promise.reject(new Error(\'turned off\')), /turned off/);</code> evidence.test.ts:13');
  expect(evidence).toMatch(/✗ failed: <code>expect\(\(\) => assert\.deepEqual.*<\/code> evidence\.test\.ts:14/);
  expect(evidence).toContain('<img src="demo-panel-dark.png"');
  expect(readFileSync(join(folder, 'demo-panel-dark.png'), 'utf8')).toBe('png');
});
