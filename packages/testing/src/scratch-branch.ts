import type { ControlClient } from '@cadflow/control/client';
import { onOnshape, waitFor, type Page } from './devtools.ts';

// A branch of the scratch document for each run, so runs that change it never meet.
//
// Each run makes a workspace from the scratch document's "Scenario start" version and deletes it
// when it quits. A workspace has the document's tabs by the same ids, so a run's addresses are the
// scratch document's with its own workspace in them. The workspace is made and deleted by the
// service Onshape's Versions and history panel uses, through the page.

/** The version every run branches from: the scratch document as a scenario expects to find it. */
const startVersion = 'Scenario start';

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

// Test tooling names this one Onshape service itself: making a branch is no command a person has,
// so the toolkit offers none. When Onshape renames it, makeBranch fails at a run's start and says so.
// oxlint-disable-next-line cadflow/onshape-only-in-toolkit
const services = 'window.btTs?.injector?.DocumentPropertyService';

// Runs `body` in the page with Onshape's document services as `p` and a `get` that waits on one of
// their answers. Arguments go in as JSON, never as code.
function withServices<T>(page: Page, body: string, given: Record<string, string>): Promise<T> {
  return page.read<T>(`(async (given) => {
    const p = ${services};
    const get = (o) => new Promise((resolve, reject) => o.subscribe({ next: resolve, error: (e) => { let why; try { why = JSON.stringify(e?.error ?? e?.status ?? e); } catch {} reject(new Error(String(why ?? e).slice(0, 300))); } }));
    ${body}
  })(${JSON.stringify(given)})`);
}

async function ready(page: Page): Promise<void> {
  await waitFor("Onshape's document services", () => page.read<boolean>(`!!${services}?.DocumentWorkspaceResource`));
}

/**
 * Makes a branch of the scratch document whose tab `url` names, for this run alone, from its
 * "Scenario start" version, and answers with its workspace id and that version's id.
 */
export function makeBranch(client: ControlClient, profile: string, url: string, name: string): Promise<{ workspace: string; version: string }> {
  const { document } = parseAddress(url);
  return onOnshape(client, profile, async (page) => {
    await ready(page);
    const made = await withServices<{ id?: string; version?: string; missing?: boolean }>(page, `
      const versions = await get(p.DocumentVersionResource.query({ documentId: given.document, offset: 0 }));
      const start = (versions.items ?? versions).filter((v) => v.name === given.version).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))).at(-1);
      if (!start) return { missing: true };
      const made = await get(p.DocumentWorkspaceResource.create({}, { documentId: given.document, versionId: start.id, name: given.name, description: '' }));
      return { id: made.id, version: start.id };
    `, { document, version: startVersion, name });
    if (made.missing) throw new Error(`The scratch document has no version named "${startVersion}" to branch from. Make one in Onshape from a workspace as scenarios expect to find it.`);
    if (!/^[0-9a-f]{24}$/.test(made.id ?? '')) throw new Error(`Onshape answered the new branch with no workspace id: ${JSON.stringify(made)}.`);
    return { workspace: made.id!, version: made.version! };
  }, url);
}

/** Deletes a branch makeBranch made. */
export function deleteBranch(client: ControlClient, profile: string, url: string, workspace: string): Promise<void> {
  const { document } = parseAddress(url);
  return onOnshape(client, profile, async (page) => {
    await ready(page);
    await withServices(page, 'await get(p.DocumentWorkspaceResource.delete({ documentId: given.document, workspaceId: given.workspace }));', { document, workspace });
  }, url);
}
