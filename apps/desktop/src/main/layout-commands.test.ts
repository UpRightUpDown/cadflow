import { describe, expect, it } from 'vitest';
import { layoutAction, type Layout, type LayoutAction, type LayoutNode } from '@cadflow/contracts/layout';
import { Commands } from '@cadflow/runtime/commands';
import { registerBrowserCommands, sayFailures, type Browser } from './browser-commands.ts';
import { registerLayoutCommands } from './layout-commands.ts';

const pane = (id: number, tabs: number[], active = tabs[0]!): LayoutNode => ({ kind: 'pane', id, tabs, active });
const split = (id: number, first: LayoutNode, second: LayoutNode): LayoutNode => ({ kind: 'split', id, axis: 'x', ratio: 0.5, first, second });

// Space 1 holds tabs 1 and 2 stacked in pane 10, beside tab 3 alone in pane 11; space 2 is empty.
const twoPanes = (): Layout => ({
  spaces: [
    { id: 1, name: 'Robot', root: split(12, pane(10, [1, 2], 2), pane(11, [3])), focus: 10, zoom: null },
    { id: 2, name: 'Empty', root: null, focus: null, zoom: null },
  ],
  current: 1,
  sidebar: true,
});

// The tabs as the window keeps them, which record what the commands ask of them. Each new tab joins
// the focused pane, as the window puts one opened in the background.
function setUp(layout: Layout = twoPanes(), more: { hidden?: boolean; shellKeyboard?: boolean } = {}) {
  const commands = new Commands();
  const did: (LayoutAction | string)[] = [];
  let next = 4;
  const tabs = {
    layout,
    get layoutState() {
      return tabs.layout;
    },
    get focusedId(): number | null {
      return tabs.layout.current === 1 ? 2 : null;
    },
    close: async (id: number) => void did.push(`close ${id}`),
    arrange: (action: LayoutAction) => {
      did.push(action);
      // A zoom is the one action whose result a command reads.
      if (action.type === 'zoom')
        tabs.layout = {
          ...tabs.layout,
          spaces: tabs.layout.spaces.map((space) => (space.id === tabs.layout.current ? { ...space, zoom: space.focus } : space)),
        };
    },
    activeContents: () => ({ focus: () => void did.push('focus page') }),
    open: async (url: string, options: { background?: boolean }) => {
      did.push(`open ${url}${options.background ? ' in the background' : ''}`);
      return { id: next++ };
    },
    switch: (id: number) => void did.push(`switch ${id}`),
    list: () => [1, 2, 3].map((id) => ({ id, active: id === 2 })),
    move: (id: number, index: number) => void did.push(`move ${id} to ${index}`),
    step: (by: number) => void did.push(`step ${by}`),
  };
  const shell = {
    tabs,
    hidden: more.hidden ?? false,
    focusAddress: () => void did.push('focus address'),
    renameSpace: () => void did.push('name box'),
    window: { webContents: { isFocused: () => more.shellKeyboard ?? false } },
  };
  const settings = { get: (id: string) => (id === 'tabs.home' ? 'https://cad.onshape.com/documents' : undefined) };
  registerBrowserCommands(commands, { shell: () => shell, settings } as unknown as Browser);
  const run = async (id: string, args: Record<string, unknown> = {}, source: 'key' | 'outside' = 'key') =>
    (await commands.run(id, { args: args as never, source })).value;
  return { commands, tabs, did, run };
}

// A package's handler holds every command until it is let go, as a slow one would.
function held() {
  const app = setUp();
  let release: (() => void) | undefined;
  app.commands.setChain(async (event, final) => {
    await new Promise<void>((resolve) => (release = resolve));
    return { value: await final(event) };
  });
  return { ...app, release: () => release!() };
}

const types = layoutAction.options.map((option) => option.shape.type.value);

