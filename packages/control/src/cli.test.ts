import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { docsRead, logsRead, tabsList, tabsOpen, tabsScreenshot, tabsSwitch } from '@cadflow/contracts/operations';
import { OperationError, Operations } from '@cadflow/runtime/operations';
import { main } from './cli.ts';
import { startControlServer, type ControlServer } from './server.ts';

const servers: ControlServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

const page = { id: 1, url: 'https://example.com/', title: 'Example Domain', active: true, loading: false, canGoBack: false, canGoForward: false };

async function cli(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  return { code, out: out.join(''), err: err.join('') };
}

async function running() {
  const userFolder = mkdtempSync(join(tmpdir(), 'cadflow-cli-'));
  const operations = new Operations();
  operations.handle(tabsList, () => ({ tabs: [page] }));
  operations.handle(tabsOpen, ({ url }) => ({ tab: { ...page, id: 2, url } }));
  operations.handle(tabsSwitch, () => {
    throw new OperationError('tab-not-found', 'No open tab has that id.');
  });
  operations.handle(tabsScreenshot, () => ({ png: Buffer.from('png').toString('base64'), width: 1, height: 1 }));
  operations.handle(logsRead, () => ({
    lines: [{ seq: 0, time: '2026-12-06T10:00:00.000Z', level: 'info' as const, source: 'cadflow', message: 'started' }],
    next: 0,
  }));
  operations.handle(docsRead, ({ file }) => ({ version: '0.1.0', file, text: `the text of ${file}\n` }));
  servers.push(await startControlServer({ operations, userFolder, log: () => {} }));
  return userFolder;
}

describe('the cadflow command line', () => {
  it('prints any answer as JSON', async () => {
    const folder = await running();
    const { code, out } = await cli('tabs', 'list', '--user-folder', folder, '--json');
    expect(code).toBe(0);
    expect(JSON.parse(out)).toEqual({ tabs: [page] });
  });

  it('prints answers for a person without --json', async () => {
    const folder = await running();
    expect((await cli('tabs', 'open', 'https://example.org', '--user-folder', folder)).out).toContain('https://example.org');
    expect((await cli('logs', '--user-folder', folder)).out).toBe('2026-12-06T10:00:00.000Z info cadflow: started\n');
  });

  it('exits with a failing code and the error when an operation fails', async () => {
    const folder = await running();
    const { code, err } = await cli('tabs', 'switch', '999', '--user-folder', folder, '--json');
    expect(code).toBe(1);
    expect(JSON.parse(err)).toEqual({ error: { code: 'tab-not-found', message: 'No open tab has that id.' } });
  });

  it('runs any operation by name', async () => {
    const folder = await running();
    const { out } = await cli('call', 'tabs.open', '{"url":"https://example.net"}', '--user-folder', folder, '--json');
    expect(JSON.parse(out).tab.url).toBe('https://example.net');
  });

  it("prints the running cadflow's docs as they are, and names a file it has not", async () => {
    const folder = await running();
    expect((await cli('docs', '--user-folder', folder)).out).toBe('the text of llms.txt\n');
    expect((await cli('docs', 'cadflow.d.ts', '--user-folder', folder)).out).toBe('the text of cadflow.d.ts\n');
    const wrong = await cli('docs', 'guide.md', '--user-folder', folder);
    expect([wrong.code, wrong.err]).toEqual([2, expect.stringContaining('llms.txt, cadflow.d.ts or manifest.schema.json')]);
  });

  it('writes a screenshot to the file asked for', async () => {
    const folder = await running();
    const file = join(folder, 'shot.png');
    expect((await cli('screenshot', '--out', file, '--user-folder', folder)).code).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe('png');
  });

  it('says when cadflow is not running on the folder', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'cadflow-cli-'));
    const { code, err } = await cli('tabs', 'list', '--user-folder', folder);
    expect(code).toBe(1);
    expect(err).toContain('cadflow launch');
  });

  it('explains how to use it when the command is wrong', async () => {
    const { code, err } = await cli('fly');
    expect(code).toBe(2);
    expect(err).toContain('Usage');
  });
});
