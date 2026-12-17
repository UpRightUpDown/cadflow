import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { claimRun, ended } from './scratch-branch.ts';

const hour = 3_600_000;

it("deletes only the branches of this computer's runs that changed over an hour ago and whose process is gone", () => {
  const runs = mkdtempSync(join(tmpdir(), 'cadflow-runs-test-'));
  const now = Date.now();
  const run = (id: string, age: number, pid?: number) => {
    const folder = join(runs, `cadflow-scenario-${id}`);
    mkdirSync(folder);
    if (pid !== undefined) writeFileSync(join(folder, 'run.pid'), String(pid));
    utimesSync(folder, new Date(now - age), new Date(now - age));
    return { id, name: `scenario cadflow-scenario-${id}` };
  };
  // A process that has already ended.
  const gone = spawnSync(process.execPath, ['-e', '']).pid;

  const killed = run('killed', 2 * hour, gone);
  const older = run('older', 2 * hour);
  const living = run('living', 2 * hour, process.pid);
  const young = run('young', 10 * 60_000, gone);
  const elsewhere = { id: 'elsewhere', name: 'scenario cadflow-scenario-elsewhere' };
  const others = [
    { id: 'main', name: 'Main' },
    { id: 'research', name: 'research part-studio-changes' },
    { id: 'lookalike', name: 'scenario cadflow-scenario-killed copy' },
  ];

  expect(ended([killed, older, living, young, elsewhere, ...others], runs, now)).toEqual([killed, older]);
});

it('names this process in the run folder, so its branch is kept while it runs', () => {
  const runs = mkdtempSync(join(tmpdir(), 'cadflow-runs-test-'));
  const folder = join(runs, 'cadflow-scenario-mine');
  mkdirSync(folder);
  claimRun(folder);
  utimesSync(folder, new Date(0), new Date(0));

  expect(ended([{ id: 'mine', name: 'scenario cadflow-scenario-mine' }], runs)).toEqual([]);
});