describe('layout commands', () => {
  it('explains a rejected drop even though the command takes arguments', async () => {
    const { commands } = setUp();
    const said: string[] = [];
    sayFailures(commands, { log: () => {}, warn: (text) => said.push(text) });
    await expect(commands.run('layout.dock', { args: { tab: 1 }, source: 'shell' })).rejects.toMatchObject({ code: 'invalid-args' });
    expect(said).toEqual([expect.stringContaining('needs')]);
  });

  it('names a command for every layout action, layout. and its type', () => {
    const { commands } = setUp();
    for (const type of types) expect(commands.has(`layout.${type}`)).toBe(true);
  });

  it('runs an action from a key or the palette, and answers the layout after it', async () => {
    const { did, run, tabs } = setUp();
    for (const type of ['create', 'nextSpace', 'previousSpace', 'sidebar', 'merge', 'nextPane', 'previousPane', 'zoom', 'reset', 'balance'] as const) {
      expect(await run(`layout.${type}`)).toBe(tabs.layout);
    }
    expect(did).toEqual(
      ['create', 'nextSpace', 'previousSpace', 'sidebar', 'merge', 'nextPane', 'previousPane', 'zoom', 'reset', 'balance'].map((type) => ({ type })),
    );
  });

  it("gives the keyboard to the zoomed pane's page when the shell had it, since the sidebar goes", async () => {
    const fromShell = setUp(twoPanes(), { shellKeyboard: true });
    await fromShell.run('layout.zoom');
    expect(fromShell.did).toEqual([{ type: 'zoom' }, 'focus page']);
    const fromPage = setUp();
    await fromPage.run('layout.zoom');
    expect(fromPage.did).toEqual([{ type: 'zoom' }]);
  });

  it('takes what an outside program gives it, and refuses what does not fit rather than ignore it', async () => {
    const { did, run } = setUp();
    await run('layout.dock', { tab: 3, target: 10, edge: 'center' }, 'outside');
    await run('layout.resize', { split: 12, ratio: 0.3 }, 'outside');
    await run('layout.create', { name: 'Drawings' }, 'outside');
    expect(did).toEqual([
      { type: 'dock', tab: 3, target: 10, edge: 'center' },
      { type: 'resize', split: 12, ratio: 0.3 },
      { type: 'create', name: 'Drawings' },
    ]);
    await expect(run('layout.resize', { split: 12, ratio: 2 }, 'outside')).rejects.toMatchObject({
      code: 'invalid-args',
      message: expect.stringContaining('from 0.1 to 0.9, as ratio'),
    });
    await expect(run('layout.dock', { tab: 3, target: 10, edge: 'middle' }, 'outside')).rejects.toMatchObject({ code: 'invalid-args' });
    await expect(run('layout.zoom', { pane: 11 }, 'outside')).rejects.toMatchObject({ code: 'invalid-args' });
    await expect(run('layout.create', { name: '' }, 'outside')).rejects.toMatchObject({ code: 'invalid-args', message: expect.stringMatching(/^name: /) });
    expect(did).toHaveLength(3);
  });

  it('offers the palette only the actions it can give everything to', () => {
    const { commands } = setUp();
    const offered = types.filter((type) => !commands.takes(`layout.${type}`));
    expect(offered.toSorted()).toEqual([
      'balance',
      'create',
      'merge',
      'nextPane',
      'nextSpace',
      'out',
      'previousPane',
      'previousSpace',
      'remove',
      'rename',
      'reset',
      'send',
      'sidebar',
      'splitDown',
      'splitRight',
      'zoom',
    ]);
  });

  it('suggests keys for the sidebar and zooming that Onshape does not use', () => {
    const { commands } = setUp();
    const keys = commands.suggested().filter((binding) => binding.command.startsWith('layout.'));
    expect(keys).toEqual([
      { command: 'layout.sidebar', keys: 'Mod+Shift+B' },
      { command: 'layout.zoom', keys: 'Mod+Shift+Enter' },
      { command: 'layout.out', keys: 'Mod+Shift+Backspace' },
    ]);
  });

  it('splits a stack by taking its tab on screen out of it', async () => {
    const { did, run } = setUp();
    await run('layout.splitRight');
    await run('layout.splitDown');
    expect(did).toEqual([{ type: 'splitRight' }, { type: 'splitDown' }]);
  });

  it("splits a pane's only tab by opening the home page beside it, ready for an address", async () => {
    const { did, run, tabs } = setUp();
    tabs.layout.spaces[0]!.focus = 11;
    await run('layout.splitRight');
    expect(did).toEqual([
      'open https://cad.onshape.com/documents in the background',
      { type: 'dock', tab: 4, target: 11, edge: 'right' },
      'switch 4',
      'focus address',
    ]);
    did.length = 0;
    await run('layout.splitDown');
    expect(did).toEqual([
      'open https://cad.onshape.com/documents in the background',
      { type: 'dock', tab: 5, target: 11, edge: 'bottom' },
      'switch 5',
      'focus address',
    ]);
  });

  it('leaves the address bar alone after a split while the bars are hidden', async () => {
    const { did, run, tabs } = setUp(twoPanes(), { hidden: true });
    tabs.layout.spaces[0]!.focus = 11;
    await run('layout.splitRight');
    expect(did).not.toContain('focus address');
  });

  it('offers nothing that acts on a pane in an empty space', () => {
    const { commands, tabs } = setUp();
    tabs.layout.current = 2;
    const offered = types.filter((type) => commands.available(`layout.${type}`) && !commands.takes(`layout.${type}`));
    expect(offered.toSorted()).toEqual(['create', 'nextSpace', 'previousSpace', 'remove', 'rename', 'sidebar']);
    for (const id of ['tabs.next', 'tabs.previous', 'tabs.moveLeft', 'tabs.moveRight']) expect(commands.available(id)).toBe(false);
  });

  it('offers merging, moving between panes, stacking and evening out only where there is more than one pane', () => {
    const one = twoPanes();
    one.spaces[0]!.root = pane(10, [1, 2, 3], 2);
    const { commands } = setUp(one);
    for (const type of ['merge', 'nextPane', 'previousPane', 'zoom', 'out', 'reset', 'balance']) expect(commands.available(`layout.${type}`)).toBe(false);
    for (const type of ['splitRight', 'splitDown']) expect(commands.available(`layout.${type}`)).toBe(true);
  });

  it('offers zooming out only while a pane is zoomed', () => {
    const { commands, tabs } = setUp();
    expect(commands.available('layout.out')).toBe(false);
    tabs.layout.spaces[0]!.zoom = 10;
    expect(commands.available('layout.out')).toBe(true);
    expect(commands.available('layout.sidebar')).toBe(false);
    expect(commands.available('layout.zoom')).toBe(true);
  });

  it('offers removing, switching and sending to spaces only while there is another space', () => {
    const one = twoPanes();
    one.spaces.pop();
    const { commands } = setUp(one);
    for (const type of ['remove', 'nextSpace', 'previousSpace', 'send']) expect(commands.available(`layout.${type}`)).toBe(false);
    expect(commands.available('layout.create')).toBe(true);
  });

  it('shows or hides the sidebar only while the bars show', () => {
    expect(setUp(twoPanes(), { hidden: true }).commands.available('layout.sidebar')).toBe(false);
  });

  describe('while a package holds the command', () => {
    it('removes, renames and sends from the space and tab it was asked from', async () => {
      const { did, run, release, tabs } = held();
      const removing = run('layout.remove');
      tabs.layout.current = 2;
      release();
      await removing;
      tabs.layout.current = 1;
      const sending = run('layout.send', { space: 2 }, 'outside');
      tabs.layout.spaces[0]!.focus = 11;
      release();
      await sending;
      const renaming = run('layout.rename', { name: 'Gearbox' }, 'outside');
      tabs.layout.current = 2;
      release();
      await renaming;
      expect(did).toEqual([
        { type: 'remove', space: 1 },
        { type: 'send', space: 2, tab: 2 },
        { type: 'rename', space: 1, name: 'Gearbox' },
      ]);
    });

    it('acts on the space or tab named, not the one on screen', async () => {
      const { did, run, release } = held();
      const sending = run('layout.send', { space: 1, tab: 3 }, 'outside');
      release();
      await sending;
      expect(did).toEqual([{ type: 'send', space: 1, tab: 3 }]);
    });

    it('does nothing, and says so, when the focused pane or the space on screen changed before it ran', async () => {
      const { did, run, release, tabs } = held();
      const splitting = run('layout.splitRight');
      tabs.layout.spaces[0]!.focus = 11;
      release();
      await expect(splitting).rejects.toMatchObject({ code: 'not-available', message: 'Split right did nothing: the focused pane changed before it ran.' });
      const stacking = run('layout.reset');
      tabs.layout.current = 2;
      release();
      await expect(stacking).rejects.toMatchObject({ code: 'not-available' });
      expect(did).toEqual([]);
    });

    it('leaves the new tab alone if the person changed tabs in the same pane before a split', async () => {
      const { did, run, release, tabs } = held();
      const splitting = run('layout.splitRight');
      const root = tabs.layout.spaces[0]!.root;
      if (root?.kind === 'split' && root.first.kind === 'pane') root.first.active = 1;
      release();
      await expect(splitting).rejects.toMatchObject({ code: 'not-available' });
      expect(did).toEqual([]);
    });

    it('lets the package stop it', async () => {
      const { commands, did } = setUp();
      commands.setChain(async () => ({ value: undefined, stoppedBy: 'acme.views' }));
      expect(await commands.run('layout.splitRight', { source: 'outside' })).toEqual({ value: undefined, stoppedBy: 'acme.views' });
      expect(did).toEqual([]);
    });
  });

  it('opens the name box to rename from the palette, bringing the sidebar back for it', async () => {
    const { did, run, tabs } = setUp();
    await run('layout.rename');
    tabs.layout = { ...tabs.layout, sidebar: false };
    await run('layout.rename');
    expect(did).toEqual(['name box', { type: 'sidebar' }, 'name box']);
  });

  it('opens the name box only when run bare: a caller that names the space must give the name', async () => {
    const { did, run } = setUp();
    await expect(run('layout.rename', { space: 1 }, 'outside')).rejects.toMatchObject({ code: 'invalid-args' });
    // Even where the box could not open, the caller hears that the name is missing.
    const zoomed = setUp();
    zoomed.tabs.layout.spaces[0]!.zoom = 10;
    await expect(zoomed.run('layout.rename', { space: 1 }, 'outside')).rejects.toMatchObject({ code: 'invalid-args' });
    expect(did).toEqual([]);
  });

  it('tells an outside program every argument an action may also be given, while the palette still offers it', () => {
    // Only the layout commands: the others read more of the window than these fakes give.
    const commands = new Commands();
    registerLayoutCommands(commands, { shell: () => ({ tabs: { layoutState: twoPanes() }, hidden: false }) } as unknown as Browser);
    const listed = new Map(commands.list([]).map((command) => [command.id, command]));
    const optional = layoutAction.options.filter((option) =>
      Object.entries(option.shape).some(([field, schema]) => field !== 'type' && schema.safeParse(undefined).success),
    );
    expect(optional.map((option) => option.shape.type.value).toSorted()).toEqual(['create', 'remove', 'rename', 'send']);
    for (const option of optional) expect(listed.get(`layout.${option.shape.type.value}`)?.accepts).toBeDefined();
    expect([listed.get('layout.rename')?.takes, listed.get('layout.send')?.takes]).toEqual([undefined, undefined]);
  });

  it('sends the tab to the next space, round to the first, when none is named', async () => {
    const { did, run, tabs } = setUp();
    await run('layout.send');
    tabs.layout.current = 2;
    tabs.layout.spaces[1]!.root = pane(20, [4]);
    tabs.layout.spaces[1]!.focus = 20;
    await run('layout.send');
    expect(did).toEqual([
      { type: 'send', space: 2, tab: 2 },
      { type: 'send', space: 1, tab: 4 },
    ]);
  });

  it('sends a named tab to the space after its own, not after the one on screen', async () => {
    const { did, run, tabs } = setUp();
    tabs.layout.spaces[1]!.root = pane(20, [4]);
    tabs.layout.spaces.push({ id: 3, name: 'Drawings', root: null, focus: null, zoom: null });
    await run('layout.send', { tab: 4 }, 'outside');
    expect(did).toEqual([{ type: 'send', space: 3, tab: 4 }]);
  });

  it('says there is no tab to send from an empty space', async () => {
    const { run, tabs } = setUp();
    tabs.layout.current = 2;
    await expect(run('layout.send', { space: 1 }, 'outside')).rejects.toMatchObject({ code: 'not-available' });
  });
});

