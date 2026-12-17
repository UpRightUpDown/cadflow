import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tabsClose, tabsList, tabsOpen } from '@cadflow/contracts/operations';
import { functionsCall } from '@cadflow/contracts/package';
import type { ControlClient } from '@cadflow/control/client';
import { workspaceIdOf } from '@cadflow/toolkit/onshape-address';

// A branch of the scratch document for each run, so runs that change it never meet.
//
// Each run makes a workspace from the scratch document's "Scenario start" version and deletes it
// when it quits, with the toolkit's document.branch and document.deleteWorkspace through outside
// control. A workspace has the document's tabs by the same ids, so a run's addresses are the
// scratch document's with its own workspace in them. A run that is killed cannot delete its
// branch, so each run first deletes the branches of runs that have ended.

/**
 * The id of the scratch document's "Scenario start" version, which every run branches from. It
 * holds Part Studio 1 with Sketch 1, Sketch 2, Extrude 1 (Part 1) and the input List_cadflowSize
 * (Default, Large); an empty Assembly 1; Part Studio 2 with the inputs Length (Short, Long),
 * Width, Hollow and Mark and a block; and Part Studio 3 with Derived 1, which takes Part Studio
 * 2's parts at Short as Onshape's Derived dialog makes it. Versions cannot change: when scenarios
 * need more, make a new version and put its id here.
 */
export const startVersion = '90bf96ee021d7c07af56cfdb';

type Call = (id: string, args?: Record<string, string>) => Promise<unknown>;

// Calls toolkit functions in a tab of its own on `url`, and closes the tab. Each call waits for
// Onshape to open the document there, and throws the toolkit's error with its code.
async function inTab<T>(client: ControlClient, url: string, use: (call: Call) => Promise<T>): Promise<T> {
  const { tab } = await client.call(tabsOpen, { url });
  try {
    return await use(async (id, args = {}) => {
      const answer = await client.call(functionsCall, { id, args, tab: tab.id });
      if (answer.error) throw Object.assign(new Error(`${id} on the scratch document failed with ${answer.error.code}: ${answer.error.message}`), { code: answer.error.code });
      return answer.result;
    });
  } finally {
    // A tab that will not close must not hide what the calls answered.
    await client.call(tabsClose, { id: tab.id }).catch(() => undefined);
  }
}

// The file in a run's folder that names the process running it.
const runProcess = 'run.pid';

/** Names this process as the one running `run`, so no other run deletes its branch while it lives. */
export function claimRun(run: string): void {
  writeFileSync(join(run, runProcess), String(process.pid));
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Another person's process can be there and still refuse the signal.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/**
 * The branches among `workspaces` whose run has ended: named for a run folder in `runs` that
 * changed over an hour ago, with no live process named in it. A branch whose folder is not on this
 * computer may be another computer's run, and is left alone.
 */
export function ended(workspaces: { id: string; name: string }[], runs = tmpdir(), now = Date.now()): { id: string; name: string }[] {
  return workspaces.filter(({ name }) => {
    const run = /^scenario (cadflow-scenario-[A-Za-z0-9]+)$/.exec(name)?.[1];
    if (!run) return false;
    const folder = statSync(join(runs, run), { throwIfNoEntry: false });
    if (!folder || now - folder.mtimeMs < 3_600_000) return false;
    const pidFile = join(runs, run, runProcess);
    const pid = existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : NaN;
    return !(Number.isInteger(pid) && pid > 0 && alive(pid));
  });
}

/**
 * Makes a branch of the scratch document whose tab `url` names, for this run alone, and answers its
 * workspace id. It first deletes the branches of runs that have ended, and says which.
 */
export async function makeBranch(client: ControlClient, url: string, name: string): Promise<string> {
  return inTab(client, url, async (call) => {
    for (const left of ended((await call('cadflow.document.workspaces')) as { id: string; name: string }[])) {
      await call('cadflow.document.deleteWorkspace', { workspace: left.id }).then(
        () => console.log(`  deleted the branch ${left.name}, left by a run that ended`),
        // Another run may have deleted it first.
        (error: Error & { code?: string }) => error.code === 'not-found' || console.error(`  the scratch document keeps the branch ${left.name}, left by a run that ended: ${error.message}`),
      );
    }
    return ((await call('cadflow.document.branch', { version: startVersion, name })) as { workspaceId: string }).workspaceId;
  });
}

/**
 * Deletes a branch makeBranch made, from the workspace `url` names, by its id or by the name it was
 * made with. cadflow deletes no workspace a tab has open, so the run's tabs on it close first: by
 * name, only the tab that made it can have it open, and that tab closes itself.
 */
export async function deleteBranch(client: ControlClient, url: string, workspace: string): Promise<void> {
  for (const tab of (await client.call(tabsList, {})).tabs) {
    if (workspaceIdOf(tab.url) === workspace) await client.call(tabsClose, { id: tab.id });
  }
  await inTab(client, url, (call) => call('cadflow.document.deleteWorkspace', { workspace }));
}
