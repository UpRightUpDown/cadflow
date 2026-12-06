import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { tabsList } from '@cadflow/contracts/operations';
import { Operations } from '@cadflow/runtime/operations';
import { launch, profileFor } from './launch.ts';
import { startControlServer, type ControlServer } from './server.ts';

const servers: ControlServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

describe('launch', () => {
  it('uses the cadflow already serving the folder, however slowly it answers', async () => {
    const userFolder = mkdtempSync(join(tmpdir(), 'cadflow-launch-'));
    const operations = new Operations();
    let answer: (() => void) | undefined;
    operations.handle(tabsList, () => new Promise((resolve) => (answer = () => resolve({ tabs: [] }))));
    servers.push(await startControlServer({ operations, userFolder, log: () => {} }));

    const launched = await launch({ userFolder, detached: true, env: { CADFLOW_APP: 'not-to-be-started' } });
    expect(launched.child).toBeNull();
    expect(existsSync(join(userFolder, 'control.json'))).toBe(true);
    answer?.();
    await launched.client.close();
  });

  it('gives a user folder named with a trailing dot its own profile, not the default one', () => {
    const root = mkdtempSync(join(tmpdir(), 'cadflow-launch-'));
    expect(profileFor(join(root, 'cadflow.'), join(root, 'cadflow'))).toBeDefined();
    expect(profileFor(join(root, 'cadflow'), join(root, 'cadflow'))).toBeUndefined();
  });
});
