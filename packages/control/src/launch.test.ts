import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { tabsList } from '@cadflow/contracts/operations';
import { Operations } from '@cadflow/runtime/operations';
import { childEnv, launch, profileFor } from './launch.ts';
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

  it('passes extra arguments to the app, and asks it to keep drawing while covered', async () => {
    const userFolder = mkdtempSync(join(tmpdir(), 'cadflow-launch-'));
    // Stands in for the app: notes its arguments and exits before it answers.
    const app = join(userFolder, 'app.js');
    writeFileSync(app, `require('node:fs').writeFileSync(${JSON.stringify(join(userFolder, 'args.json'))}, JSON.stringify(process.argv.slice(2)))`);
    await expect(launch({ userFolder, detached: false, args: [app, '--remote-debugging-port=0'], env: { CADFLOW_APP: process.execPath } })).rejects.toThrow(
      /exited/,
    );
    expect(JSON.parse(readFileSync(join(userFolder, 'args.json'), 'utf8'))).toEqual([
      '--remote-debugging-port=0',
      '--disable-features=CalculateNativeWinOcclusion',
    ]);
  });

  it('waits for the cadflow another program is starting when its own start gives way to it', async () => {
    const userFolder = mkdtempSync(join(tmpdir(), 'cadflow-launch-'));
    // Stands in for an app that finds another holding the user folder: it notes its arguments and ends well.
    const app = join(userFolder, 'app.js');
    writeFileSync(app, `require('node:fs').writeFileSync(${JSON.stringify(join(userFolder, 'args.json'))}, JSON.stringify(process.argv.slice(2)))`);
    const launching = launch({ userFolder, detached: false, background: true, args: [app], env: { CADFLOW_APP: process.execPath } });
    await vi.waitFor(() => expect(readFileSync(join(userFolder, 'args.json'), 'utf8')).toContain('--in-background'), 10_000);
    servers.push(await startControlServer({ operations: new Operations(), userFolder, log: () => {} }));
    const { client } = await launching;
    await client.close();
  });

  it('gives a user folder named with a trailing dot its own profile, not the default one', () => {
    const root = mkdtempSync(join(tmpdir(), 'cadflow-launch-'));
    expect(profileFor(join(root, 'cadflow.'), join(root, 'cadflow'))).toBeDefined();
    expect(profileFor(join(root, 'cadflow'), join(root, 'cadflow'))).toBeUndefined();
  });

  it('keeps a run from source off screen unless asked to show it', () => {
    expect(childEnv({}, { userFolder: 'u' }).CADFLOW_TEST_RUN).toBe('{"hidden":true}');
    expect(childEnv({ CADFLOW_TEST_RUN: '{"hidden":true}' }, { userFolder: 'u', show: true }).CADFLOW_TEST_RUN).toBeUndefined();
  });

  it('shows an installed cadflow as a person started it', () => {
    expect(childEnv({ CADFLOW_APP: 'cadflow.exe' }, { userFolder: 'u' }).CADFLOW_TEST_RUN).toBeUndefined();
  });

  it('keeps what the caller asked of a test run, and refuses what does not fit before the app starts', () => {
    expect(JSON.parse(childEnv({ CADFLOW_TEST_RUN: '{"theme":"light"}' }, { userFolder: 'u' }).CADFLOW_TEST_RUN ?? '')).toEqual({
      theme: 'light',
      hidden: true,
    });
    expect(() => childEnv({ CADFLOW_TEST_RUN: '{"theme":"blue"}' }, { userFolder: 'u' })).toThrow('CADFLOW_TEST_RUN does not fit');
  });

  it('gives the app what a test run asks for in one variable', () => {
    expect(
      JSON.parse(
        childEnv({ CADFLOW_APP: 'cadflow.exe' }, { userFolder: 'u', test: { github: 'http://127.0.0.1:4000/', theme: 'dark' } }).CADFLOW_TEST_RUN ?? '',
      ),
    ).toEqual({ github: 'http://127.0.0.1:4000/', theme: 'dark' });
  });
});
