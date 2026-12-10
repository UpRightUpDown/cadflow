import { describe, expect, it } from 'vitest';
import { reservedIds } from '@cadflow/contracts/package';
import type { Commands } from '@cadflow/runtime/commands';
import { registerBrowserCommands, type Browser } from './browser-commands.ts';

describe('registerBrowserCommands', () => {
  it("names each command with a first word no package can take", () => {
    const ids: string[] = [];
    registerBrowserCommands({ register: (spec: { id: string }) => ids.push(spec.id) } as unknown as Commands, {} as Browser);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id) => !reservedIds.includes(id.split('.')[0]!))).toEqual([]);
  });
});
