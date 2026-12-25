import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { eventsRead } from '@cadflow/contracts/events';
import { tabsList } from '@cadflow/contracts/operations';
import { Connection, pair, readPort, type Closed } from './client.ts';
import { closeFakes, fakeCadflow, token } from './fake-cadflow.ts';

afterEach(closeFakes);

const tab = { id: 3, url: 'https://cad.onshape.com/documents/d', title: 'Bracket', active: false, loading: false, canGoBack: false, canGoForward: false };

describe('readPort', () => {
  it('reads the port from port.json, and nothing else from the user folder', () => {
    const folder = mkdtempSync(join(tmpdir(), 'cadflow-client-'));
    expect(readPort(folder)).toBeNull();
    writeFileSync(join(folder, 'port.json'), '{"port": 4321}');
    expect(readPort(folder)).toBe(4321);
    writeFileSync(join(folder, 'port.json'), '{"port": "4321"');
    expect(readPort(folder)).toBeNull();
  });
});

describe('pair', () => {
  it('asks with a name and access and answers the token the person gave', async () => {
    const cadflow = await fakeCadflow();
    expect(await pair(cadflow.port, { name: 'Inspection station', access: 'act', lasts: 'connection' })).toEqual({ token, access: 'act' });
    expect(cadflow.asked).toEqual([{ name: 'Inspection station', access: 'act', lasts: 'connection' }]);
  });

  it('says why when the person turns it away, and when nothing answers', async () => {
    let answer: unknown = { approved: false, reason: 'The person turned it away.' };
    const cadflow = await fakeCadflow({ pairs: () => answer });
    await expect(pair(cadflow.port, { name: 'Station', access: 'read' })).rejects.toMatchObject({ code: 'turned-away', message: 'The person turned it away.' });
    // A no of cadflow's own is only for now.
    answer = { approved: false, reason: 'Another program is already waiting to pair.', again: true };
    await expect(pair(cadflow.port, { name: 'Station', access: 'read' })).rejects.toMatchObject({ code: 'busy' });
    await cadflow.close();
    await expect(pair(cadflow.port, { name: 'Station', access: 'read' })).rejects.toMatchObject({ code: 'not-running' });
  });
});

describe('Connection', () => {
  it('calls an operation with the token in the upgrade only, and checks the answer', async () => {
    let answer: unknown = { tabs: [tab] };
    const cadflow = await fakeCadflow({ answer: () => ({ result: answer }) });
    const connection = await Connection.open(cadflow.port, token);
    expect(await connection.call(tabsList, {})).toEqual({ tabs: [tab] });
    expect(cadflow.headers.at(-1)?.authorization).toBe(`Bearer ${token}`);
    answer = { tabs: [{ id: 'three' }] };
    await expect(connection.call(tabsList, {})).rejects.toMatchObject({ code: 'invalid-answer' });
    await connection.close();
  });

  it("gives cadflow's own error code with the fields it names, and refuses a token cadflow does not know", async () => {
    const fields = [{ path: 'lengths.2', message: 'Expected number, received string' }];
    const cadflow = await fakeCadflow({ answer: (method) => (method === 'tabs.list' ? { error: 'not-allowed' } : { error: 'invalid-args', fields }) });
    const connection = await Connection.open(cadflow.port, token);
    await expect(connection.call(tabsList, {})).rejects.toMatchObject({ code: 'not-allowed', message: 'It failed: not-allowed', fields: [] });
    await expect(connection.call(eventsRead, {})).rejects.toMatchObject({ code: 'invalid-args', fields });
    await connection.close();
    await expect(Connection.open(cadflow.port, 'x'.repeat(43))).rejects.toMatchObject({ code: 'refused' });
  });

  it('tells cadflow quitting from losing contact, and never takes a lost answer for one', async () => {
    const cadflow = await fakeCadflow({ answer: () => 'never' });
    const quitting = await Connection.open(cadflow.port, token);
    const waiting = quitting.call(tabsList, {});
    cadflow.quit();
    await expect(waiting).rejects.toMatchObject({ code: 'lost' });
    expect(await quitting.closed).toBe<Closed>('cadflow-closed');
    await expect(quitting.call(tabsList, {})).rejects.toMatchObject({ code: 'closed' });

    const cut = await Connection.open(cadflow.port, token);
    const lost = cut.call(tabsList, {});
    cadflow.cut();
    await expect(lost).rejects.toMatchObject({ code: 'lost' });
    expect(await cut.closed).toBe<Closed>('lost');

    const mine = await Connection.open(cadflow.port, token);
    expect(await mine.close()).toBe<Closed>('closed-here');
  });
});
