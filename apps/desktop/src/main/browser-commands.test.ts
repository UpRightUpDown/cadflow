import { describe, expect, it } from 'vitest';
import { reservedIds } from '@cadflow/contracts/package';
import { Commands } from '@cadflow/runtime/commands';
import { registerBrowserCommands, type Browser } from './browser-commands.ts';

describe('registerBrowserCommands', () => {
  it("names each command with a first word no package can take", () => {
    const ids: string[] = [];
    registerBrowserCommands({ register: (spec: { id: string }) => ids.push(spec.id) } as unknown as Commands, {} as Browser);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id) => !reservedIds.includes(id.split('.')[0]!))).toEqual([]);
  });

  it('forgets the saved Onshape login, and is offered only while one is saved', async () => {
    const commands = new Commands();
    let saved = true;
    registerBrowserCommands(commands, { signBackIn: { get saved() { return saved; }, forget: () => (saved = false) } } as unknown as Browser);
    expect(commands.available('app.forgetOnshapeLogin')).toBe(true);
    await commands.run('app.forgetOnshapeLogin', { source: 'shell' });
    expect(saved).toBe(false);
    expect(commands.available('app.forgetOnshapeLogin')).toBe(false);
  });
});
