import { describe, expect, it } from 'vitest';
import { reservedIds } from '@cadflow/contracts/package';
import { Commands } from '@cadflow/runtime/commands';
import { OperationError } from '@cadflow/runtime/operations';
import { registerBrowserCommands, sayFailure, type Browser } from './browser-commands.ts';

describe('sayFailure', () => {
  it("shows a command's failure once, as the one quiet message", () => {
    const said: string[] = [];
    const pages = { notice: null as { text: string } | null, say: (text: string) => void said.push(text) };
    sayFailure(pages, new OperationError('failed', 'Signing in to GitHub did not finish.'));
    pages.notice = { text: 'Signing in to GitHub did not finish.' };
    sayFailure(pages, new OperationError('failed', 'Signing in to GitHub did not finish.'));
    sayFailure(pages, new OperationError('not-available', 'That tab has already closed.'));
    expect(said).toEqual(['Signing in to GitHub did not finish.']);
  });
});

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

  it('signs in to GitHub on the Packages screen, and is offered only while the GitHub CLI is signed out', async () => {
    const commands = new Commands();
    let screen: string | null = null;
    const gh = { state: { cli: 'signed-out', code: null } as { cli: string }, signIn: async () => void (gh.state = { cli: 'signed-in' }) };
    registerBrowserCommands(commands, { gh, shell: () => ({ setScreen: (s: string) => (screen = s) }) } as unknown as Browser);
    expect(commands.available('packages.signInToGitHub')).toBe(true);
    await commands.run('packages.signInToGitHub', { source: 'shell' });
    expect(screen).toBe('packages');
    expect(commands.available('packages.signInToGitHub')).toBe(false);
    gh.state = { cli: 'missing' };
    expect(commands.available('packages.signInToGitHub')).toBe(false);
  });
});
