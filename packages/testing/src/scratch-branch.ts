import { tabsClose, tabsList, tabsOpen } from '@cadflow/contracts/operations';
import { functionsCall, toolkitChecks } from '@cadflow/contracts/package';
import type { ControlClient } from '@cadflow/control/client';
import { poll } from './poll.ts';

// A branch of the scratch document for each run, so runs that change it never meet.
//
// Each run makes a workspace from the scratch document's "Scenario start" version and deletes it
// when it quits, with the toolkit's document.branch and document.deleteWorkspace through outside
// control. A workspace has the document's tabs by the same ids, so a run's addresses are the
// scratch document's with its own workspace in them.

/**
 * The id of the scratch document's "Scenario start" version, which every run branches from. It
 * holds Part Studio 1 with Sketch 1, Sketch 2, Extrude 1 (Part 1) and the input List_cadflowSize
 * (Default, Large); an empty Assembly 1; Part Studio 2 with the inputs Length (Short, Long),
 * Width, Hollow and Mark and a block; and Part Studio 3 with Derived 1, which takes Part Studio
 * 2's parts at Short as Onshape's Derived dialog makes it. Versions cannot change: when scenarios
 * need more, make a new version and put its id here.
 */
export const startVersion = '90bf96ee021d7c07af56cfdb';

const address = /^https:\/\/cad\.onshape\.com\/documents\/([0-9a-f]{24})\/w\/([0-9a-f]{24})\/e\/([0-9a-f]{24})$/;

/** The document, workspace and tab in an Onshape address, or an error naming what it should be. */
export function parseAddress(url: string): { document: string; workspace: string; element: string } {
  const found = address.exec(url);
  if (!found) throw new Error(`${url} is not the address of a tab in a workspace: https://cad.onshape.com/documents/<document>/w/<workspace>/e/<tab>.`);
  return { document: found[1]!, workspace: found[2]!, element: found[3]! };
}

/** The same tab in another workspace. */
export function inWorkspace(url: string, workspace: string): string {
  const { document, element } = parseAddress(url);
  return `https://cad.onshape.com/documents/${document}/w/${workspace}/e/${element}`;
}

// Calls a toolkit function in a tab of its own on `url`, once the toolkit has tested that tab, and
// closes the tab. A piece the function needs that is off answers not-available with its name; a
// piece it does not need cannot hold it up.
async function inTab(client: ControlClient, url: string, id: string, args: Record<string, string>): Promise<unknown> {
  const { tab } = await client.call(tabsOpen, { url });
  try {
    // Until the tab has a page, toolkit.checks answers not-available, which poll counts as not yet.
    // The limit outlasts the toolkit's own wait for Onshape and its pieces, so a piece that is off is named.
    await poll(`the toolkit to test the tab for ${id}`, async () => (await client.call(toolkitChecks, { id: tab.id })).tested, 75_000);
    const answer = await client.call(functionsCall, { id, args, tab: tab.id });
    if (answer.error) throw new Error(`${id} on the scratch document failed with ${answer.error.code}: ${answer.error.message}`);
    return answer.result;
  } finally {
    // A tab that will not close must not hide what the call answered.
    await client.call(tabsClose, { id: tab.id }).catch(() => undefined);
  }
}

/** Makes a branch of the scratch document whose tab `url` names, for this run alone, and answers its workspace id. */
export async function makeBranch(client: ControlClient, url: string, name: string): Promise<string> {
  return ((await inTab(client, url, 'cadflow.document.branch', { version: startVersion, name })) as { workspaceId: string }).workspaceId;
}

/**
 * Deletes a branch makeBranch made, from the workspace `url` names, by its id or by the name it was
 * made with. cadflow deletes no workspace a tab has open, so the run's tabs on it close first: by
 * name, only the tab that made it can have it open, and that tab closes itself.
 */
export async function deleteBranch(client: ControlClient, url: string, workspace: string): Promise<void> {
  for (const tab of (await client.call(tabsList, {})).tabs) {
    if (tab.url.includes(`/w/${workspace}/`)) await client.call(tabsClose, { id: tab.id });
  }
  await inTab(client, url, 'cadflow.document.deleteWorkspace', { workspace });
}
