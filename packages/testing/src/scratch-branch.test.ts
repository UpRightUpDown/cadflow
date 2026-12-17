import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { claimRun, ended } from './scratch-branch.ts';

it("deletes only the branches of this computer's runs whose process is gone", () => {
  const runs = mkdtempSync(join(tmpdir(), 'cadflow-runs-test-'));
  const run = (id: string, pid?: string) => {
    const folder = join(runs, `cadflow-scenario-${id}`);
    mkdirSync(folder);
    if (pid !== undefined) writeFileSync(join(folder, 'run.pid'), pid);
    return { id, name: `scenario cadflow-scenario-${id}` };
  };
  // A process that has already ended.
  const gone = String(spawnSync(process.execPath, ['-e', '']).pid);

  const killed = run('killed', gone);
  const living = run('living', String(process.pid));
  const unnamed = run('unnamed');
  const garbled = run('garbled', 'not a process');
  const elsewhere = { id: 'elsewhere', name: 'scenario cadflow-scenario-elsewhere' };
  const others = [
    { id: 'main', name: 'Main' },
    { id: 'research', name: 'research part-studio-changes' },
    { id: 'lookalike', name: 'scenario cadflow-scenario-killed copy' },
  ];

  expect(ended([killed, living, unnamed, garbled, elsewhere, ...others], runs)).toEqual([killed]);
});

it('names this process in the run folder, so its branch is kept while it runs', () => {
  const runs = mkdtempSync(join(tmpdir(), 'cadflow-runs-test-'));
  mkdirSync(join(runs, 'cadflow-scenario-mine'));
  claimRun(join(runs, 'cadflow-scenario-mine'));

  expect(ended([{ id: 'mine', name: 'scenario cadflow-scenario-mine' }], runs)).toEqual([]);
});
