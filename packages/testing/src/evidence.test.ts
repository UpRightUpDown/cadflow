import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { beginScenario, endScenario, keepPicture, saw, startProving, writeEvidence } from './evidence.ts';

it('puts what each scenario saw, how it ended and its pictures in evidence.md', () => {
  const folder = mkdtempSync(join(tmpdir(), 'cadflow-evidence-test-'));
  startProving(folder);
  beginScenario('demo');
  saw('the panel showed in both themes');
  const picture = join(folder, 'panel-dark.png');
  writeFileSync(picture, 'png');
  keepPicture(picture);
  endScenario(new Error('Expected values to be strictly deep-equal'));

  const evidence = readFileSync(writeEvidence(), 'utf8');
  expect(evidence).toContain('### Scenario `demo` failed');
  expect(evidence).toContain('```\nExpected values to be strictly deep-equal\n```');
  expect(evidence).toContain('```\nthe panel showed in both themes\n```');
  expect(evidence).toContain('<img src="demo-panel-dark.png"');
  expect(readFileSync(join(folder, 'demo-panel-dark.png'), 'utf8')).toBe('png');
});