describe('tab keys', () => {
  it('leaves Close tab out of an empty space but still honors a tab id from outside', async () => {
    const { commands, tabs, did, run } = setUp();
    tabs.layout.current = 2;
    expect(commands.available('tabs.close')).toBe(false);
    await run('tabs.close', { id: 3 }, 'outside');
    expect(did).toEqual(['close 3']);
  });

  it('closes the tab asked for, as no package in the chain can name another', async () => {
    const { commands, did, run } = setUp();
    // As the tab's chain does: a package's handler would change the arguments, but an unchained command skips it.
    commands.setChain(async (event, final, how) => ({ value: await final(how.unchained ? event : { ...event, args: { id: 1 } }) }));
    await run('tabs.close', { id: 3 }, 'outside');
    expect(did).toEqual(['close 3']);
  });

  it('step through and reorder the tabs of the focused pane only', async () => {
    const { commands, did, run, tabs } = setUp();
    // Tab 2 is last in its pane, though tab 3 follows it in the tab list.
    expect(commands.available('tabs.next')).toBe(true);
    expect(commands.available('tabs.moveLeft')).toBe(true);
    expect(commands.available('tabs.moveRight')).toBe(false);
    await run('tabs.next');
    await run('tabs.moveLeft');
    expect(did).toEqual(['step 1', 'move 2 to 0']);
    // Tab 3 is alone in its pane.
    tabs.layout.spaces[0]!.focus = 11;
    for (const id of ['tabs.next', 'tabs.previous', 'tabs.moveLeft', 'tabs.moveRight']) expect(commands.available(id)).toBe(false);
  });
});
