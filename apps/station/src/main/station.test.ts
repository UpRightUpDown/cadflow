import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeFakes, fakeCadflow, type Answer } from '@cadflow/client/fake-cadflow';
import type { CommandDescription } from '@cadflow/contracts/shell';
import { Station } from './station.ts';

const short: CommandDescription = {
  id: 'acme.edges.short',
  title: 'Find short edges',
  keys: [],
  available: true,
  package: { id: 'acme.edges', name: 'Acme edges', version: '1.0.0', state: 'on', reaches: [] },
  places: ['app'],
  access: 'act',
  person: false,
  chained: true,
};

const stations: Station[] = [];
afterEach(async () => {
  await Promise.all(stations.splice(0).map((station) => station.close()));
  await closeFakes();
});

// Waits for the station to reach a state, and says which and what it saw instead when it does not.
const until = (what: string, check: () => boolean) =>
  vi.waitFor(
    () => {
      if (!check()) throw new Error(`Waiting for ${what}. ${JSON.stringify(stations.at(-1)?.state)}`);
    },
    { timeout: 10_000 },
  );

// A cadflow with one app-place tool, where a run starts and then never finishes, or never answers
// runs.start at all, so contact can end while it is going.
async function withRunGoing(start: 'running' | 'never' | ReturnType<Answer>, get: ReturnType<Answer> = 'never') {
  const starts: unknown[] = [];
  const answer: Answer = (method, params) => {
    switch (method) {
      case 'runs.list':
        return { result: { start: 'start-1', runs: [] } };
      case 'events.read':
        return (params as { wait?: boolean }).wait ? 'never' : { result: { events: [], next: 0 } };
      case 'tabs.list':
        return { result: { tabs: [] } };
      case 'commands.list':
        return { result: { commands: [{ id: short.id, title: short.title, keys: [], available: true, package: 'acme.edges' }] } };
      case 'commands.describe':
        return { result: { command: short } };
      case 'runs.start':
        starts.push(params);
        if (start === 'running') return { result: { run: { id: 'run-1', command: short.id, status: 'running', started: '2026-12-16T00:00:00Z' }, joined: false } };
        return start;
      case 'runs.get':
        return get;
      default:
        return 'never';
    }
  };
  const cadflow = await fakeCadflow({ answer });
  const folder = mkdtempSync(join(tmpdir(), 'cadflow-station-test-'));
  writeFileSync(join(folder, 'port.json'), JSON.stringify({ port: cadflow.port }));
  const station = new Station(folder);
  stations.push(station);
  const ready = async () => {
    await station.request({ type: 'pair' });
    await until('the tabs', () => station.state.tabs !== null);
    await station.request({ type: 'target', target: 'cadflow' });
    await station.request({ type: 'tool', id: short.id });
  };
  await ready();
  return { cadflow, station, starts, ready };
}

describe('Station', () => {
  it.each(['running', 'never'] as const)('says it lost a run that was going when contact ended, and never runs it again (runs.start answering: %s)', async (start) => {
    const { cadflow, station, starts, ready } = await withRunGoing(start);
    void station.request({ type: 'run', tool: short.id, target: 'cadflow', args: { lengths: [1] } });
    await until('the run to start', () => starts.length === 1 && station.state.run?.status === (start === 'never' ? 'starting' : 'running'));
    expect(starts[0]).toEqual({ id: short.id, args: { lengths: [1] }, requestId: expect.any(String), start: 'start-1' });

    cadflow.cut();
    await until('the station to see contact end', () => station.state.contact.kind === 'ready');
    expect(station.state.run?.status).toBe('unknown');
    expect(station.state.target).toBeNull();

    // Pairing again neither runs it again nor forgets that its outcome is unknown.
    await ready();
    expect(starts).toHaveLength(1);
    expect(station.state.run?.status).toBe('unknown');
  });

  it('says it does not know how a run ended when following it fails, never that it did not run', async () => {
    const { station, starts } = await withRunGoing('running', { error: 'internal' });
    await station.request({ type: 'run', tool: short.id, target: 'cadflow', args: { lengths: [1] } });
    await until('the run to be lost', () => station.state.run?.status === 'unknown');
    expect(starts).toHaveLength(1);
    expect(station.state.run?.error?.code).toBe('internal');
  });

  // Only a refusal says it did not run: a fault inside cadflow, or an answer the station cannot
  // read, may come after the run began.
  it.each([
    [{ error: 'too-many-runs' }, 'not-run'],
    [{ error: 'invalid-args' }, 'not-run'],
    [{ error: 'internal' }, 'unknown'],
    [{ result: { run: { id: 'run-1' } } }, 'unknown'],
  ] as const)('shows runs.start answering %j as %s', async (answer, status) => {
    const { station, starts } = await withRunGoing(answer);
    await station.request({ type: 'run', tool: short.id, target: 'cadflow', args: {} });
    await until(`the run to be ${status}`, () => station.state.run?.status === status);
    expect(starts).toHaveLength(1);
  });

  it('runs nothing when the tool or target asked for is no longer the chosen one', async () => {
    const { station, starts } = await withRunGoing('running');
    await station.request({ type: 'run', tool: 'acme.edges.other', target: 'cadflow', args: {} });
    await station.request({ type: 'run', tool: short.id, target: 3, args: {} });
    expect(starts).toEqual([]);
    expect(station.state.note).toMatch(/nothing ran/);
  });
});
