import { describe, expect, it, vi } from 'vitest';
import { packagesChooseFolder } from '@cadflow/contracts/package-install';
import { commandsRun } from '@cadflow/contracts/shell';
import { Commands } from '@cadflow/runtime/commands';
import { OperationError, Operations } from '@cadflow/runtime/operations';
import { registerBrowserOperations } from './operations.ts';

vi.mock('electron', () => ({ nativeImage: {} }));

const outside = { access: 'full', via: 'outside' } as const;

// Whatever else the operations reach for while they register, which a test does not use.
const anything: unknown = new Proxy(() => anything, { get: (_target, key) => (key === 'then' ? undefined : anything) });

function setUp() {
  const commands = new Commands();
  const operations = new Operations();
  registerBrowserOperations(operations, { commands, packages: { pages: {} }, programs: { subscribe: () => () => {} } } as unknown as Parameters<typeof registerBrowserOperations>[1]);
  return { commands, operations };
}

describe('registerBrowserOperations', () => {
  it("answers a command's own error as failed, with its message, not as a bug in cadflow", async () => {
    const { commands, operations } = setUp();
    commands.register({
      id: 'packages.addFolder',
      title: 'Add a package from a folder',
      run: () => {
        throw new OperationError('invalid', 'manifest.json, line 3: a comma is missing.');
      },
    });
    await expect(operations.call(commandsRun.name, { id: 'packages.addFolder' }, outside)).rejects.toMatchObject({ code: 'failed', message: 'manifest.json, line 3: a comma is missing.' });
  });

  it('answers only who stopped adding a folder, not what they answered', async () => {
    const { commands, operations } = setUp();
    commands.register({ id: 'packages.addFolder', title: 'Add a package from a folder', run: () => undefined });
    commands.setChain(async () => ({ value: { held: true }, stoppedBy: 'acme.guard' }));
    expect(await operations.call(packagesChooseFolder.name, {}, outside)).toEqual({ stoppedBy: 'acme.guard' });
  });

  it('keeps a refusal as a refusal, such as a command only the person may run', async () => {
    const { commands, operations } = setUp();
    commands.register({ id: 'outside.allow', title: 'Allow the change a program asked for', person: true, run: () => {} });
    await expect(operations.call(commandsRun.name, { id: 'outside.allow' }, outside)).rejects.toMatchObject({ code: 'not-allowed' });
    commands.register({
      id: 'acme.change',
      title: 'Change the model',
      run: () => {
        throw new OperationError('refused', 'The person refused the change.');
      },
    });
    await expect(operations.call(commandsRun.name, { id: 'acme.change' }, outside)).rejects.toMatchObject({ code: 'refused' });
  });
});

describe('window.screenshot', () => {
  it('shows no outside program the window while a GitHub sign-in code is on it', async () => {
    const operations = new Operations();
    const gh = { state: { cli: 'signed-out', code: '4A98-51BF' as string | null } };
    const shell = () => {
      throw new Error('took the picture');
    };
    registerBrowserOperations(operations, new Proxy({ shell, gh }, { get: (known, key) => (key in known ? known[key as keyof typeof known] : anything) }) as unknown as Parameters<typeof registerBrowserOperations>[1]);
    // The code signs gh in for the whole computer, as whoever enters it first.
    await expect(operations.call('window.screenshot', {}, { access: 'full', via: 'outside' })).rejects.toMatchObject({ code: 'code-on-screen' });
    gh.state = { cli: 'signed-out', code: null };
    await expect(operations.call('window.screenshot', {}, { access: 'full', via: 'outside' })).rejects.toMatchObject({ code: 'internal' });
  });

  it('keeps a picture from an outside program when the code showed while it was taken', async () => {
    const operations = new Operations();
    const gh = { state: { cli: 'signed-out', code: null as string | null } };
    const window = { isMinimized: () => false };
    const capture = async () => {
      gh.state = { cli: 'signed-out', code: '4A98-51BF' };
      throw new Error('drawn with the code on it');
    };
    registerBrowserOperations(operations, new Proxy({ shell: () => ({ window, capture }), gh }, { get: (known, key) => (key in known ? known[key as keyof typeof known] : anything) }) as unknown as Parameters<typeof registerBrowserOperations>[1]);
    await expect(operations.call('window.screenshot', {}, { access: 'full', via: 'outside' })).rejects.toMatchObject({ code: 'code-on-screen' });
  });
});
