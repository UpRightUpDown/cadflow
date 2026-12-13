import { describe, expect, it } from 'vitest';
import { packagesTurnOff } from '@cadflow/contracts/package';
import { packagesChooseFolder } from '@cadflow/contracts/package-install';
import { commandsRun } from '@cadflow/contracts/shell';
import { Commands } from '@cadflow/runtime/commands';
import { OperationError, Operations } from '@cadflow/runtime/operations';
import { registerBrowserOperations } from './operations.ts';

const outside = { access: 'full', via: 'outside' } as const;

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
    const views = { id: 'acme.views', name: 'Acme views', version: '1.0.0', developer: 'Acme', description: '', folder: 'C:/packages/acme.views', on: false, state: 'off', commands: [], settings: [], functions: [], events: [], needs: [], outside: false, reaches: [], source: { type: 'folder', path: 'C:/packages/acme.views' } };
    commands.register({ id: 'packages.turnOff', title: 'Turn a package off', run: (args) => ({ package: { ...views, id: args.id } }) });
    expect(await operations.call(packagesTurnOff.name, { id: 'acme.views' }, { access: 'act', via: 'shell' })).toMatchObject({ package: { id: 'acme.views' } });
    expect(heard).toEqual([{ command: 'packages.turnOff', source: 'shell' }]);
  });

  it('keeps a refusal as a refusal, such as a command only the person may run', async () => {
    const { commands, operations } = setUp();
    commands.register({ id: 'outside.allow', title: 'Allow the change a program asked for', person: true, run: () => {} });
    await expect(operations.call(commandsRun.name, { id: 'outside.allow' }, outside)).rejects.toMatchObject({ code: 'not-allowed' });
  });
});
