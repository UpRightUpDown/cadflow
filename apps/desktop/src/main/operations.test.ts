import { describe, expect, it, vi } from 'vitest';
import { packagesTurnOff } from '@cadflow/contracts/package';
import { packagesChooseFolder, packagesDev } from '@cadflow/contracts/package-install';
import { commandsRun } from '@cadflow/contracts/shell';
import { Commands } from '@cadflow/runtime/commands';
import { OperationError, Operations } from '@cadflow/runtime/operations';
import { registerBrowserOperations } from './operations.ts';

// Pictures need Electron, which these tests never reach; loading the real one would fetch its binary.
vi.mock('electron', () => ({ nativeImage: {} }));

const outside = { access: 'full', via: 'outside' } as const;

// Whatever else the operations reach for while they register, which a test does not use.
const anything: unknown = new Proxy(() => anything, { get: (_target, key) => (key === 'then' ? undefined : anything) });

function setUp(more: Record<string, unknown> = {}) {
  const commands = new Commands();
  const operations = new Operations();
  registerBrowserOperations(operations, { commands, packages: { pages: {} }, programs: { subscribe: () => () => {} }, ...more } as unknown as Parameters<typeof registerBrowserOperations>[1]);
  return { commands, operations };
}

const working = process.platform === 'win32' ? 'C:\\work\\views' : '/work/views';
const views = { id: 'acme.views', name: 'Acme views', version: '1.0.0', developer: 'Acme', description: '', folder: working, on: false, state: 'off', commands: [], settings: [], functions: [], events: [], needs: [], outside: false, reaches: [], source: { type: 'folder', path: working } };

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

  it("refuses a program a command that needs more access than it has, as the command's operation would", async () => {
    const { commands, operations } = setUp();
    commands.register({ id: 'packages.turnOn', title: 'Turn a package on', access: 'full', run: () => {} });
    await expect(operations.call(commandsRun.name, { id: 'packages.turnOn', args: { id: 'acme.views' } }, { access: 'act', via: 'outside' })).rejects.toMatchObject({ code: 'not-allowed', message: 'packages.turnOn needs full access.' });
    await expect(operations.call(commandsRun.name, { id: 'packages.turnOn', args: { id: 'acme.views' } }, outside)).resolves.toEqual({});
  });

  it('turns a package off through its command, so outside control and the Packages screen run the same one', async () => {
    const { commands, operations } = setUp();
    const heard: unknown[] = [];
    commands.onFinished((event) => heard.push(event));
    commands.register({ id: 'packages.turnOff', title: 'Turn a package off', run: (args) => ({ package: { ...views, id: args.id } }) });
    expect(await operations.call(packagesTurnOff.name, { id: 'acme.views' }, { access: 'act', via: 'shell' })).toMatchObject({ package: { id: 'acme.views' } });
    expect(heard).toEqual([{ command: 'packages.turnOff', source: 'shell' }]);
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

  describe('packages.dev', () => {
    // A developer's folder, loaded or not, and the commands dev runs, which say what they were given.
    function developing(loaded: (typeof views)[] = []) {
      const ran: string[] = [];
      const app = setUp({
        packages: { pages: {}, list: () => loaded, log: async () => ({ entries: [], next: 41 }) },
        installs: { install: async (from: string) => (ran.push(`install ${from}`), { ...views, review: 'r1' }) },
      });
      for (const id of ['packages.reload', 'packages.turnOn', 'packages.agree']) {
        app.commands.register({ id, title: id, run: (args) => (ran.push(`${id} ${JSON.stringify(args)}`), { package: { ...views, on: true, state: 'on' } }) });
      }
      return { ...app, ran };
    }

    it('reads a package loaded from the folder again when it is on, and says where its log stood', async () => {
      const { operations, ran } = developing([{ ...views, on: true, state: 'on' }]);
      expect(await operations.call(packagesDev.name, { folder: working }, outside)).toMatchObject({ package: { id: 'acme.views', on: true }, logAfter: 41 });
      expect(ran).toEqual(['packages.reload {"id":"acme.views"}']);
    });

    it('turns on a package loaded from the folder that is off', async () => {
      const { operations, ran } = developing([views]);
      await operations.call(packagesDev.name, { folder: working }, outside);
      expect(ran).toEqual(['packages.turnOn {"id":"acme.views"}']);
    });

    it('installs and turns on a folder not loaded yet, whose log starts with it', async () => {
      const { operations, ran } = developing();
      expect(await operations.call(packagesDev.name, { folder: working }, outside)).toMatchObject({ package: { id: 'acme.views' }, logAfter: -1 });
      expect(ran).toEqual([`install ${working}`, 'packages.agree {"id":"acme.views","review":"r1"}']);
    });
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
