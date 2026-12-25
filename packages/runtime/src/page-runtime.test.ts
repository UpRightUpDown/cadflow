import { readFileSync } from 'node:fs';
import { runInContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pageMessage, type JsonObject, type MainToPage, type PageMessage, type PagePackage } from '@cadflow/contracts/page';
import type { OnshapeScreen } from '@cadflow/toolkit/onshape-screen';
import { onshapeToolkit, type OnshapePage } from '@cadflow/toolkit/onshape-toolkit';
import { startPage, type PageHost } from './page-runtime.ts';
import { fakeWorld } from './world-fake.ts';

// The toolkit's screen part, with nothing on screen unless a test says otherwise.
const screenKit = (more: Partial<OnshapeScreen> = {}): OnshapeScreen => ({
  hovered: () => null,
  pointer: () => null,
  rects: () => ({ view: null, document: null }),
  theme: () => 'light',
  watch: () => null,
  project: (points) => points.map(() => null),
  geometry: () => ({ value: null }),
  pointAt: () => ({ value: null }),
  makeRoom: () => true,
  toolbar: () => ({ value: undefined }),
  menu: () => ({ value: undefined }),
  dialogs: () => null,
  dialog: () => null,
  dialogPlace: () => false,
  dialogForget: () => {},
  layer: () => {},
  ...more,
});

// How the toolkit says each of its functions is sent, from the toolkit itself.
const calls = onshapeToolkit({ addEventListener: () => {} }).toolkit.calls;

// Each package's world is a vm context of its own: separate globals, as an isolated world has.
// `worldsWait`: each world's code runs only once the promise it gives settles, as an isolated world is made in its own time.
// `aim` answers where a step is sent, before it goes anywhere; without it every step may go.
function tab(
  { aim, ...toolkit }: Partial<OnshapePage> & { aim?: (args: unknown) => ReturnType<OnshapePage['call']> } = {},
  worldsWait?: () => Promise<void>,
  screen?: PageHost['screen'],
) {
  const sent: PageMessage[] = [];
  const answer: OnshapePage['call'] =
    toolkit.call ??
    ((name: string) => (name === 'nothing' ? { error: { code: 'unknown-function', message: 'No such function.' } } : { value: 'toolkit answer' }));
  let listener: (message: MainToPage) => void = () => {};
  const worlds: { id: number; name: string; policy: string; context: Record<string, unknown> }[] = [];
  const host: PageHost = {
    origin: 'https://cad.onshape.com',
    send: (message) => sent.push(message),
    onMessage: (fn) => (listener = fn),
    toolkit: () => ({
      toolkit: {
        ready: () => true,
        selfTest: () => [],
        place: () => 'partStudio',
        element: () => null,
        workspace: () => null,
        watch: () => null,
        lost: () => {},
        calls,
        ...toolkit,
        call: (name, args) =>
          name === 'step.aim'
            ? (aim?.(args) ?? { value: null })
            : name === 'featureStudio.aim'
              ? (aim?.(args) ?? { value: { name: 'Gears' } })
              : answer(name, args),
      },
      screen: screenKit(),
    }),
    world: async (id, name, api, scripts, policy) => {
      if (worldsWait) await worldsWait();
      const context = fakeWorld(api);
      worlds.push({ id, name, policy, context });
      for (const { code, url } of scripts) runInContext(code, context, { filename: url });
    },
    run: async (id, { code, url }) => {
      runInContext(code, worlds.find((w) => w.id === id)!.context, { filename: url });
    },
    ...(screen ? { screen } : {}),
  };
  startPage(host);
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  return {
    sent,
    worlds,
    settle,
    send: async (message: MainToPage) => {
      listener(message);
      await settle();
    },
    of: <T extends PageMessage['type']>(type: T) => sent.filter((m): m is Extract<PageMessage, { type: T }> => m.type === type),
  };
}

// Under fake timers: a send, while the clock moves on, since the page settles on a timer.
const step = async (sending: Promise<void>, ms = 0) => {
  await vi.advanceTimersByTimeAsync(ms);
  await sending;
};
const pkg = (id: string, code: string, revision = 1, more: Partial<PagePackage> = {}): PagePackage => ({
  id,
  name: id,
  revision,
  code,
  file: `packages/${id}/page.js`,
  settings: { [`${id}.view`]: 'top' },
  secrets: [],
  functions: [],
  events: [],
  needs: [],
  commands: [],
  panels: [],
  asks: { network: [], onshape: false, workspaces: false },
  ...more,
});
const packages = (list: PagePackage[]): MainToPage => ({ type: 'packages', packages: list, hosts: [], onshape: true });

// Page code that answers what a call answered, or the code and message of its error.
const codeOf = (call: string) => `try { return await ${call}; } catch (e) { return { code: e.code, message: e.message }; }`;

describe('startPage', () => {
  it('says hello, then starts each package in a world of its own', async () => {
    const page = tab();
    expect(page.sent[0]).toEqual({ type: 'hello' });
    await page.send(packages([pkg('acme.a', 'globalThis.mine = 1;'), pkg('acme.b', 'globalThis.seen = typeof mine;')]));
    expect(page.of('started').map((m) => m.package)).toEqual(['acme.a', 'acme.b']);
    expect(new Set(page.worlds.map((w) => w.id)).size).toBe(2);
    expect(page.worlds[1]?.context.seen).toBe('undefined');
  });

  it('runs a command the package handed over, with what it gives back, and names what failed', async () => {
    const page = tab();
    await page.send(
      packages([
        pkg(
          'acme.a',
          `cadflow.commands.handle('acme.a.go', async () => ({ view: cadflow.settings.get('acme.a.view') }));
           cadflow.commands.handle('acme.a.fail', () => { throw new Error('No parts to turn.'); });`,
        ),
      ]),
    );
    await page.send({ type: 'run', call: 1, package: 'acme.a', command: 'acme.a.go', args: {} });
    await page.send({ type: 'run', call: 2, package: 'acme.a', command: 'acme.a.fail', args: {} });
    await page.send({ type: 'run', call: 3, package: 'acme.a', command: 'acme.a.none', args: {} });
    expect(page.of('result')).toEqual([{ type: 'result', call: 1, value: { view: 'top' } }]);
    expect(page.of('error')).toEqual([
      { type: 'error', call: 2, code: 'failed', message: 'No parts to turn.' },
      { type: 'error', call: 3, code: 'no-handler', message: expect.stringContaining('acme.a.none') },
    ]);
  });

  it("runs a panel's show and close commands through the screen, not the package's command handlers", async () => {
    const page = tab();
    await page.send(packages([pkg('acme.a', '', 1, { panels: [{ id: 'acme.a.side', title: 'Side', place: 'side' }] })]));
    await page.send({ type: 'run', call: 1, package: 'acme.a', command: 'acme.a.side.show', args: {} });
    await page.send({ type: 'run', call: 2, package: 'acme.a', command: 'acme.a.side.close', args: {} });
    expect(page.of('error')).toEqual([
      { type: 'error', call: 1, code: 'no-handler', message: 'acme.a.side has no code in this tab: the package did not hand it to cadflow.screen.panel.' },
    ]);
    expect(page.of('result')).toEqual([{ type: 'result', call: 2 }]);
  });

  it("refuses a handler for a panel's show or close command, which cadflow runs itself", async () => {
    const page = tab();
    const code = `try { cadflow.commands.handle('acme.a.side.show', () => 1); } catch (e) { globalThis.handled = e.message; }`;
    await page.send(packages([pkg('acme.a', code, 1, { panels: [{ id: 'acme.a.side', title: 'Side', place: 'side' }] })]));
    expect(page.worlds[0]?.context.handled).toBe('acme.a.side.show shows a panel, so cadflow runs it: draw the panel with cadflow.screen.panel.');
  });

  it("refuses a command that is not the package's own, and a setting that is not its own", async () => {
    const page = tab();
    await page.send(
      packages([
        pkg(
          'acme.a',
          `try { cadflow.commands.handle('acme.b.go', () => 1); } catch (e) { globalThis.handled = e.code; }
           try { cadflow.settings.get('acme.b.view'); } catch (e) { globalThis.read = e.code; }
           try { cadflow.settings.get('toString'); } catch (e) { globalThis.inherited = e.code; }`,
        ),
      ]),
    );
    expect(page.worlds[0]?.context.handled).toBe('not-yours');
    expect(page.worlds[0]?.context.read).toBe('setting-not-found');
    expect(page.worlds[0]?.context.inherited).toBe('setting-not-found');
  });

  it('reports page code that throws as it starts, with its line, and does not start it', async () => {
    const page = tab();
    const broken = pkg('acme.a', 'const a = 1;\nundefinedThing.go();\n');
    await page.send(packages([broken]));
    expect(page.of('started')).toEqual([]);
    expect(page.of('failed')).toEqual([
      { type: 'failed', package: 'acme.a', revision: 1, message: 'undefinedThing is not defined', line: 2, frames: [{ line: 2, column: 1 }] },
    ]);
    // Sent again, as on a move inside the document, it is not run again; a new revision is.
    await page.send(packages([broken]));
    expect(page.worlds).toHaveLength(1);
    await page.send(packages([{ ...broken, revision: 2, code: '' }]));
    expect(page.of('started').map((m) => m.revision)).toEqual([2]);
  });

  it('ends the timers a package started when its code fails or it stops', async () => {
    vi.useFakeTimers();
    try {
      const page = tab();
      await step(page.send(packages([pkg('acme.a', 'setTimeout(() => { globalThis.late = true; }, 20);\nmissing();')])));
      await step(page.send(packages([pkg('acme.b', 'globalThis.ticks = 0; setInterval(() => { globalThis.ticks++; }, 5);')])));
      await step(page.send(packages([])));
      const ticks = page.worlds[1]?.context.ticks;
      await vi.advanceTimersByTimeAsync(60);
      expect(page.worlds[0]?.context.late).toBeUndefined();
      expect(page.worlds[1]?.context.ticks).toBe(ticks);
    } finally {
      vi.useRealTimers();
    }
  });

  it('removes the listeners a package added when it stops, even if it changed their options since', async () => {
    // Matches a removal by type, listener and capture, as a browser's EventTarget does.
    class Target {
      listeners: [string, unknown, boolean][] = [];
      addEventListener(type: string, fn: unknown, options?: { capture?: boolean }) {
        this.listeners.push([type, fn, Boolean(options?.capture)]);
      }
      removeEventListener(type: string, fn: unknown, options?: boolean | { capture?: boolean }) {
        const capture = Boolean(typeof options === 'object' ? options.capture : options);
        this.listeners = this.listeners.filter(([t, f, c]) => !(t === type && f === fn && c === capture));
      }
    }
    let listener: (message: MainToPage) => void = () => {};
    let context: { target?: Target } = {};
    startPage({
      origin: 'https://cad.onshape.com',
      send: () => {},
      onMessage: (fn) => (listener = fn),
      toolkit: () => ({
        toolkit: {
          ready: () => false,
          selfTest: () => [],
          place: () => 'none',
          call: () => ({ value: null }),
          element: () => null,
          workspace: () => null,
          watch: () => null,
          lost: () => {},
          calls,
        },
        screen: screenKit(),
      }),
      world: async (_id, _name, api, scripts) => {
        context = fakeWorld(api, { EventTarget: Target });
        for (const { code, url } of scripts) runInContext(code, context, { filename: url });
      },
      run: async () => {},
    });
    listener(
      packages([
        pkg(
          'acme.a',
          "globalThis.target = new EventTarget(); const options = { capture: false }; target.addEventListener('ping', () => {}, options); options.capture = true;",
        ),
      ]),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(context.target?.listeners).toHaveLength(1);
    listener(packages([]));
    expect(context.target?.listeners).toEqual([]);
  });

  it('refuses an attribute read as style that loads from a site the package did not ask for, and leaves text in other attributes alone', async () => {
    class Element {
      attributes: Record<string, string> = {};
      setAttribute(name: string, value: string) {
        this.attributes[name] = value;
      }
    }
    let listener: (message: MainToPage) => void = () => {};
    let context: Record<string, unknown> = {};
    startPage({
      origin: 'https://cad.onshape.com',
      send: () => {},
      onMessage: (fn) => (listener = fn),
      toolkit: () => ({
        toolkit: {
          ready: () => false,
          selfTest: () => [],
          place: () => 'none',
          call: () => ({ value: null }),
          element: () => null,
          workspace: () => null,
          watch: () => null,
          lost: () => {},
          calls,
        },
        screen: screenKit(),
      }),
      world: async (_id, _name, api, scripts) => {
        context = fakeWorld(api, { Element });
        for (const { code, url } of scripts) runInContext(code, context, { filename: url });
      },
      run: async () => {},
    });
    listener(packages([pkg('acme.a', '')]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const write = (name: string, value: string) =>
      runInContext(
        `try { new Element().setAttribute(${JSON.stringify(name)}, ${JSON.stringify(value)}); 'written'; } catch (error) { error.code + ': ' + error.message; }`,
        context,
      );
    expect(write('title', 'Paste url(https://example.com/a.png) here')).toBe('written');
    expect(write('aria-label', 'image-set("https://example.com/a.png" 1x)')).toBe('written');
    expect(write('style', 'background: url(https://example.com/a.png)')).toBe(
      "not-allowed: This style loads https://example.com/a.png, and your manifest's asks.network does not name example.com.",
    );
    expect(write('fill', 'url(https://example.com/a.svg#paint)')).toMatch(/^not-allowed: /);
    expect(write('background', 'https://example.com/a.png')).toBe(
      "not-allowed: This style loads https://example.com/a.png, and your manifest's asks.network does not name example.com.",
    );
  });

  it('starts nothing new for a package once it has stopped, even from a promise already queued', async () => {
    vi.useFakeTimers();
    try {
      const page = tab();
      await step(page.send(packages([pkg('acme.a', 'Promise.resolve().then(() => setTimeout(() => { globalThis.late = true; }, 10));\nmissing();')])));
      await vi.advanceTimersByTimeAsync(40);
      expect(page.of('failed')).toHaveLength(1);
      expect(page.worlds[0]?.context.late).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('runs page code as it was written, with its own "use strict"', async () => {
    const page = tab();
    await page.send(packages([pkg('acme.a', "'use strict';\nglobalThis.strict = (function () { return this === undefined; })();")]));
    expect(page.worlds[0]?.context.strict).toBe(true);
  });

  it('lets a late failure of a replaced revision leave its replacement alone', async () => {
    const sent: PageMessage[] = [];
    let listener: (message: MainToPage) => void = () => {};
    let failFirst: (error: Error) => void = () => {};
    startPage({
      origin: 'https://cad.onshape.com',
      send: (message) => sent.push(message),
      onMessage: (fn) => (listener = fn),
      toolkit: () => ({
        toolkit: {
          ready: () => false,
          selfTest: () => [],
          place: () => 'none',
          call: () => ({ value: null }),
          element: () => null,
          workspace: () => null,
          watch: () => null,
          lost: () => {},
          calls,
        },
        screen: screenKit(),
      }),
      world: (id, _name, api, scripts) => {
        if (id === 1000) return new Promise((_resolve, reject) => (failFirst = reject));
        const context = fakeWorld(api);
        for (const { code, url } of scripts) runInContext(code, context, { filename: url });
        return Promise.resolve();
      },
      run: async () => {},
    });
    listener(packages([pkg('acme.a', '', 1)]));
    listener(packages([pkg('acme.a', "cadflow.commands.handle('acme.a.go', () => 'two');", 2)]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    failFirst(new Error('too late'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    listener({ type: 'run', call: 1, package: 'acme.a', command: 'acme.a.go', args: {} });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent.filter((m) => m.type === 'failed')).toEqual([]);
    expect(sent.filter((m) => m.type === 'result')).toEqual([{ type: 'result', call: 1, value: 'two' }]);
  });

  it('keeps looking for a piece that comes late before the self-test turns it off', async () => {
    let mounted = false;
    let committed: boolean | undefined;
    const page = tab({
      selfTest: (commit) => {
        committed = commit;
        return [{ piece: 'viewer', ok: mounted }];
      },
    });
    await page.send(packages([]));
    expect(page.of('checks')).toEqual([]);
    mounted = true;
    await vi.waitFor(() => expect(page.of('checks')).toEqual([{ type: 'checks', checks: [{ piece: 'viewer', ok: true }] }]), { timeout: 2000 });
    expect(committed).toBe(true);
  });

  it('stops a package left out of the list: its commands go and its calls answer that it is off', async () => {
    const page = tab();
    await page.send(
      packages([
        pkg(
          'acme.a',
          "cadflow.commands.handle('acme.a.go', () => 1); globalThis.later = () => { try { cadflow.notify('hi'); } catch (e) { return e.code; } };",
        ),
      ]),
    );
    await page.send(packages([]));
    await page.send({ type: 'run', call: 1, package: 'acme.a', command: 'acme.a.go', args: {} });
    expect(page.of('error')[0]?.code).toBe('no-handler');
    const later = page.worlds[0]!.context.later as () => string;
    expect(later()).toBe('off');
  });

  it('puts text a package copies on the clipboard, as that package, and refuses what is not text or too long', async () => {
    const page = tab();
    await page.send(packages([pkg('acme.a', "globalThis.copy = (text) => cadflow.clipboard.writeText(text).then(() => 'copied', (e) => e.code);")]));
    const copy = page.worlds[0]!.context.copy as (text: unknown) => Promise<string>;
    await expect(copy('Onshape build 1.199')).resolves.toBe('copied');
    expect(page.of('copy')).toEqual([{ type: 'copy', package: 'acme.a', text: 'Onshape build 1.199' }]);
    await expect(copy(42)).resolves.toBe('invalid-args');
    await expect(copy('x'.repeat(1_000_001))).resolves.toBe('invalid-args');
    expect(page.of('copy')).toHaveLength(1);
  });

  describe("a package's console and what nothing caught", () => {
    // A world whose global hears its own errors and has the tab's console, as an isolated world does.
    function consoleTab() {
      const sent: PageMessage[] = [];
      const shown: unknown[][] = [];
      // Its own listeners: an earlier test's world patched Node's EventTarget, which is shared.
      const heard = new Map<string, ((event: object) => void)[]>();
      const devtools = Object.fromEntries(
        ['log', 'info', 'debug', 'warn', 'error'].map((level) => [level, (...parts: unknown[]) => shown.push([level, ...parts])]),
      );
      let listener: (message: MainToPage) => void = () => {};
      let context: Record<string, unknown> = {};
      startPage({
        origin: 'https://cad.onshape.com',
        send: (message) => sent.push(message),
        onMessage: (fn) => (listener = fn),
        toolkit: () => ({
          toolkit: {
            ready: () => true,
            selfTest: () => [],
            place: () => 'partStudio',
            call: () => ({ value: null }),
            element: () => null,
            workspace: () => null,
            watch: () => null,
            lost: () => {},
            calls,
          },
          screen: screenKit(),
        }),
        world: async (_id, _name, api, scripts) => {
          context = fakeWorld(api, {
            console: devtools,
            addEventListener: (type: string, fn: (event: object) => void) => heard.set(type, [...(heard.get(type) ?? []), fn]),
          });
          for (const { code, url } of scripts) runInContext(code, context, { filename: url });
        },
        run: async () => {},
      });
      return {
        shown,
        context: () => context,
        send: async (message: MainToPage) => {
          listener(message);
          await new Promise((resolve) => setTimeout(resolve, 0));
        },
        fire: (type: string, fields: Record<string, unknown>) => {
          for (const fn of heard.get(type) ?? []) fn({ type, ...fields });
        },
        of: <T extends PageMessage['type']>(type: T) =>
          sent.filter((m): m is Extract<PageMessage, { type: T }> => m.type === type).map((m) => pageMessage.parse(m) as Extract<PageMessage, { type: T }>),
      };
    }

    it("writes console to cadflow's log under the package, at its levels, and still to the tab's console", async () => {
      const page = consoleTab();
      const code = "console.log('counted', 3); console.info('ready'); console.debug('detail'); console.warn('slow'); console.error(new Error('broke'));";
      await page.send(packages([pkg('acme.a', code)]));
      expect(page.of('log')).toEqual([
        { type: 'log', package: 'acme.a', level: 'info', message: 'counted 3' },
        { type: 'log', package: 'acme.a', level: 'info', message: 'ready' },
        { type: 'log', package: 'acme.a', level: 'info', message: 'detail' },
        { type: 'log', package: 'acme.a', level: 'warn', message: 'slow' },
        { type: 'log', package: 'acme.a', level: 'error', message: 'Error: broke' },
      ]);
      expect(page.shown.map(([level]) => level)).toEqual(['log', 'info', 'debug', 'warn', 'error']);
    });

    it('never throws into the page code for a value that cannot be written as text', async () => {
      const page = consoleTab();
      const code =
        "const revoked = Proxy.revocable({}, {}); revoked.revoke(); console.log('odd', { toString() { throw new Error('no'); } }); cadflow.log('gone', revoked.proxy); globalThis.after = true;";
      await page.send(packages([pkg('acme.a', code)]));
      expect(page.context().after).toBe(true);
      expect(page.of('log').map((m) => m.message)).toEqual(['odd [unprintable]', 'gone [unprintable]']);
    });

    it('sends an error nothing caught and a promise nothing handled, with their places in the page code', async () => {
      const page = consoleTab();
      await page.send(packages([pkg('acme.a', "globalThis.late = new Error('late');\nglobalThis.refused = new Error('refused');")]));
      page.fire('error', { error: page.context().late });
      page.fire('unhandledrejection', { reason: page.context().refused });
      // A value thrown that is not an error has no stack: the event names where it was thrown.
      page.fire('error', { error: 'plain', filename: 'cadflow-package://acme.a/page.js', lineno: 2, colno: 5 });
      expect(page.of('uncaught')).toEqual([
        { type: 'uncaught', package: 'acme.a', revision: 1, message: 'late', frames: [expect.objectContaining({ line: 1 })] },
        { type: 'uncaught', package: 'acme.a', revision: 1, message: 'refused', promise: true, frames: [expect.objectContaining({ line: 2 })] },
        { type: 'uncaught', package: 'acme.a', revision: 1, message: 'plain', frames: [{ line: 2, column: 5 }] },
      ]);
    });

    it('never throws into the page for an error it cannot read, and sends nothing once the package stops', async () => {
      const page = consoleTab();
      await page.send(packages([pkg('acme.a', '')]));
      const unreadable = {
        get message() {
          throw new Error('no');
        },
        get stack() {
          throw new Error('no');
        },
      };
      page.fire('error', { error: unreadable });
      expect(page.of('uncaught')).toEqual([{ type: 'uncaught', package: 'acme.a', revision: 1, message: 'It failed.' }]);
      await page.send(packages([]));
      page.fire('error', { error: new Error('after') });
      expect(page.of('uncaught')).toHaveLength(1);
    });
  });

  it('restarts a package in a new world when its revision changes', async () => {
    const page = tab();
    await page.send(packages([pkg('acme.a', '', 1)]));
    await page.send(packages([pkg('acme.a', '', 2)]));
    expect(page.of('started').map((m) => m.revision)).toEqual([1, 2]);
    expect(page.worlds.map((w) => w.id)).toEqual([1000, 1001]);
  });

  it('tells a package when one of its settings changes, and only that package', async () => {
    const page = tab();
    const listen = (id: string) => pkg(id, "cadflow.events.on('setting.changed', (event) => cadflow.log(event.id, 'is now', event.value));");
    await page.send(packages([listen('acme.a'), listen('acme.b')]));
    await page.send({ type: 'settings', package: 'acme.a', values: { 'acme.a.view': 'front' } });
    await page.send({ type: 'settings', package: 'acme.a', values: { 'acme.a.view': 'front' } });
    expect(page.of('log')).toEqual([{ type: 'log', package: 'acme.a', level: 'info', message: 'acme.a.view is now front' }]);
  });

  it('tells a package of a list setting only when what it holds changes', async () => {
    const page = tab();
    await page.send(packages([pkg('acme.a', "cadflow.events.on('setting.changed', (event) => cadflow.log(event.id, 'is now', event.value.join(' ')));")]));
    await page.send({ type: 'settings', package: 'acme.a', values: { 'acme.a.prefixes': ['BP-'] } });
    await page.send({ type: 'settings', package: 'acme.a', values: { 'acme.a.prefixes': ['BP-'] } });
    await page.send({ type: 'settings', package: 'acme.a', values: { 'acme.a.prefixes': ['BP-', 'X'] } });
    expect(page.of('log').map((entry) => (entry as { message: string }).message)).toEqual(['acme.a.prefixes is now BP-', 'acme.a.prefixes is now BP- X']);
  });

  it("gives a package the toolkit, with the toolkit's errors as errors that carry a code", async () => {
    const page = tab({
      call: (name) => (name === 'view.fit' ? Promise.resolve({ error: { code: 'not-available', message: 'view.fit is off.' } }) : { value: [{ id: 'F1' }] }),
    });
    await page.send(
      packages([
        pkg(
          'acme.a',
          `cadflow.commands.handle('acme.a.go', async () => {
             const features = await cadflow.partStudio.features();
             try { await cadflow.view.fit(); } catch (e) { return { features, code: e.code }; }
           });`,
        ),
      ]),
    );
    await page.send({ type: 'run', call: 1, package: 'acme.a', command: 'acme.a.go', args: {} });
    expect(page.of('result')[0]?.value).toEqual({ features: [{ id: 'F1' }], code: 'not-available' });
  });

  it('hands the toolkit the ids to select, and add only when given', async () => {
    const asked: [string, unknown][] = [];
    const page = tab({ call: (name, args) => (asked.push([name, args]), { value: [] }) });
    await page.send(
      packages([
        pkg(
          'acme.a',
          "cadflow.commands.handle('acme.a.go', async () => { await cadflow.selection.set(['JHD']); await cadflow.selection.set([], { add: true }); });",
        ),
      ]),
    );
    await page.send({ type: 'run', call: 1, package: 'acme.a', command: 'acme.a.go', args: {} });
    expect(asked.filter(([name]) => name === 'selection.set')).toEqual([
      ['selection.set', { ids: ['JHD'] }],
      ['selection.set', { ids: [], add: true }],
    ]);
  });

  it("puts a package's view effects under its own name, and ends them when it stops", async () => {
    const calls: { name: string; args: unknown }[] = [];
    let shown = 'e1';
    const page = tab({ element: () => shown, call: (name, args) => (calls.push({ name, args }), { value: {} }) });
    await page.send(
      packages([
        pkg(
          'acme.a',
          `cadflow.commands.handle('acme.a.go', async () => {
             await cadflow.view.highlight(['JHD'], { outline: true, owner: 'initech' });
             await cadflow.view.isolate(['JJD'], { opacity: 0.5 });
             return cadflow.functions.call('cadflow.view.endEffects', {}).catch((e) => e.code);
           });`,
        ),
      ]),
    );
    await page.send({ type: 'run', call: 1, package: 'acme.a', command: 'acme.a.go', args: {} });
    expect(page.of('result')[0]?.value).toBe('function-not-found');
    expect(calls.filter((c) => c.name.startsWith('view.'))).toEqual([
      { name: 'view.highlight', args: { items: ['JHD'], outline: true, owner: 'acme.a' } },
      { name: 'view.isolate', args: { items: ['JJD'], opacity: 0.5, owner: 'acme.a' } },
    ]);
    calls.length = 0;
    await page.send(packages([]));
    expect(calls).toEqual([{ name: 'view.endEffects', args: { owner: 'acme.a' } }]);
  });

  it('hands a package its shapes to update, move and remove, under its own name, and ends them when it stops', async () => {
    const calls: { name: string; args: unknown }[] = [];
    const page = tab({ call: (name, args) => (calls.push({ name, args }), name === 'view.addShapes' ? { value: { id: 'shapes1' } } : { value: {} }) });
    await page.send(
      packages([
        // The owner a package gives is ignored: the runtime names the caller itself.
        pkg(
          'acme.a',
          `cadflow.commands.handle('acme.a.go', async () => {
             const { id } = await cadflow.view.addShapes([{ cylinder: { from: [0, 0, 0], to: [0, 0, 20], radius: 3 } }], { frame: { origin: [0, 0, 0] }, owner: 'initech' });
             await cadflow.view.moveShapes(id, { origin: [10, 0, 0] });
             await cadflow.view.updateShapes(id, { sphere: { center: [0, 0, 0], radius: 2 } });
             await cadflow.view.removeShapes(id);
             return id;
           });`,
        ),
      ]),
    );
    await page.send({ type: 'run', call: 1, package: 'acme.a', command: 'acme.a.go', args: {} });
    expect(page.of('result')[0]?.value).toBe('shapes1');
    expect(calls.filter((c) => c.name.startsWith('view.'))).toEqual([
      {
        name: 'view.addShapes',
        args: { frame: { origin: [0, 0, 0] }, shapes: [{ cylinder: { from: [0, 0, 0], to: [0, 0, 20], radius: 3 } }], owner: 'acme.a' },
      },
      { name: 'view.moveShapes', args: { id: 'shapes1', frame: { origin: [10, 0, 0] }, owner: 'acme.a' } },
      { name: 'view.updateShapes', args: { id: 'shapes1', shapes: { sphere: { center: [0, 0, 0], radius: 2 } }, owner: 'acme.a' } },
      { name: 'view.removeShapes', args: { id: 'shapes1', owner: 'acme.a' } },
    ]);
    calls.length = 0;
    await page.send(packages([]));
    expect(calls).toEqual([{ name: 'view.endEffects', args: { owner: 'acme.a' } }]);
  });

  it('ends view effects when the tab on screen changes, and keeps one made as the tab first showed', async () => {
    vi.useFakeTimers();
    try {
      const calls: string[] = [];
      let place: 'none' | 'partStudio' | 'assembly' = 'none';
      const page = tab({ place: () => place, call: (name) => (calls.push(name), { value: {} }) });
      await step(page.send(packages([pkg('acme.a', "cadflow.commands.handle('acme.a.go', () => cadflow.view.isolate(['JHD']));")])));
      // Onshape's tab shows, and a package isolates before cadflow has looked at the place again.
      place = 'partStudio';
      await step(page.send({ type: 'run', call: 1, package: 'acme.a', command: 'acme.a.go', args: {} }), 1000);
      await step(page.send({ type: 'navigated' }));
      expect(calls.filter((name) => name.startsWith('view.'))).toEqual(['view.isolate']);
      place = 'assembly';
      await step(page.send({ type: 'navigated' }));
      expect(calls.filter((name) => name.startsWith('view.'))).toEqual(['view.isolate', 'view.endEffects']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ends an effect that landed after a tab change once the next tab shows, as one that waited for the view does', async () => {
    vi.useFakeTimers();
    try {
      const calls: string[] = [];
      let place: 'none' | 'partStudio' | 'assembly' = 'partStudio';
      let land = () => {};
      const page = tab({
        place: () => place,
        call: (name) => (calls.push(name), name === 'view.highlight' ? new Promise((resolve) => (land = () => resolve({ value: null }))) : { value: {} }),
      });
      await step(page.send(packages([pkg('acme.a', "cadflow.commands.handle('acme.a.go', () => cadflow.view.highlight(['JHD']));")])));
      const ran = page.send({ type: 'run', call: 1, package: 'acme.a', command: 'acme.a.go', args: {} });
      await step(Promise.resolve(), 100);
      place = 'assembly';
      await step(page.send({ type: 'navigated' }));
      land();
      await step(ran, 100);
      place = 'partStudio';
      await step(page.send({ type: 'navigated' }));
      expect(calls.filter((name) => name.startsWith('view.'))).toEqual(['view.highlight', 'view.endEffects', 'view.endEffects']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports the place, and a piece still missing once the self-test stops looking', async () => {
    vi.useFakeTimers();
    try {
      const page = tab({ selfTest: () => [{ piece: 'viewer', ok: false, message: 'Not found.' }] });
      const sent = page.send(packages([]));
      await vi.advanceTimersByTimeAsync(9000);
      expect(page.of('place')).toEqual([{ type: 'place', place: 'partStudio' }]);
      expect(page.of('checks')).toEqual([]);
      await vi.advanceTimersByTimeAsync(2000);
      await sent;
      expect(page.of('checks')).toEqual([{ type: 'checks', checks: [{ piece: 'viewer', ok: false, message: 'Not found.' }] }]);
    } finally {
      vi.useRealTimers();
    }
  });

  // A call of the document made before Onshape opens it waits, with no limit of its own, and runs once
  // it is open; leaving the documents ends the wait with failed.
  it('holds a call of the document until Onshape opens it, however late, and answers then', async () => {
    vi.useFakeTimers();
    try {
      let open = false;
      const page = tab({ ready: () => open });
      await step(page.send(packages([])));
      const called = page.send({ type: 'call', call: 1, function: 'cadflow.view.fit', args: {} });
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      await called;
      expect([page.of('result'), page.of('error')]).toEqual([[], []]);
      open = true;
      await vi.advanceTimersByTimeAsync(1000);
      expect(page.of('result')).toEqual([{ type: 'result', call: 1, value: 'toolkit answer' }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails a call of the document with failed when the tab leaves the documents before Onshape opens it', async () => {
    vi.useFakeTimers();
    try {
      const page = tab({ ready: () => false });
      await step(page.send(packages([])));
      const called = page.send({ type: 'call', call: 1, function: 'cadflow.view.fit', args: {} });
      await vi.advanceTimersByTimeAsync(2000);
      await called;
      await step(page.send({ ...packages([]), onshape: false } as MainToPage));
      expect(page.of('result')).toEqual([]);
      expect(page.of('error')).toEqual([
        expect.objectContaining({ call: 1, code: 'failed', message: 'view.fit did nothing: the tab left the document before Onshape opened it.' }),
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('tells the main process while it waits for Onshape to open the document, so a call into it keeps its time', async () => {
    vi.useFakeTimers();
    try {
      let open = false;
      const page = tab({ ready: () => open });
      await step(page.send(packages([])), 2000);
      expect(page.of('opening')).toEqual([{ type: 'opening', waits: true }]);
      open = true;
      await vi.advanceTimersByTimeAsync(1000);
      expect(page.of('opening')).toEqual([
        { type: 'opening', waits: true },
        { type: 'opening', waits: false },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  // Onshape mounts some pieces, such as the 3D view, after its tab shows: a call held then would find them missing.
  it('holds a call of the document while the self-test still looks for a piece Onshape mounts late', async () => {
    vi.useFakeTimers();
    try {
      let mounted = false;
      const page = tab({ selfTest: () => [{ piece: 'viewer', ok: mounted, ...(mounted ? {} : { message: 'Not found.' }) }] });
      await step(page.send(packages([])));
      const called = page.send({ type: 'call', call: 1, function: 'cadflow.view.fit', args: {} });
      await vi.advanceTimersByTimeAsync(3000);
      await called;
      expect(page.of('result')).toEqual([]);
      mounted = true;
      await vi.advanceTimersByTimeAsync(1000);
      expect(page.of('checks')).toEqual([{ type: 'checks', checks: [{ piece: 'viewer', ok: true }] }]);
      expect(page.of('result')).toEqual([{ type: 'result', call: 1, value: 'toolkit answer' }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a call of the document held for a package that stopped before Onshape opened it', async () => {
    vi.useFakeTimers();
    try {
      let open = false;
      const called: string[] = [];
      const page = tab({ ready: () => open, call: (name) => (called.push(name), { value: {} }) });
      await step(page.send(packages([pkg('acme.a', 'cadflow.view.fit().catch(() => {});')])));
      await step(page.send(packages([pkg('acme.a', '', 2)])));
      open = true;
      await vi.advanceTimersByTimeAsync(1000);
      expect(called).not.toContain('view.fit');
    } finally {
      vi.useRealTimers();
    }
  });

  it('tests again on coming back to the documents after leaving before Onshape opened it', async () => {
    vi.useFakeTimers();
    try {
      let open = false;
      const page = tab({ ready: () => open, selfTest: () => [{ piece: 'viewer', ok: true }] });
      await step(page.send(packages([])), 1000);
      await step(page.send({ ...packages([]), onshape: false } as MainToPage));
      await step(page.send(packages([])));
      open = true;
      await vi.advanceTimersByTimeAsync(1000);
      expect(page.of('checks')).toEqual([{ type: 'checks', checks: [{ piece: 'viewer', ok: true }] }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives a test cut short all its time again on coming back to that kind of tab', async () => {
    vi.useFakeTimers();
    try {
      let place: 'partStudio' | 'assembly' = 'partStudio';
      let mounted = false;
      const missing = () =>
        page
          .of('checks')
          .flatMap((m) => m.checks)
          .filter((c) => !c.ok);
      const page = tab({
        place: () => place,
        selfTest: () => (place === 'partStudio' ? [{ piece: 'viewer', ok: mounted, ...(mounted ? {} : { message: 'Not found.' }) }] : []),
      });
      await step(page.send(packages([])), 1000);
      place = 'assembly';
      await step(page.send({ type: 'navigated' }), 1000);
      await vi.advanceTimersByTimeAsync(30_000);
      place = 'partStudio';
      await step(page.send({ type: 'navigated' }), 1000);
      expect(missing()).toEqual([]);
      mounted = true;
      await vi.advanceTimersByTimeAsync(1000);
      expect(missing()).toEqual([]);
      expect(page.of('checks').at(-1)).toEqual({ type: 'checks', checks: [{ piece: 'viewer', ok: true }] });
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives a test cut short all its time again on coming back to the documents', async () => {
    vi.useFakeTimers();
    try {
      let mounted = false;
      const page = tab({ selfTest: () => [{ piece: 'viewer', ok: mounted, ...(mounted ? {} : { message: 'Not found.' }) }] });
      await step(page.send(packages([])), 1000);
      await step(page.send({ ...packages([]), onshape: false } as MainToPage));
      await vi.advanceTimersByTimeAsync(30_000);
      await step(page.send(packages([])), 1000);
      expect(page.of('checks')).toEqual([]);
      mounted = true;
      await vi.advanceTimersByTimeAsync(1000);
      expect(page.of('checks')).toEqual([{ type: 'checks', checks: [{ piece: 'viewer', ok: true }] }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives another tab of the same kind all its time to mount its pieces', async () => {
    vi.useFakeTimers();
    try {
      let shown = 'e1';
      let mounted = false;
      const page = tab({ element: () => shown, selfTest: () => [{ piece: 'viewer', ok: mounted, ...(mounted ? {} : { message: 'Not found.' }) }] });
      await step(page.send(packages([])), 9000);
      shown = 'e2';
      await step(page.send({ type: 'navigated' }), 4000);
      expect(page.of('checks')).toEqual([]);
      mounted = true;
      await vi.advanceTimersByTimeAsync(1000);
      expect(page.of('checks')).toEqual([{ type: 'checks', checks: [{ piece: 'viewer', ok: true }] }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts a test out of time afresh when Onshape had no tab on screen as it ended', async () => {
    vi.useFakeTimers();
    try {
      let ready = true;
      let mounted = false;
      const page = tab({
        ready: () => ready,
        place: () => 'onshape',
        selfTest: () => [{ piece: 'documentArea', ok: mounted, ...(mounted ? {} : { message: 'Not found.' }) }],
      });
      await step(page.send(packages([])), 5000);
      ready = false;
      await vi.advanceTimersByTimeAsync(10_000);
      ready = true;
      await vi.advanceTimersByTimeAsync(1000);
      expect(page.of('checks')).toEqual([]);
      mounted = true;
      await vi.advanceTimersByTimeAsync(1000);
      expect(page.of('checks')).toEqual([{ type: 'checks', checks: [{ piece: 'documentArea', ok: true }] }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('looks at a tab again once Onshape has it back on screen, though no call waits', async () => {
    vi.useFakeTimers();
    try {
      let place: 'partStudio' | 'assembly' = 'partStudio';
      let ready = true;
      const page = tab({ ready: () => ready, place: () => place, selfTest: () => (place === 'assembly' ? [{ piece: 'mates', ok: true }] : []) });
      await step(page.send(packages([])), 1000);
      place = 'assembly';
      ready = false;
      await step(page.send({ type: 'navigated' }), 60_000);
      ready = true;
      await vi.advanceTimersByTimeAsync(1000);
      expect(page.of('checks').at(-1)).toEqual({ type: 'checks', checks: [{ piece: 'mates', ok: true }] });
    } finally {
      vi.useRealTimers();
    }
  });

  it('answers a held call though the self-test threw as the wait began', async () => {
    vi.useFakeTimers();
    const thrown = vi.spyOn(globalThis, 'queueMicrotask').mockImplementation(() => {});
    try {
      let place: 'partStudio' | 'assembly' = 'partStudio';
      let throws = false;
      const selfTest = () => {
        if (throws) {
          throws = false;
          throw new Error('Onshape moved under it.');
        }
        return [];
      };
      const page = tab({ place: () => place, selfTest });
      await step(page.send(packages([])), 1000);
      place = 'assembly';
      throws = true;
      await step(page.send({ type: 'call', call: 1, function: 'cadflow.view.fit', args: {} }), 1000);
      expect(thrown).toHaveBeenCalled();
      expect(page.of('result')).toEqual([{ type: 'result', call: 1, value: 'toolkit answer' }]);
    } finally {
      thrown.mockRestore();
      vi.useRealTimers();
    }
  });

  // Onshape may take minutes to open the document: nothing is tested or turned off on a clock, and once
  // the tab is on screen the self-test runs as on any page.
  it('waits for a document that opens late, however late, then tests it', async () => {
    vi.useFakeTimers();
    try {
      let open = false;
      const page = tab({ ready: () => open, place: () => (open ? 'partStudio' : 'none'), selfTest: () => [{ piece: 'viewer', ok: true }] });
      const sent = page.send(packages([]));
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      await sent;
      expect([page.of('place'), page.of('checks')]).toEqual([[], []]);
      open = true;
      await vi.advanceTimersByTimeAsync(1000);
      expect(page.of('place')).toEqual([{ type: 'place', place: 'partStudio' }]);
      expect(page.of('checks')).toEqual([{ type: 'checks', checks: [{ piece: 'viewer', ok: true }] }]);
    } finally {
      vi.useRealTimers();
    }
  });

  // Onshape shows a tab before it has connected it, and the person can go to another meanwhile.
  it('answers a call that waited only where it was asked for: in its tab, or in its workspace when it is for no tab', async () => {
    vi.useFakeTimers();
    try {
      type Screen = { workspace: string | null; element: string | null };
      const gears = { workspace: 'w1', element: 'gears' };
      // Asks for a call at `from`, and answers whether the toolkit was called once Onshape connected `to`.
      const runs = async (code: string, from: Screen, to: Screen) => {
        let [ready, screen] = [false, from];
        const called: string[] = [];
        const page = tab({
          ready: () => ready,
          place: () => 'featureStudio',
          element: () => screen.element,
          workspace: () => screen.workspace,
          call: (name) => (called.push(name), { value: null }),
        });
        await step(page.send(packages([pkg('acme.a', '')])));
        await step(page.send({ type: 'eval', call: 1, package: 'acme.a', code: codeOf(`cadflow.${code}`) }));
        [ready, screen] = [true, to];
        await vi.advanceTimersByTimeAsync(5000);
        const refused = JSON.stringify(page.of('result')).includes('wrong-place');
        expect(refused).toBe(called.length === 0);
        return !refused;
      };
      const [shafts, elsewhere] = [
        { workspace: 'w1', element: 'shafts' },
        { workspace: 'w2', element: 'other' },
      ];
      for (const code of ["featureStudio.write('mine')", 'featureStudio.read()', "document.showTab('Gears')", "partStudio.table('volumes')"]) {
        expect([code, await runs(code, gears, gears), await runs(code, gears, shafts), await runs(code, gears, elsewhere)]).toEqual([code, true, false, false]);
        // Before Onshape shows a tab, the call is for the first one.
        expect([code, await runs(code, { workspace: null, element: null }, gears)]).toEqual([code, true]);
      }
      for (const code of ['document.addFeatureStudio()', "document.branch('v1', 'Try')"]) {
        expect([code, await runs(code, gears, shafts), await runs(code, gears, elsewhere)]).toEqual([code, true, false]);
        // The workspace is known a moment before the first of its tabs shows.
        expect([code, await runs(code, { workspace: 'w1', element: null }, elsewhere)]).toEqual([code, false]);
      }
      expect(await runs('document.info()', gears, elsewhere)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('events', () => {
    const command = { command: 'acme.a.turn', args: { view: 'front' }, source: 'key' };

    it("runs a command's chain in the person's order, asks the main process to run the command, and answers what it gave", async () => {
      const page = tab();
      await page.send(
        packages([
          pkg(
            'globex.b',
            "cadflow.events.on('command.running', { command: 'acme.a.turn' }, async (event, next) => { cadflow.log('globex before'); const done = await next({ ...event, args: { view: 'top' } }); cadflow.log('globex after', JSON.stringify(done)); return { ...done, by: 'globex' }; });",
          ),
          pkg('acme.a', "cadflow.events.on('command.running', (event, next) => { cadflow.log('acme sees', event.command, event.args.view); return next(); });"),
        ]),
      );
      expect(page.of('listening').at(-1)?.listeners).toEqual([
        { name: 'command.running', filter: null },
        { name: 'command.running', filter: { command: 'acme.a.turn' } },
      ]);
      await page.send({ type: 'chain', chain: 7, name: 'command.running', event: command });
      expect(page.of('proceed')).toEqual([{ type: 'proceed', chain: 7, event: { ...command, args: { view: 'top' } } }]);
      await page.send({ type: 'proceeded', chain: 7, value: { view: 'top' } });
      expect(page.of('log').map((m) => `${m.package}: ${m.message}`)).toEqual([
        'globex.b: globex before',
        'acme.a: acme sees acme.a.turn top',
        'globex.b: globex after {"view":"top"}',
      ]);
      expect(page.of('chained')).toEqual([{ type: 'chained', chain: 7, value: { view: 'top', by: 'globex' } }]);
    });

    it('lets a handler stop a command, so it never runs, and says which package stopped it', async () => {
      const page = tab();
      await page.send(packages([pkg('globex.b', "cadflow.events.on('command.running', () => { cadflow.notify('Held.'); return { held: true }; });")]));
      await page.send({ type: 'chain', chain: 1, name: 'command.running', event: command });
      expect(page.of('proceed')).toEqual([]);
      expect(page.of('chained')).toEqual([{ type: 'chained', chain: 1, value: { held: true }, stoppedBy: 'globex.b' }]);
    });

    it('hands a failed command back through the chain with its code, as a failure of the command, not the handler', async () => {
      const page = tab();
      await page.send(
        packages([
          pkg(
            'globex.b',
            "cadflow.events.on('command.running', async (event, next) => { try { return await next(); } catch (e) { cadflow.log('saw', e.code, e.message); throw e; } });",
          ),
        ]),
      );
      await page.send({ type: 'chain', chain: 2, name: 'command.running', event: command });
      await page.send({ type: 'proceeded', chain: 2, error: { code: 'not-available', message: 'Turn cannot run now.' } });
      expect(page.of('log').map((m) => m.message)).toEqual(['saw not-available Turn cannot run now.']);
      expect(page.of('chained')).toEqual([{ type: 'chained', chain: 2, error: { code: 'not-available', message: 'Turn cannot run now.' } }]);
      expect(page.of('handlerFailed')).toEqual([]);
    });

    it('skips a handler that throws, and names it to the main process', async () => {
      const page = tab();
      await page.send(packages([pkg('globex.b', "cadflow.events.on('command.running', () => { throw new Error('globex broke'); });")]));
      await page.send({ type: 'chain', chain: 3, name: 'command.running', event: command });
      // With the place in the page file it threw at, and the event it was given, for the package log.
      expect(page.of('handlerFailed')).toEqual([
        {
          type: 'handlerFailed',
          package: 'globex.b',
          revision: 1,
          name: 'command.running',
          message: 'it failed: globex broke',
          ms: expect.any(Number),
          frames: [{ line: 1, column: 52 }],
          event: command,
        },
      ]);
      expect(page.of('proceed')).toEqual([{ type: 'proceed', chain: 3, event: command }]);
    });

    it('refuses an event cadflow does not have, and a filter that is not plain values', async () => {
      const page = tab();
      await page.send(
        packages([
          pkg(
            'acme.a',
            `try { cadflow.events.on('command.runing', () => {}); } catch (e) { globalThis.unknown = e.code; }
             try { cadflow.events.on('place.changed', { place: ['partStudio'] }, () => {}); } catch (e) { globalThis.filter = e.code; }`,
          ),
        ]),
      );
      expect(page.worlds[0]?.context.unknown).toBe('unknown-event');
      expect(page.worlds[0]?.context.filter).toBe('invalid-args');
    });

    it('stops listening when asked, and when the package stops', async () => {
      const page = tab();
      await page.send(
        packages([
          pkg(
            'acme.a',
            "const stop = cadflow.events.on('document.opened', () => cadflow.log('opened')); cadflow.events.on('document.closed', () => cadflow.log('closed')); stop(); stop();",
          ),
        ]),
      );
      expect(page.of('listening').at(-1)?.listeners).toEqual([{ name: 'document.closed', filter: null }]);
      await page.send({ type: 'event', name: 'document.opened', event: { documentId: 'd1' } });
      await page.send({ type: 'event', name: 'document.closed', event: { documentId: 'd1' } });
      expect(page.of('log').map((m) => m.message)).toEqual(['closed']);
      await page.send(packages([]));
      expect(page.of('listening').at(-1)?.listeners).toEqual([]);
    });

    it('tells packages when the place changes, and watches the selection only while one listens', async () => {
      let place: 'none' | 'partStudio' | 'assembly' = 'partStudio';
      const watching: string[] = [];
      let select: (data: unknown) => void = () => {};
      const page = tab({
        place: () => place,
        watch: (kind, fn) => {
          watching.push(`start ${kind}`);
          select = fn;
          return () => watching.push(`stop ${kind}`);
        },
      });
      await page.send(
        packages([
          pkg(
            'acme.a',
            "cadflow.events.on('place.changed', (e) => cadflow.log(e.previous, 'to', e.place)); cadflow.events.on('selection.changed', (e) => cadflow.log('selected', e.ids.join()));",
          ),
        ]),
      );
      await vi.waitFor(() => expect(watching).toContain('start selection'));
      select({ ids: ['JDC', 'JHD'] });
      await page.settle();
      place = 'assembly';
      await page.send({ type: 'navigated' });
      expect(page.of('log').map((m) => m.message)).toEqual(['none to partStudio', 'selected JDC,JHD', 'partStudio to assembly']);
      expect(watching).toEqual(['start selection', 'stop selection', 'start selection']);
      await page.send(packages([]));
      expect(watching.at(-1)).toBe('stop selection');
    });

    it("refuses a filter the main process could not take, and past 500 filters tells it the events' names alone", async () => {
      const page = tab();
      await page.send(
        packages([
          pkg(
            'acme.a',
            `try { cadflow.events.on('place.changed', { x: NaN }, () => {}); } catch (e) { globalThis.nan = e.code; }
             for (let i = 0; i < 501; i++) cadflow.events.on('command.running', { command: 'acme.a.c' + i }, (e, next) => next());`,
          ),
        ]),
      );
      expect(page.worlds[0]?.context.nan).toBe('invalid-args');
      expect(page.of('listening').at(-1)?.listeners).toEqual([{ name: 'command.running', filter: null }]);
    });

    it('watches the model and selection while an outside program reads them, with no package listening, and sends each out', async () => {
      const watching: string[] = [];
      const told = new Map<string, (data: unknown) => void>();
      const page = tab({
        watch: (kind, fn) => {
          watching.push(`start ${kind}`);
          told.set(kind, fn);
          return () => watching.push(`stop ${kind}`);
        },
      });
      await page.send(packages([]));
      await page.send({ type: 'outside', events: ['model.changed', 'selection.changed'], packages: [] });
      await vi.waitFor(() => expect(watching).toEqual(['start selection', 'start model']));
      told.get('model')?.({ elementId: 'e1' });
      told.get('selection')?.({ ids: ['JDC'] });
      expect(page.of('watched')).toEqual([
        { type: 'watched', name: 'model.changed', event: { elementId: 'e1' } },
        { type: 'watched', name: 'selection.changed', event: { ids: ['JDC'] } },
      ]);
      await page.send({ type: 'outside', events: ['selection.changed'], packages: [] });
      expect(watching.at(-1)).toBe('stop model');
      told.get('model')?.({ elementId: 'e2' });
      expect(page.of('watched')).toHaveLength(2);
    });

    it('tells packages what is under the pointer at most once a frame, and only when it changed', async () => {
      const frames: (() => void)[] = [];
      vi.stubGlobal('requestAnimationFrame', (fn: () => void) => frames.push(fn));
      const frame = () => frames.splice(0).forEach((fn) => fn());
      let point: (data: unknown) => void = () => {};
      const page = tab({
        watch: (kind, fn) => {
          if (kind === 'pointer') point = fn;
          return () => {};
        },
      });
      try {
        await page.send(packages([pkg('acme.a', "cadflow.events.on('pointer.moved', (e) => cadflow.log('over', String(e.over)));")]));
        await vi.waitFor(() => expect(page.of('listening').at(-1)?.listeners).toEqual([{ name: 'pointer.moved', filter: null }]));
        point({ over: 'JHK' });
        point({ over: 'JHD' });
        expect(frames).toHaveLength(1);
        frame();
        point({ over: 'JHD' });
        frame();
        point({ over: null });
        frame();
        await page.settle();
        expect(page.of('log').map((m) => m.message)).toEqual(['over JHD', 'over null']);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('watches the model of the new tab when the person moves to another tab of the same kind', async () => {
      let element = 'e1';
      const watching: string[] = [];
      const page = tab({
        element: () => element,
        watch: (kind) => {
          watching.push(`start ${kind} ${element}`);
          return () => watching.push(`stop ${kind}`);
        },
      });
      await page.send(packages([pkg('acme.a', "cadflow.events.on('model.changed', () => {});")]));
      await vi.waitFor(() => expect(watching).toEqual(['start model e1']));
      element = 'e2';
      await page.send({ type: 'navigated' });
      expect(watching).toEqual(['start model e1', 'stop model', 'start model e2']);
    });
  });

  describe('calling each other', () => {
    // acme.a offers a function and sends two events of its own.
    const offers: Partial<PagePackage> = {
      functions: [
        {
          id: 'acme.a.count',
          description: 'Counts.',
          args: { type: 'object', properties: { view: { type: 'string', enum: ['top', 'front'] } }, required: ['view'] },
          result: { type: 'object', properties: { count: { type: 'integer' } }, required: ['count'] },
          errors: { 'no-parts': 'Nothing to count.' },
          host: false,
        },
        { id: 'acme.a.loose', description: 'Answers anything.', errors: {}, host: false },
        { id: 'acme.a.unhandled', description: 'Never handed over.', errors: {}, host: false },
      ],
      events: [
        { id: 'acme.a.turned', kind: 'after', description: 'Turned.', data: { type: 'object', properties: { view: { type: 'string' } }, required: ['view'] } },
        {
          id: 'acme.a.turning',
          kind: 'before',
          description: 'About to turn.',
          data: { type: 'object', properties: { view: { type: 'string' } }, required: ['view'] },
        },
      ],
    };
    const acme = `
      cadflow.functions.handle('acme.a.count', (args, info) => {
        if (args.view === 'front') { const error = new Error('No parts in front.'); error.code = 'no-parts'; throw error; }
        cadflow.log('called by', info.caller);
        return { count: 3 };
      });
      cadflow.functions.handle('acme.a.loose', (args) => {
        if (args.wrong) { const error = new Error('Not listed.'); error.code = 'not-listed'; throw error; }
        return args.answer;
      });`;
    const needsA = { needs: [{ id: 'acme.a', optional: false }] };
    // Runs `code` in package globex.b, which needs acme.a, and answers what it set as globalThis.out.
    async function from(code: string, list: PagePackage[] = [pkg('acme.a', acme, 1, offers)], more: Partial<PagePackage> = needsA) {
      const page = tab();
      await page.send(packages([...list, pkg('globex.b', `globalThis.out = (async () => { ${code} })();`, 1, more)]));
      const world = page.worlds.find((w) => w.name === 'globex.b');
      return { page, out: await (world?.context.out as Promise<unknown>) };
    }

    it('has no files, network or programs in page code, which only host code reaches', async () => {
      const { out } = await from(`
        const codes = [];
        for (const reach of [() => cadflow.files.read('parts.csv'), () => cadflow.net.fetch('https://example.com/'), () => cadflow.programs.run('git'), async () => cadflow.files.dataFolder()]) {
          try { await reach(); codes.push('reached'); } catch (e) { codes.push(e.code); }
        }
        return codes;`);
      expect(out).toEqual(['not-available', 'not-available', 'not-available', 'not-available']);
    });

    it("runs another package's command through the main process, and tells the command's code who ran it", async () => {
      const page = tab();
      await page.send(
        packages([
          pkg('acme.a', "cadflow.commands.handle('acme.a.go', (args, info) => info.package ?? 'the person');"),
          pkg('globex.b', "globalThis.out = cadflow.commands.run('acme.a.go', { n: 1 });", 1, needsA),
        ]),
      );
      const asked = page.of('commandCall')[0]!;
      expect(asked).toEqual({ type: 'commandCall', call: expect.any(Number), package: 'globex.b', revision: 1, command: 'acme.a.go', args: { n: 1 } });
      await page.send({ type: 'answer', call: asked.call, value: { result: 'ran' } });
      expect(await (page.worlds.find((w) => w.name === 'globex.b')?.context.out as Promise<unknown>)).toEqual({ result: 'ran' });
      await page.send({ type: 'run', call: 1, package: 'acme.a', command: 'acme.a.go', args: {}, from: 'globex.b' });
      await page.send({ type: 'run', call: 2, package: 'acme.a', command: 'acme.a.go', args: {} });
      expect(page.of('result')).toEqual([
        { type: 'result', call: 1, value: 'globex.b' },
        { type: 'result', call: 2, value: 'the person' },
      ]);
    });

    it('refuses a tab from page code, which runs a command in its own tab', async () => {
      const { page, out } = await from(codeOf("cadflow.commands.run('acme.a.go', {}, { tab: 101 })"));
      expect(out).toEqual({ code: 'invalid-args', message: 'Page code runs a command in its own tab, so it takes no tab.' });
      expect(page.of('commandCall')).toEqual([]);
    });

    it("reads no setting with settings.read in page code, which only a package's own tab does", async () => {
      const { out } = await from(`try { await cadflow.settings.read('globex.b.view'); return 'read'; } catch (e) { return e.code + ': ' + e.message; }`);
      expect(out).toMatch(/^not-available: .*own tab/);
    });

    it('calls a host function through the main process, which checks and answers it', async () => {
      const page = tab();
      const hostFunction = { id: 'acme.a.parts', description: 'Answers the parts.', errors: {}, host: true };
      await page.send({
        ...packages([pkg('globex.b', "globalThis.out = cadflow.functions.call('acme.a.parts', { n: 1 });", 1, needsA)]),
        hosts: [{ id: 'acme.a', name: 'Acme A', functions: [hostFunction] }],
      } as never);
      const asked = page.of('hostCall')[0]!;
      expect(asked).toEqual({ type: 'hostCall', call: expect.any(Number), package: 'globex.b', function: 'acme.a.parts', args: { n: 1 } });
      await page.send({ type: 'answer', call: asked.call, value: ['bolt'] });
      expect(await (page.worlds.find((w) => w.name === 'globex.b')?.context.out as Promise<unknown>)).toEqual(['bolt']);
    });

    it("calls another package's function and gets its typed answer, with the caller named to it", async () => {
      const { page, out } = await from("return await cadflow.functions.call('acme.a.count', { view: 'top' });");
      expect(out).toEqual({ count: 3 });
      expect(page.of('log').map((m) => `${m.package}: ${m.message}`)).toEqual(['acme.a: called by globex.b']);
    });

    it('gives typed errors: arguments that do not fit, its own listed error, any other error, and an answer that does not fit', async () => {
      expect((await from(codeOf("cadflow.functions.call('acme.a.count', { view: 'side' })"))).out).toEqual({
        code: 'invalid-args',
        message: expect.stringContaining('view'),
      });
      expect((await from(codeOf("cadflow.functions.call('acme.a.count', { view: 'front' })"))).out).toEqual({
        code: 'no-parts',
        message: 'No parts in front.',
      });
      expect((await from(codeOf("cadflow.functions.call('acme.a.loose', { wrong: true })"))).out).toEqual({
        code: 'invalid-args',
        message: expect.stringContaining('wrong'),
      });
      expect((await from(codeOf("cadflow.functions.call('acme.a.count', 'top')"))).out).toMatchObject({ code: 'invalid-args' });
    });

    it('keeps only the error codes the manifest lists, and refuses an answer the manifest does not allow', async () => {
      const loose = {
        ...offers,
        functions: [
          ...offers.functions!.slice(0, 1).map((f) => ({ ...f, id: 'acme.a.bad' })),
          {
            id: 'acme.a.loose',
            description: 'x',
            args: { type: 'object' as const, properties: { wrong: { type: 'boolean' as const } } },
            errors: {},
            host: false,
          },
        ],
      };
      const code =
        "cadflow.functions.handle('acme.a.bad', () => ({ count: 'many' })); cadflow.functions.handle('acme.a.loose', () => { const e = new Error('Not listed.'); e.code = 'not-listed'; throw e; });";
      const list = [pkg('acme.a', code, 1, loose)];
      expect((await from(codeOf("cadflow.functions.call('acme.a.loose', { wrong: true })"), list)).out).toEqual({ code: 'failed', message: 'Not listed.' });
      expect((await from(codeOf("cadflow.functions.call('acme.a.bad', { view: 'top' })"), list)).out).toEqual({
        code: 'failed',
        message: expect.stringContaining('count'),
      });
      // An answer of nothing reaches the caller as the null its manifest allows.
      const nothing = [
        pkg('acme.a', "cadflow.functions.handle('acme.a.none', () => {});", 1, {
          functions: [{ id: 'acme.a.none', description: 'x', result: { type: 'null' }, errors: {}, host: false }],
        }),
      ];
      expect((await from("return [await cadflow.functions.call('acme.a.none')];", nothing)).out).toEqual([null]);
    });

    it('says when the package is off, offers no such function, did not hand it over, or is not one the caller needs', async () => {
      expect((await from(codeOf("cadflow.functions.call('acme.a.count', { view: 'top' })"), [])).out).toMatchObject({ code: 'package-off' });
      expect((await from(codeOf("cadflow.functions.call('acme.a.nothing')"))).out).toMatchObject({ code: 'function-not-found' });
      expect((await from(codeOf("cadflow.functions.call('acme.a.unhandled')"))).out).toMatchObject({ code: 'no-handler' });
      expect((await from(codeOf("cadflow.functions.call('acme.a.count', { view: 'top' })"), undefined, {})).out).toMatchObject({
        code: 'not-needed',
        message: expect.stringContaining('needs'),
      });
    });

    it('offers the toolkit the same way, under the name cadflow', async () => {
      const { out } = await from(
        "return [await cadflow.functions.call('cadflow.view.fit'), await cadflow.functions.call('cadflow.nothing').catch((e) => e.code), await cadflow.functions.call('cadflow.step.stop').catch((e) => e.code)];",
        [],
        {},
      );
      // Stopping a step is the person's, through Stop what is running, never a package's.
      expect(out).toEqual(['toolkit answer', 'function-not-found', 'function-not-found']);
    });

    it("refuses to take a function that is not the package's own, or not in its manifest", async () => {
      const { out } = await from(
        "const codes = []; for (const id of ['acme.a.count', 'globex.b.nothing']) { try { cadflow.functions.handle(id, () => 1); } catch (e) { codes.push(e.code); } } return codes;",
      );
      expect(out).toEqual(['not-yours', 'function-not-found']);
    });

    it('runs a function for an outside program, naming the caller outside', async () => {
      const page = tab();
      await page.send(packages([pkg('acme.a', acme, 1, offers)]));
      await page.send({ type: 'call', call: 4, function: 'acme.a.count', args: { view: 'top' } });
      await page.send({ type: 'call', call: 5, function: 'acme.a.count', args: { view: 'front' } });
      expect(page.of('result')).toEqual([{ type: 'result', call: 4, value: { count: 3 } }]);
      expect(page.of('error')).toEqual([{ type: 'error', call: 5, code: 'no-parts', message: 'No parts in front.' }]);
      expect(page.of('log').map((m) => m.message)).toEqual(['called by outside']);
    });

    it('runs the toolkit for an outside program, as it does for a package', async () => {
      const page = tab();
      await page.send(packages([]));
      await page.send({ type: 'call', call: 6, function: 'cadflow.view.fit', args: {} });
      await page.send({ type: 'call', call: 7, function: 'cadflow.nothing', args: {} });
      expect(page.of('result')).toEqual([{ type: 'result', call: 6, value: 'toolkit answer' }]);
      expect(page.of('error')).toEqual([expect.objectContaining({ type: 'error', call: 7, code: 'function-not-found' })]);
    });

    it("sends a package's own after-event to the packages that listen, with their filters", async () => {
      const listen = "cadflow.events.on('acme.a.turned', { view: 'top' }, (event) => cadflow.log('heard', event.view));";
      const emit = "cadflow.commands.handle('acme.a.go', async (args) => cadflow.events.emit('acme.a.turned', { view: args.view }));";
      const page = tab();
      await page.send(packages([pkg('acme.a', emit, 1, offers), pkg('globex.b', listen, 1, needsA)]));
      await page.send({ type: 'run', call: 1, package: 'acme.a', command: 'acme.a.go', args: { view: 'top' } });
      await page.send({ type: 'run', call: 2, package: 'acme.a', command: 'acme.a.go', args: { view: 'front' } });
      expect(page.of('log').map((m) => `${m.package}: ${m.message}`)).toEqual(['globex.b: heard top']);
      // It answers what the types say: an Emitted, with nothing stopped.
      expect(page.of('result').map((m) => m.value)).toEqual([{}, {}]);
    });

    it("runs a package's own before-event through the chain, in the person's order, which can change or stop it", async () => {
      const code = `globalThis.turn = (view) => cadflow.events.emit('acme.a.turning', { view }, async (event) => { cadflow.log('turned', event.view); return { view: event.view }; });`;
      const change = "cadflow.events.on('acme.a.turning', (event, next) => { cadflow.log('first'); return next({ view: 'top' }); });";
      const stop = "cadflow.events.on('acme.a.turning', { view: 'top' }, () => ({ held: true }));";
      const page = tab();
      await page.send(packages([pkg('globex.b', change, 1, needsA), pkg('initech.c', stop, 1, needsA), pkg('acme.a', code, 1, offers)]));
      const turn = page.worlds.find((w) => w.name === 'acme.a')?.context.turn as (view: string) => Promise<unknown>;
      expect(await turn('top')).toEqual({ value: { held: true }, stoppedBy: 'initech.c' });
      expect(page.of('log').map((m) => m.message)).toEqual(['first']);
      // Moved: initech runs first and stops it before globex hears it.
      await page.send(packages([pkg('initech.c', stop, 1, needsA), pkg('globex.b', change, 1, needsA), pkg('acme.a', code, 1, offers)]));
      expect(await turn('top')).toEqual({ value: { held: true }, stoppedBy: 'initech.c' });
      expect(page.of('log').map((m) => m.message)).toEqual(['first']);
      // Filters fit the event as it starts: initech's does not, and globex changes the view.
      expect(await turn('front')).toEqual({ value: { view: 'top' } });
      expect(page.of('log').map((m) => m.message)).toEqual(['first', 'first', 'turned top']);
    });

    it("sends a package's own events out while an outside program hears that package: a before-event once it goes ahead, as changed", async () => {
      const code = `cadflow.commands.handle('acme.a.go', async (args) => cadflow.events.emit('acme.a.turned', { view: args.view }));
        globalThis.turn = (view) => cadflow.events.emit('acme.a.turning', { view }, async (event) => ({ view: event.view }));`;
      const change = "cadflow.events.on('acme.a.turning', (event, next) => event.view === 'stop' ? { held: true } : next({ view: 'top' }));";
      const page = tab();
      await page.send(packages([pkg('globex.b', change, 1, needsA), pkg('acme.a', code, 1, offers)]));
      const turn = page.worlds.find((w) => w.name === 'acme.a')?.context.turn as (view: string) => Promise<unknown>;
      await page.send({ type: 'run', call: 1, package: 'acme.a', command: 'acme.a.go', args: { view: 'top' } });
      expect(page.of('packageEvent')).toEqual([]);
      await page.send({ type: 'outside', events: [], packages: ['acme.a'] });
      await page.send({ type: 'run', call: 2, package: 'acme.a', command: 'acme.a.go', args: { view: 'front' } });
      await turn('front');
      await turn('stop');
      expect(page.of('packageEvent')).toEqual([
        { type: 'packageEvent', package: 'acme.a', name: 'acme.a.turned', event: { view: 'front' } },
        { type: 'packageEvent', package: 'acme.a', name: 'acme.a.turning', event: { view: 'top' } },
      ]);
    });

    it("refuses to send an event that is not the package's own, or does not fit its manifest", async () => {
      const page = tab();
      const code = `globalThis.out = Promise.all([
        cadflow.events.emit('place.changed', {}).catch((e) => e.code),
        cadflow.events.emit('acme.a.nothing', {}).catch((e) => e.code),
        cadflow.events.emit('acme.a.turned', { view: 1 }).catch((e) => e.code),
        cadflow.events.emit('acme.a.turning', { view: 'top' }).catch((e) => e.code),
      ]);`;
      await page.send(packages([pkg('acme.a', code, 1, offers)]));
      expect(await (page.worlds[0]?.context.out as Promise<unknown>)).toEqual(['not-yours', 'unknown-event', 'invalid-args', 'invalid-args']);
    });

    it("hears a package's events only when it needs that package, and quietly while that package is off", async () => {
      const listen =
        "globalThis.out = ['acme.a.turned', 'acme.a.nothing', 'initech.c.done'].map((name) => { try { cadflow.events.on(name, () => {}); return 'ok'; } catch (e) { return e.code; } });";
      const tabPage = tab();
      await tabPage.send(packages([pkg('acme.a', acme, 1, offers), pkg('globex.b', listen, 1, { needs: [{ id: 'initech.c', optional: true }] })]));
      expect(tabPage.worlds.find((w) => w.name === 'globex.b')?.context.out).toEqual(['not-needed', 'not-needed', 'ok']);
      const needing = tab();
      await needing.send(
        packages([
          pkg('acme.a', acme, 1, offers),
          pkg('globex.b', listen, 1, {
            needs: [
              { id: 'acme.a', optional: false },
              { id: 'initech.c', optional: true },
            ],
          }),
        ]),
      );
      expect(needing.worlds.find((w) => w.name === 'globex.b')?.context.out).toEqual(['ok', 'unknown-event', 'ok']);
    });

    it('tries code that failed to start again once its package left the tab and came back, as when turned off and on', async () => {
      const page = tab();
      const failing = pkg('acme.a', 'missing();', 1, offers);
      await page.send(packages([failing]));
      await page.send(packages([failing]));
      expect(page.of('failed')).toHaveLength(1);
      await page.send(packages([]));
      await page.send(packages([failing]));
      expect(page.of('failed')).toHaveLength(2);
    });

    it('starts a package after the packages it needs, and not at all when a package it requires failed to start', async () => {
      const page = tab();
      await page.send(packages([pkg('globex.b', "cadflow.log('b starts');", 1, needsA), pkg('acme.a', "cadflow.log('a starts');", 1, offers)]));
      expect(page.of('log').map((m) => m.message)).toEqual(['a starts', 'b starts']);
      const broken = tab();
      await broken.send(packages([pkg('globex.b', "cadflow.log('b starts');", 1, needsA), pkg('acme.a', 'missing();', 1, offers)]));
      expect(broken.of('log')).toEqual([]);
      expect(broken.of('failed')).toEqual([
        expect.objectContaining({ package: 'acme.a' }),
        { type: 'failed', package: 'globex.b', revision: 1, message: 'It needs acme.a, which did not start in this tab.' },
      ]);
      // An optional package that fails does not hold it back.
      const optional = tab();
      await optional.send(
        packages([pkg('globex.b', "cadflow.log('b starts');", 1, { needs: [{ id: 'acme.a', optional: true }] }), pkg('acme.a', 'missing();', 1, offers)]),
      );
      expect(optional.of('log').map((m) => m.message)).toEqual(['b starts']);
    });
  });

  describe('changing the model', () => {
    const extrude = [{ add: { type: 'extrude', parameters: { depth: '25 mm' } } }];
    // A tab whose toolkit records the plans it was asked to send. Each package's code runs in order,
    // and acme.a's sets globalThis.out to what its change answered.
    async function changing(handlers: string, change = `cadflow.partStudio.change(${JSON.stringify(extrude)})`) {
      const plans: unknown[] = [];
      const page = tab({ element: () => 'e1', call: (name: string, args: unknown) => (plans.push({ name, args }), { value: { added: ['F1'], refs: {} } }) });
      await page.send(packages([pkg('globex.b', handlers), pkg('acme.a', `globalThis.out = (async () => { ${codeOf(change)} })();`)]));
      const out = await (page.worlds.find((w) => w.name === 'acme.a')?.context.out as Promise<unknown>);
      return { plans, out, page };
    }

    it('sends a step through the model.changing chain, which can change it before it goes', async () => {
      const { plans, out } = await changing(`
        cadflow.events.on('model.changing', { package: 'acme.a' }, (event, next) => {
          cadflow.log('changing', event.changes.length);
          return next({ ...event, changes: event.changes.map((c) => ({ add: { ...c.add, parameters: { depth: '10 mm' } } })) });
        });`);
      expect(out).toEqual({ added: ['F1'], refs: {} });
      expect(plans).toEqual([
        {
          name: 'partStudio.change',
          args: {
            plan: [{ add: { type: 'extrude', parameters: { depth: { text: '10 mm' } } } }],
            elementId: 'e1',
            by: 'acme.a',
            progress: expect.any(Function),
          },
        },
      ]);
    });

    it('sends a step with the tab given, for the toolkit to check it is the tab on screen', async () => {
      const plans: unknown[] = [];
      const page = tab({ element: () => 'a1', call: (name: string, args: unknown) => (plans.push({ name, args }), { value: { added: [], refs: {} } }) });
      await page.send(packages([pkg('acme.a', "globalThis.out = cadflow.partStudio.change([{ add: { type: 'extrude' } }], { tab: 'e2' });")]));
      expect(await (page.worlds.find((w) => w.name === 'acme.a')?.context.out as Promise<unknown>)).toEqual({ added: [], refs: {} });
      expect(plans).toEqual([
        {
          name: 'partStudio.change',
          args: { plan: [{ add: { type: 'extrude', parameters: {} } }], elementId: 'a1', by: 'acme.a', progress: expect.any(Function), tab: 'e2' },
        },
      ]);
    });

    it("sends an outside program's step through the same chain, as the package outside", async () => {
      const plans: unknown[] = [];
      const page = tab({ element: () => 'e1', call: (name: string, args: unknown) => (plans.push({ name, args }), { value: { added: ['F1'], refs: {} } }) });
      await page.send(
        packages([pkg('globex.b', "cadflow.events.on('model.changing', (event, next) => { cadflow.log('changing for', event.package); return next(); });")]),
      );
      await page.send({ type: 'call', call: 1, function: 'cadflow.partStudio.change', args: { changes: extrude } });
      await vi.waitFor(() => expect(page.of('result')).toEqual([{ type: 'result', call: 1, value: { added: ['F1'], refs: {} } }]));
      expect(page.of('log').map((m) => m.message)).toEqual(['changing for outside']);
      expect(plans).toEqual([
        {
          name: 'partStudio.change',
          args: {
            plan: [{ add: { type: 'extrude', parameters: { depth: { text: '25 mm' } } } }],
            elementId: 'e1',
            by: 'outside control',
            progress: expect.any(Function),
          },
        },
      ]);
    });

    // Asked for before Onshape opens the document, a step waits, and is bound to the tab that opens.
    it('holds a step asked for before the document opens, then sends it to the tab that opens', async () => {
      vi.useFakeTimers();
      try {
        let open = false;
        const plans: unknown[] = [];
        const page = tab({
          ready: () => open,
          element: () => (open ? 'e1' : null),
          call: (name: string, args: unknown) => (plans.push({ name, args }), { value: { added: ['F1'], refs: {} } }),
        });
        await step(page.send(packages([])));
        await step(page.send({ type: 'call', call: 1, function: 'cadflow.partStudio.change', args: { changes: extrude } }), 2000);
        expect([plans, page.of('result'), page.of('error')]).toEqual([[], [], []]);
        open = true;
        await vi.advanceTimersByTimeAsync(1000);
        expect(page.of('result')).toEqual([{ type: 'result', call: 1, value: { added: ['F1'], refs: {} } }]);
        expect(plans).toEqual([{ name: 'partStudio.change', args: expect.objectContaining({ elementId: 'e1' }) }]);
      } finally {
        vi.useRealTimers();
      }
    });

    // Where it goes is looked at only once the document is open: a step that never gets there is
    // told to no package and asked of no one.
    it('holds a step asked for before the document opens, and fails it when the tab leaves, with no package told and nothing asked', async () => {
      vi.useFakeTimers();
      try {
        const aims: unknown[] = [];
        const sent: string[] = [];
        const heard = [pkg('globex.b', "cadflow.events.on('model.changing', (event, next) => { cadflow.log('heard of it'); return next(); });")];
        const page = tab({
          ready: () => false,
          element: () => null,
          aim: (args) => (aims.push(args), { value: null }),
          call: (name: string) => (sent.push(name), { value: { added: ['F1'], refs: {} } }),
        });
        await step(page.send(packages(heard)));
        await step(page.send({ type: 'call', call: 1, function: 'cadflow.partStudio.change', args: { changes: extrude, tab: 'e1' }, outside: ['p1'] }), 2000);
        expect(page.of('error')).toEqual([]);
        await step(page.send({ ...packages(heard), onshape: false } as MainToPage));
        expect(page.of('error')).toEqual([
          expect.objectContaining({ call: 1, code: 'failed', message: 'partStudio.change did nothing: the tab left the document before Onshape opened it.' }),
        ]);
        expect([aims, sent, page.of('ask'), page.of('log')]).toEqual([[], [], [], []]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('refuses a step that cannot go where it is sent before any package hears of it or anyone is asked', async () => {
      const aims: unknown[] = [];
      const sent: string[] = [];
      const refused = {
        code: 'wrong-place',
        message: 'partStudio.change changes only the tab on screen, and e2 is not on screen, so nothing was changed. Open it, then send the step.',
      };
      const page = tab({
        element: () => 'e1',
        workspace: () => 'w1',
        aim: (args) => (aims.push(args), { error: refused }),
        call: (name: string) => (sent.push(name), { value: { added: ['F1'], refs: {} } }),
      });
      await page.send(
        packages([
          pkg('globex.b', "cadflow.events.on('model.changing', (event, next) => { cadflow.log('heard of it'); return next(); });"),
          pkg(
            'acme.a',
            `globalThis.out = (async () => { ${codeOf(`cadflow.partStudio.change(${JSON.stringify(extrude)}, { tab: 'e2' })`)} })(); globalThis.inParts = (async () => { ${codeOf(`cadflow.partStudio.change(async (step) => { globalThis.ran = true; await step.change(${JSON.stringify(extrude)}); }, { tab: 'e2' })`)} })();`,
          ),
        ]),
      );
      const world = page.worlds.find((w) => w.name === 'acme.a')!.context;
      expect(await (world.out as Promise<unknown>)).toEqual(refused);
      expect(await (world.inParts as Promise<unknown>)).toEqual(refused);
      expect(world.ran).toBeUndefined();
      // An outside program's step would be asked about.
      await page.send({ type: 'call', call: 1, function: 'cadflow.partStudio.change', args: { changes: extrude, tab: 'e2' }, outside: ['p1'] });
      await vi.waitFor(() => expect(page.of('error')).toEqual([{ type: 'error', call: 1, ...refused }]));
      expect(page.of('ask')).toEqual([]);
      expect(page.of('log')).toEqual([]);
      expect(sent).toEqual([]);
      expect(aims).toEqual([
        { change: 'partStudio.change', elementId: 'e1', workspaceId: 'w1', tab: 'e2' },
        { change: 'partStudio.change', elementId: 'e1', workspaceId: 'w1', tab: 'e2' },
        { change: 'partStudio.change', elementId: 'e1', workspaceId: 'w1', tab: 'e2' },
      ]);
    });

    describe('a step in parts', () => {
      // A toolkit that sends each part it gets, answering each with the id it made, as onshapeChanges does.
      function parts() {
        const plans: unknown[] = [];
        const page = tab({
          element: () => 'e1',
          call: (async (name: string, args: { plan: unknown; more: (result: unknown) => Promise<unknown> }) => {
            plans.push(args.plan);
            const added: string[] = [];
            for (let part: unknown = { plan: args.plan }; ;) {
              added.push(`F${added.length + 1}`);
              part = await args.more({ added: [added.at(-1)], refs: {} });
              if (part === null) return { value: { added, refs: {} } };
              if ((part as { error?: unknown }).error) return part;
              plans.push((part as { plan: unknown }).plan);
            }
          }) as never,
        });
        return { page, plans };
      }
      const run = async (page: ReturnType<typeof tab>, code: string, handlers = '') => {
        await page.send(packages([pkg('globex.b', handlers), pkg('acme.a', `globalThis.out = (async () => { ${codeOf(code)} })();`)]));
        return page.worlds.find((w) => w.name === 'acme.a')?.context.out as Promise<unknown>;
      };

      // A step the person opened, whose package lets programs send it parts: each part is asked about
      // for whoever works in the tab as it is sent, and the toolkit's minute stops while it waits.
      function forPrograms() {
        const plans: unknown[] = [];
        const clock = { held: 0, resumed: 0 };
        const page = tab({
          element: () => 'e1',
          call: ((name: string, args: { plan: unknown; more: (result: unknown, hold: () => () => void) => Promise<unknown> }) => {
            if (name === 'document.name') return { value: 'Arm' };
            if (name === 'view.endEffects') return { value: null };
            return (async () => {
              plans.push(args.plan);
              for (;;) {
                const part = await args.more({ added: ['F1'], refs: {} }, () => (clock.held++, () => void clock.resumed++));
                if (part === null) return { value: { added: ['F1'], refs: {} } };
                if ((part as { error?: unknown }).error) return part;
                plans.push((part as { plan: unknown }).plan);
              }
            })();
          }) as never,
        });
        const open = async (handlers = '') => {
          const code = `cadflow.functions.handle('acme.a.nudge', async () => (await globalThis.send([{ add: { type: 'extrude', parameters: { depth: '5 mm' } } }]), 'nudged'));
            globalThis.step = cadflow.partStudio.change(async (step) => {
              globalThis.send = (changes) => step.change(changes);
              await step.change([{ add: { type: 'extrude' } }]);
              await new Promise((done) => (globalThis.finish = done));
            });`;
          await page.send(
            packages([pkg('globex.b', handlers), pkg('acme.a', code, 1, { functions: [{ id: 'acme.a.nudge', description: 'Nudges', errors: {} }] as never })]),
          );
          const world = page.worlds.find((w) => w.name === 'acme.a')!.context;
          await vi.waitFor(() => expect(plans).toHaveLength(1));
          return world;
        };
        return { page, plans, clock, open };
      }

      it("asks about a part a program's call sends to a step the person opened, and stops the step's minute meanwhile", async () => {
        const { page, plans, clock, open } = forPrograms();
        const world = await open();
        expect(page.of('ask')).toEqual([]);
        await page.send({ type: 'call', call: 1, function: 'acme.a.nudge', args: {}, outside: ['p1'] });
        await vi.waitFor(() => expect(page.of('ask')).toEqual([expect.objectContaining({ programs: ['p1'], what: ['Add extrude'] })]));
        expect(plans).toHaveLength(1);
        expect(clock.held).toBe(1);
        await page.send({ type: 'answered', ask: page.of('ask')[0]!.ask, allowed: true });
        await vi.waitFor(() => expect(page.of('result')).toEqual([{ type: 'result', call: 1, value: 'nudged' }]));
        expect(plans).toHaveLength(2);
        (world.finish as () => void)();
        expect(await (world.step as Promise<unknown>)).toEqual({ added: ['F1'], refs: {} });
      });

      it('sends no part of a step once its package has stopped, as when it is turned off', async () => {
        const { page, plans, open } = forPrograms();
        const world = await open();
        const step = (world.step as Promise<unknown>).catch((error: { code: string }) => error.code);
        await page.send(packages([pkg('globex.b', '')]));
        expect(await step).toBe('off');
        const sent = (world.send as (changes: unknown) => Promise<unknown>)([{ add: { type: 'extrude' } }]);
        expect(await sent.catch((error: { code: string }) => error.code)).toBe('off');
        expect(plans).toHaveLength(1);
      });

      it('sends no part the person allows after its package stopped, and takes the question back', async () => {
        const { page, plans, open } = forPrograms();
        const world = await open();
        (world.step as Promise<unknown>).catch(() => {});
        await page.send({ type: 'call', call: 1, function: 'acme.a.nudge', args: {}, outside: ['p1'] });
        await vi.waitFor(() => expect(page.of('ask')).toHaveLength(1));
        const ask = page.of('ask')[0]!.ask;
        await page.send(packages([pkg('globex.b', '')]));
        expect(page.of('unask')).toEqual([{ type: 'unask', ask }]);
        await page.send({ type: 'answered', ask, allowed: true });
        await vi.waitFor(() => expect(page.of('error')).toEqual([expect.objectContaining({ call: 1 })]));
        expect(plans).toHaveLength(1);
      });

      it('lets the toolkit go when the package stops, whether between parts or while one is made', async () => {
        for (const midPart of [false, true]) {
          let land: (() => void) | undefined;
          let asked = false;
          const outcome: unknown[] = [];
          const page = tab({
            element: () => 'e1',
            call: ((name: string, args: { more: (result: unknown, hold: () => () => void) => Promise<unknown> }) => {
              if (name !== 'partStudio.change') return { value: null };
              return (async () => {
                if (midPart) await new Promise<void>((done) => (land = done));
                asked = true;
                const part = await args.more({ added: ['F1'], refs: {} }, () => () => {});
                outcome.push(part);
                return part ?? { value: { added: ['F1'], refs: {} } };
              })();
            }) as never,
          });
          // The function keeps on after its part fails, as a retry loop would, so only the stop can end the step.
          await page.send(
            packages([
              pkg(
                'acme.a',
                "globalThis.step = cadflow.partStudio.change(async (step) => { try { await step.change([{ add: { type: 'extrude' } }]); } catch {} await new Promise((done) => setTimeout(done, 60_000)); });",
              ),
            ]),
          );
          const step = (page.worlds.find((w) => w.name === 'acme.a')!.context.step as Promise<unknown>).catch((error: { code: string }) => error.code);
          await vi.waitFor(() => expect(midPart ? land : asked).toBeTruthy());
          await page.send(packages([]));
          land?.();
          await vi.waitFor(() => expect(outcome).toEqual([{ error: expect.objectContaining({ code: 'off' }) }]));
          expect(await step).toBe('off');
        }
      });

      it('ends a step whose package stops before its first part, so the package can change the model once it runs again', async () => {
        const page = tab({ element: () => 'e1', call: () => ({ value: { added: ['F1'], refs: {} } }) });
        await page.send(
          packages([pkg('acme.a', 'globalThis.step = cadflow.partStudio.change(async () => { await new Promise((done) => setTimeout(done, 60_000)); });')]),
        );
        const first = (page.worlds.find((w) => w.name === 'acme.a')!.context.step as Promise<unknown>).catch((error: { code: string }) => error.code);
        await page.send(packages([]));
        expect(await first).toBe('off');
        await page.send(
          packages([pkg('acme.a', "globalThis.out = cadflow.partStudio.change([{ add: { type: 'extrude' } }]).then(() => 'changed', (error) => error.code);")]),
        );
        const second = page.worlds.filter((w) => w.name === 'acme.a').at(-1)!.context;
        expect(await (second.out as Promise<unknown>)).toBe('changed');
      });

      it("stops the step's minute again for a part sent after the person refused one", async () => {
        const { page, plans, clock, open } = forPrograms();
        const world = await open();
        await page.send({ type: 'call', call: 1, function: 'acme.a.nudge', args: {}, outside: ['p1'] });
        await vi.waitFor(() => expect(page.of('ask')).toHaveLength(1));
        await page.send({ type: 'answered', ask: page.of('ask')[0]!.ask, allowed: false });
        await vi.waitFor(() => expect(clock.resumed).toBe(1));
        // The program tries again: its part waits for the person with the minute stopped.
        await page.send({ type: 'call', call: 2, function: 'acme.a.nudge', args: {}, outside: ['p1'] });
        await vi.waitFor(() => expect(page.of('ask')).toHaveLength(2));
        expect(clock.held).toBe(2);
        await page.send({ type: 'answered', ask: page.of('ask')[1]!.ask, allowed: true });
        await vi.waitFor(() => expect(plans).toHaveLength(2));
        (world.finish as () => void)();
        await world.step;
      });

      it('does not ask about a part whose step ended before its question went out', async () => {
        const { page, plans, open } = forPrograms();
        // A handler holds the program's part in the chain while the step ends.
        const world = await open(
          "cadflow.events.on('model.changing', async (event, next) => { if (JSON.stringify(event.changes).includes('5 mm')) await new Promise((done) => (globalThis.release = done)); return next(); });",
        );
        await page.send({ type: 'call', call: 1, function: 'acme.a.nudge', args: {}, outside: ['p1'] });
        const globex = page.worlds.find((w) => w.name === 'globex.b')!.context;
        await vi.waitFor(() => expect(globex.release).toEqual(expect.any(Function)));
        (world.finish as () => void)();
        await world.step;
        (globex.release as () => void)();
        await vi.waitFor(() => expect(page.of('error').some((m) => m.call === 1)).toBe(true));
        expect(page.of('ask')).toEqual([]);
        expect(plans).toHaveLength(1);
      });

      it('takes back the ask of a part whose step ends while it waits, and its minute runs again if refused', async () => {
        const { page, plans, clock, open } = forPrograms();
        const world = await open();
        await page.send({ type: 'call', call: 1, function: 'acme.a.nudge', args: {}, outside: ['p1'] });
        await vi.waitFor(() => expect(page.of('ask')).toHaveLength(1));
        (world.finish as () => void)();
        const ask = page.of('ask')[0]!.ask;
        await vi.waitFor(() => expect(page.of('unask')).toEqual([{ type: 'unask', ask }]));
        await page.send({ type: 'answered', ask, allowed: false, reason: 'The change ended before you answered, so nothing was sent.' });
        // The part's function hears that nothing was sent, and the step ended as its function did.
        await vi.waitFor(() =>
          expect(page.of('error')).toEqual([
            expect.objectContaining({ call: 1, code: 'refused', message: 'The change ended before you answered, so nothing was sent.' }),
          ]),
        );
        expect(await (world.step as Promise<unknown>)).toEqual({ added: ['F1'], refs: {} });
        expect(plans).toHaveLength(1);
        expect(clock.resumed).toBe(1);
      });

      it('sends each part through model.changing as one step, answering each part and then the whole', async () => {
        const { page, plans } = parts();
        const out = await run(
          page,
          `cadflow.partStudio.change(async (step) => {
            const first = await step.change([{ add: { type: 'extrude', parameters: { depth: '25 mm' } } }]);
            cadflow.log('first', first.added[0]);
            await step.change([{ add: { type: 'extrude', parameters: { depth: '5 mm' } } }]);
          })`,
          "cadflow.events.on('model.changing', (event, next) => { cadflow.log('changing', event.changes.length); return next(); });",
        );
        expect(await out).toEqual({ added: ['F1', 'F2'], refs: {} });
        expect(plans).toHaveLength(2);
        expect(page.of('log').map((m) => m.message)).toEqual(['changing 1', 'first F1', 'changing 1']);
      });

      it('fails the whole step with what the function threw, and refuses a step of its own inside it', async () => {
        const { page } = parts();
        const out = await run(
          page,
          `cadflow.partStudio.change(async (step) => {
            await step.change([{ add: { type: 'extrude' } }]);
            const inner = await cadflow.partStudio.change([{ add: { type: 'extrude' } }]).catch((e) => e.code);
            const undo = await cadflow.onshape.undo().catch((e) => e.code);
            cadflow.log('inner', inner, undo);
            throw Object.assign(new Error('No parts to mate.'), { code: 'no-parts' });
          })`,
        );
        expect(await out).toEqual({ code: 'no-parts', message: 'No parts to mate.' });
        expect(page.of('log').map((m) => m.message)).toEqual(['inner busy busy']);
      });

      it('answers a stop at once while a handler holds the next part, and that part gets the stop', async () => {
        let stop: (answer: unknown) => void = () => {};
        const page = tab({
          element: () => 'e1',
          call: ((name: string, args: { more: (result: unknown) => Promise<unknown> }) => {
            if (name !== 'partStudio.change') return { value: null };
            void args.more({ added: ['F1'], refs: {} });
            return new Promise((resolve) => (stop = resolve));
          }) as never,
        });
        // Not awaited: the answer comes only once the step is stopped.
        void run(
          page,
          `cadflow.partStudio.change(async (step) => {
            await step.change([{ add: { type: 'extrude' } }]);
            const second = await step.change([{ add: { type: 'extrude' } }]).catch((e) => e.code);
            cadflow.log('second', second);
          })`,
          "cadflow.events.on('model.changing', async (event, next) => { globalThis.seen = (globalThis.seen ?? 0) + 1; if (globalThis.seen === 2) await new Promise((resolve) => (globalThis.release = resolve)); return next(); });",
        );
        const handlers = page.worlds.find((w) => w.name === 'globex.b')!.context as { release?: () => void };
        await vi.waitFor(() => expect(handlers.release).toBeDefined());
        const out = page.worlds.find((w) => w.name === 'acme.a')!.context.out as Promise<unknown>;
        stop({ error: { code: 'canceled', message: 'Stopped after 1 of 1 changes. cadflow took them back.' } });
        expect(await out).toEqual({ code: 'canceled', message: 'Stopped after 1 of 1 changes. cadflow took them back.' });
        handlers.release!();
        await vi.waitFor(() => expect(page.of('log').map((m) => m.message)).toEqual(['second canceled']));
      });

      it('answers a stop while the function waits between parts, and then takes plain changes again', async () => {
        let stop: (answer: unknown) => void = () => {};
        const page = tab({
          element: () => 'e1',
          call: ((name: string, args: { more?: (result: unknown) => Promise<unknown> }) => {
            if (name !== 'partStudio.change') return { value: null };
            if (!args.more) return { value: { added: ['F2'], refs: {} } };
            void args.more({ added: ['F1'], refs: {} });
            return new Promise((resolve) => (stop = resolve));
          }) as never,
        });
        void run(
          page,
          `cadflow.partStudio.change(async (step) => {
            await step.change([{ add: { type: 'extrude' } }]);
            globalThis.waiting = true;
            await new Promise(() => {});
          })`,
        );
        const world = page.worlds.find((w) => w.name === 'acme.a')!.context as { waiting?: boolean; out?: Promise<unknown> };
        await vi.waitFor(() => expect(world.waiting).toBe(true));
        stop({ error: { code: 'canceled', message: 'Stopped after 1 of 1 changes. cadflow took them back.' } });
        expect(await world.out).toMatchObject({ code: 'canceled' });
        // The function never returns, yet the package is no longer held in a step in parts.
        const after = runInContext(`cadflow.partStudio.change([{ add: { type: 'extrude' } }])`, world) as Promise<unknown>;
        expect(await after).toEqual({ added: ['F2'], refs: {} });
      });

      it('answers nothing added, and sends nothing, when the function sends no part', async () => {
        const { page, plans } = parts();
        expect(await run(page, 'cadflow.partStudio.change(async () => {})')).toEqual({ added: [], refs: {} });
        expect(plans).toEqual([]);
      });
    });

    it('tells the main process how far a running step has got, and passes on a stop', async () => {
      const calls: string[] = [];
      let finish: (answer: unknown) => void = () => {};
      const page = tab({
        element: () => 'e1',
        call: (name: string, args: unknown) => {
          calls.push(name);
          if (name === 'step.stop') return { value: { stopped: true } };
          const { progress } = args as { progress: (done: number, of: number) => void };
          progress(0, 3);
          progress(1, 3);
          return new Promise((resolve) => (finish = resolve)) as never;
        },
      });
      await page.send(packages([pkg('acme.a', `globalThis.out = (async () => { ${codeOf(`cadflow.partStudio.change(${JSON.stringify(extrude)})`)} })();`)]));
      await vi.waitFor(() => expect(page.of('step')).toHaveLength(2));
      expect(page.of('step')).toEqual([
        { type: 'step', step: { package: 'acme.a', place: 'partStudio', done: 0, of: 3 } },
        { type: 'step', step: { package: 'acme.a', place: 'partStudio', done: 1, of: 3 } },
      ]);
      await page.send({ type: 'stopStep' });
      expect(calls).toEqual(['partStudio.change', 'step.stop']);
      finish({ error: { code: 'canceled', message: 'Stopped after 1 of 3 changes. cadflow took them back.' } });
      expect(await (page.worlds[0]?.context.out as Promise<unknown>)).toEqual({
        code: 'canceled',
        message: 'Stopped after 1 of 3 changes. cadflow took them back.',
      });
      expect(page.of('step').at(-1)).toEqual({ type: 'step', step: null });
    });

    it("says which programs a package's step is for, and none for the person's own while a program only reads", async () => {
      let finish: (answer: unknown) => void = () => {};
      const page = tab({
        element: () => 'e1',
        call: (name: string, args: unknown) => {
          if (name === 'document.info') return new Promise(() => {}) as never;
          if (name !== 'partStudio.change') return { value: null };
          (args as { progress: (done: number, of: number) => void }).progress(0, 1);
          return new Promise((resolve) => (finish = resolve)) as never;
        },
      });
      const code = `cadflow.functions.handle('acme.a.nudge', async () => (await cadflow.partStudio.change(globalThis.plan), 'nudged')); globalThis.own = () => void cadflow.partStudio.change(globalThis.plan).catch(() => {});`;
      await page.send(packages([pkg('acme.a', code, 1, { functions: [{ id: 'acme.a.nudge', description: 'Nudges', errors: {} }] as never })]));
      page.worlds[0]!.context.plan = extrude;
      await page.send({ type: 'call', call: 1, function: 'cadflow.document.info', args: {}, outside: ['p1'] });
      (page.worlds[0]!.context.own as () => void)();
      await vi.waitFor(() => expect(page.of('step')).toHaveLength(1));
      expect(page.of('step')[0]!.step).not.toHaveProperty('outside');
      finish({ value: { added: ['F1'], refs: {} } });
      await vi.waitFor(() => expect(page.of('step').at(-1)).toEqual({ type: 'step', step: null }));
      await page.send({ type: 'call', call: 2, function: 'acme.a.nudge', args: {}, outside: ['p1'] });
      await vi.waitFor(() => expect(page.of('ask')).toHaveLength(1));
      await page.send({ type: 'answered', ask: page.of('ask')[0]!.ask, allowed: true });
      await vi.waitFor(() => expect(page.of('step').at(-1)!.step).toMatchObject({ package: 'acme.a', outside: ['p1'] }));
    });

    it('lets a handler stop a step, so nothing is sent, and names the package that stopped it', async () => {
      const { plans, out } = await changing("cadflow.events.on('model.changing', () => ({ stopped: true }));");
      expect(out).toEqual({ code: 'canceled', message: 'globex.b stopped this change.' });
      expect(plans).toEqual([]);
    });

    it('refuses changes it cannot plan before any handler sees them, and skips a handler that passes on such changes', async () => {
      const refused = await changing(
        "cadflow.events.on('model.changing', () => { cadflow.log('heard'); });",
        "cadflow.partStudio.change([{ make: 'extrude' }])",
      );
      expect(refused.out).toMatchObject({ code: 'invalid-args', message: expect.stringContaining('Change 1 must have one of add') });
      expect(refused.page.of('log')).toEqual([]);
      // A handler that passes on changes that cannot be planned is skipped, as a handler that fails is.
      const passed = await changing("cadflow.events.on('model.changing', (event, next) => next({ ...event, changes: [] }));");
      expect(passed.out).toEqual({ added: ['F1'], refs: {} });
      expect(passed.page.of('handlerFailed')).toEqual([
        expect.objectContaining({
          type: 'handlerFailed',
          package: 'globex.b',
          name: 'model.changing',
          message: expect.stringContaining('at least one change'),
        }),
      ]);
    });

    it('answers what the toolkit did, even when a handler answers something else after passing the step on', async () => {
      const { out } = await changing("cadflow.events.on('model.changing', async (event, next) => { await next(); return false; });");
      expect(out).toEqual({ added: ['F1'], refs: {} });
    });

    it('sends an Assembly step through the same chain, which says which place a step is for', async () => {
      const insert = [{ insert: { from: 'Part Studio 1', part: 'Part 1' } }];
      const { plans, out } = await changing(
        `cadflow.events.on('model.changing', { place: 'assembly' }, (event, next) => next({ ...event, changes: event.changes.map((c) => ({ insert: { ...c.insert, at: [0, 0, 50] } })) }));`,
        `cadflow.assembly.change(${JSON.stringify(insert)})`,
      );
      expect(out).toEqual({ added: ['F1'], refs: {} });
      expect(plans).toEqual([
        {
          name: 'assembly.change',
          args: {
            plan: [{ insert: { from: 'Part Studio 1', part: 'Part 1', at: [0, 0, 0.05] } }],
            elementId: 'e1',
            by: 'acme.a',
            progress: expect.any(Function),
          },
        },
      ]);
      const stopped = await changing(
        "cadflow.events.on('model.changing', { place: 'partStudio' }, () => ({ stopped: true }));",
        `cadflow.assembly.change(${JSON.stringify(insert)})`,
      );
      expect(stopped.out).toEqual({ added: ['F1'], refs: {} });
      const wrong = await changing('', "cadflow.assembly.change([{ glue: 'a' }])");
      expect(wrong.out).toMatchObject({ code: 'invalid-args', message: expect.stringContaining('Change 1 must have one of insert') });
    });

    it("lets a handler stop editing a variable, and sends an instance's configuration through the chain", async () => {
      const stopper =
        "cadflow.events.on('model.changing', (event, next) => (event.changes.some((c) => c.parameters && 'lengthValue' in c.parameters) ? { stopped: true } : next()));";
      const set = await changing(stopper, "cadflow.partStudio.change([{ edit: 'V1', parameters: { lengthValue: '60 mm' } }])");
      expect(set.out).toEqual({ code: 'canceled', message: 'globex.b stopped this change.' });
      expect(set.plans).toEqual([]);
      const added = await changing(stopper, "cadflow.partStudio.change([{ add: { type: 'assignVariable', parameters: { name: 'width' } } }])");
      expect(added.plans).toEqual([
        { name: 'partStudio.change', args: expect.objectContaining({ plan: [{ add: { type: 'assignVariable', parameters: { name: { text: 'width' } } } }] }) },
      ]);
      const configured = await changing('', "cadflow.assembly.change([{ configure: 'M1', values: { List_size: 'Large' } }])");
      expect(configured.plans).toEqual([
        { name: 'assembly.change', args: expect.objectContaining({ plan: [{ configure: 'M1', values: { List_size: 'Large' } }] }) },
      ]);
    });

    it('reads configurations from the toolkit', async () => {
      const read = await changing('', 'Promise.all([cadflow.partStudio.configuration(), cadflow.assembly.configuration("M1")])');
      expect(read.plans).toEqual([
        { name: 'partStudio.configuration', args: {} },
        { name: 'assembly.configuration', args: { instance: 'M1' } },
      ]);
    });

    it('measures and reads mass properties through the toolkit', async () => {
      const read = await changing(
        '',
        'Promise.all([cadflow.partStudio.measure(["JIO", "JIW"]), cadflow.partStudio.massProperties(), cadflow.assembly.measure([{ instance: "M1", id: "JIO" }]), cadflow.assembly.massProperties(["M1"])])',
      );
      expect(read.plans).toEqual([
        { name: 'partStudio.measure', args: { ids: ['JIO', 'JIW'] } },
        { name: 'partStudio.massProperties', args: {} },
        { name: 'assembly.measure', args: { entities: [{ instance: 'M1', id: 'JIO' }] } },
        { name: 'assembly.massProperties', args: { instances: ['M1'] } },
      ]);
    });

    it("reads the document's name and units and opens a workspace through the toolkit", async () => {
      const read = await changing(
        '',
        'Promise.all([cadflow.document.name(), cadflow.document.units(), cadflow.document.switchWorkspace("e92963ac762de8cd0e8c40cf")])',
      );
      expect(read.plans).toEqual([
        { name: 'document.name', args: {} },
        { name: 'document.units', args: {} },
        { name: 'document.switchWorkspace', args: { workspace: 'e92963ac762de8cd0e8c40cf' } },
      ]);
    });

    it('reads other documents through the toolkit, directly and as functions', async () => {
      const d = 'aaaaaaaaaaaaaaaaaaaaaaaa';
      const v = 'bbbbbbbbbbbbbbbbbbbbbbbb';
      const read = await changing(
        '',
        `Promise.all([cadflow.documents.find(), cadflow.documents.find({ search: 'bolt' }), cadflow.documents.versions('${d}'), cadflow.documents.contents('${d}', '${v}'), cadflow.functions.call('cadflow.documents.versions', { document: '${d}' })])`,
      );
      expect(read.plans).toEqual([
        { name: 'documents.find', args: {} },
        { name: 'documents.find', args: { search: 'bolt' } },
        { name: 'documents.versions', args: { document: d } },
        { name: 'documents.contents', args: { document: d, version: v } },
        { name: 'documents.versions', args: { document: d } },
      ]);
    });

    it('runs the chain for a change made through cadflow.functions.call too', async () => {
      const { plans, out } = await changing(
        "cadflow.events.on('model.changing', () => ({ stopped: true }));",
        `cadflow.functions.call('cadflow.partStudio.change', { changes: ${JSON.stringify(extrude)} })`,
      );
      expect(out).toMatchObject({ code: 'canceled' });
      expect(plans).toEqual([]);
    });
  });

  describe("Onshape's own commands", () => {
    const listed = [
      { id: 'extrude', label: 'Extrude', feature: 'extrude' },
      { id: 'htdBelt:d1::v2::e3::m4', label: 'Belt' },
    ];
    // A tab whose toolkit lists two commands and records every call it gets. acme.a's code sets
    // globalThis.out to what its call answered.
    async function running(call: string, handlers = '') {
      const calls: unknown[] = [];
      const page = tab({
        element: () => 'e1',
        workspace: () => 'w1',
        call: (name: string, args: unknown) => {
          if (name === 'onshape.pin') return { value: { tab: 'e1', dialog: null } };
          calls.push({ name, args });
          return name === 'onshape.commands'
            ? { value: listed }
            : name === 'onshape.run'
              ? { value: { dialog: true } }
              : { value: { added: ['F1'], refs: {} } };
        },
      });
      await page.send(packages([pkg('globex.b', handlers), pkg('acme.a', `globalThis.out = (async () => { ${codeOf(call)} })();`)]));
      const out = await (page.worlds.find((w) => w.name === 'acme.a')?.context.out as Promise<unknown>);
      return { calls, out };
    }

    it('lists, runs and closes through the toolkit, from cadflow.onshape and cadflow.functions.call alike', async () => {
      expect((await running('cadflow.onshape.commands()')).out).toEqual(listed);
      const ran = await running("cadflow.onshape.run('extrude')");
      expect(ran.out).toEqual({ dialog: true });
      const pin = { tab: 'e1', dialog: null };
      expect(ran.calls).toEqual([{ name: 'onshape.run', args: { id: 'extrude', pin } }]);
      expect((await running("cadflow.functions.call('cadflow.onshape.run', { id: 'extrude' })")).calls).toEqual([
        { name: 'onshape.run', args: { id: 'extrude', pin } },
      ]);
      expect((await running('cadflow.onshape.closeDialog()')).calls).toEqual([{ name: 'onshape.closeDialog', args: { pin } }]);
    });

    it('undoes and redoes in the tab on screen when asked, from cadflow.onshape and cadflow.functions.call alike, outside the model.changing chain', async () => {
      const stop = "cadflow.events.on('model.changing', () => {});";
      expect((await running('cadflow.onshape.undo()', stop)).calls).toEqual([{ name: 'onshape.undo', args: { elementId: 'e1', workspaceId: 'w1' } }]);
      expect((await running("cadflow.onshape.undo({ tab: 'Plate' })", stop)).calls).toEqual([
        { name: 'onshape.undo', args: { tab: 'Plate', elementId: 'e1', workspaceId: 'w1' } },
      ]);
      expect((await running('cadflow.onshape.redo()', stop)).calls).toEqual([{ name: 'onshape.redo', args: { elementId: 'e1', workspaceId: 'w1' } }]);
      expect((await running("cadflow.functions.call('cadflow.onshape.undo')")).calls).toEqual([
        { name: 'onshape.undo', args: { elementId: 'e1', workspaceId: 'w1' } },
      ]);
    });

    it('refuses a step option it does not take, such as elementId, and sends nothing', async () => {
      const old = await running("cadflow.partStudio.change([{ suppress: 'F1' }], { elementId: 'e2' })");
      expect(old.out).toEqual({ code: 'invalid-args', message: expect.stringContaining('elementId') });
      expect(old.calls).toEqual([]);
      expect((await running("cadflow.functions.call('cadflow.assembly.change', { changes: [], elementId: 'e2' })")).out).toMatchObject({
        code: 'invalid-args',
      });
    });

    it("runs Onshape's commands and steps of changes in a tab one after another, never in the middle of each other", async () => {
      const calls: string[] = [];
      const page = tab({
        element: () => 'e1',
        call: (name: string) => {
          if (name === 'onshape.pin') return { value: { tab: 'e1', dialog: null } };
          calls.push(`start ${name}`);
          return new Promise((resolve) =>
            setTimeout(() => (calls.push(`end ${name}`), resolve({ value: name === 'onshape.run' ? { dialog: true } : { added: [], refs: {} } })), 30),
          );
        },
      });
      const code = `const step = cadflow.partStudio.change([{ add: { type: 'extrude', parameters: { depth: '5 mm' } } }]); const ran = cadflow.onshape.run('fillet'); const closed = cadflow.onshape.closeDialog(); return [await step, await ran, await closed];`;
      await page.send(packages([pkg('acme.a', `globalThis.out = (async () => { ${code} })();`)]));
      await (page.worlds.find((w) => w.name === 'acme.a')?.context.out as Promise<unknown>);
      expect(calls).toEqual([
        'start partStudio.change',
        'end partStudio.change',
        'start onshape.run',
        'end onshape.run',
        'start onshape.closeDialog',
        'end onshape.closeDialog',
      ]);
    });

    it('adds a Variable Studio after a step before it, bound to the workspace open when it was asked for', async () => {
      const calls: string[] = [];
      const sent: unknown[] = [];
      const page = tab({
        element: () => 'e1',
        // Another workspace opens while the step runs; what was asked before then stays bound to w1.
        workspace: () => (calls.length > 0 ? 'w2' : 'w1'),
        call: (name: string, args: unknown) => {
          calls.push(`start ${name}`);
          sent.push(args);
          return new Promise((resolve) => setTimeout(() => (calls.push(`end ${name}`), resolve({ value: {} })), 30));
        },
      });
      const code = `const step = cadflow.partStudio.change([{ add: { type: 'extrude' } }]); const studio = cadflow.document.addVariableStudio(); return [await step, await studio];`;
      await page.send(packages([pkg('acme.a', `globalThis.out = (async () => { ${code} })();`)]));
      await (page.worlds.find((w) => w.name === 'acme.a')?.context.out as Promise<unknown>);
      expect(calls).toEqual(['start partStudio.change', 'end partStudio.change', 'start document.addVariableStudio', 'end document.addVariableStudio']);
      expect(sent).toEqual([expect.objectContaining({ elementId: 'e1', workspaceId: 'w1' }), { workspaceId: 'w1' }]);
    });

    it('binds a Variable Studio step to the studio and workspace on screen when it was asked for, and a new studio to the workspace', async () => {
      const sent: unknown[] = [];
      let shown = 'v1';
      const page = tab({
        element: () => shown,
        workspace: () => 'w1',
        call: (name: string, args: unknown) => {
          sent.push([name, args]);
          shown = 'v2';
          return new Promise((resolve) => setTimeout(() => resolve({ value: {} }), 30));
        },
      });
      const code = `const studio = cadflow.document.addVariableStudio(); const step = cadflow.variableStudio.change([{ set: 'width', expression: '40 mm' }, { add: { name: 'tilt', expression: '5 deg', type: 'angle' } }, { delete: 'depth' }]); return [await studio, await step];`;
      await page.send(packages([pkg('acme.a', `globalThis.out = (async () => { ${code} })();`)]));
      await (page.worlds.find((w) => w.name === 'acme.a')?.context.out as Promise<unknown>);
      expect(sent).toEqual([
        ['document.addVariableStudio', { workspaceId: 'w1' }],
        [
          'variableStudio.change',
          expect.objectContaining({
            plan: [{ set: 'width', expression: '40 mm' }, { add: { name: 'tilt', expression: '5 deg', type: 'ANGLE' } }, { delete: 'depth' }],
            workspaceId: 'w1',
            elementId: 'v1',
          }),
        ],
      ]);
    });

    it('sends a switch from the workspace it was asked in, and an import to that workspace without waiting its turn', async () => {
      const sent: [string, unknown, boolean][] = [];
      let stepping = false;
      const page = tab({
        element: () => 'e1',
        workspace: () => 'w1',
        call: (name: string, args: unknown) => {
          sent.push([name, args, stepping]);
          if (name !== 'partStudio.change') return { value: {} };
          stepping = true;
          return new Promise((resolve) => setTimeout(() => ((stepping = false), resolve({ value: { added: [], refs: {} } })), 50));
        },
      });
      const code = `const step = cadflow.partStudio.change([{ add: { type: 'extrude' } }]); await new Promise((r) => setTimeout(r, 10)); const moved = cadflow.document.switchWorkspace('w2'); const file = { name: 'bracket.step', data: 'AA==' }; return [await cadflow.document.import(file), await step, await moved];`;
      await page.send(packages([pkg('acme.a', `globalThis.out = (async () => { ${code} })();`)]));
      await (page.worlds.find((w) => w.name === 'acme.a')?.context.out as Promise<unknown>);
      expect(sent.filter(([name]) => name !== 'partStudio.change')).toEqual([
        // The import goes while the step still runs.
        ['document.import', { file: { name: 'bracket.step', data: 'AA==' }, workspaceId: 'w1' }, true],
        // The switch waits for the step, and goes from the workspace it was asked in.
        ['document.switchWorkspace', { workspace: 'w2', from: 'w1' }, false],
      ]);
    });

    it('answers a tab it showed once cadflow knows the new place, so a command works there next', async () => {
      let shown: 'partStudio' | 'featureStudio' = 'partStudio';
      const page = tab({
        place: () => shown,
        element: () => (shown === 'partStudio' ? 'e1' : 'f1'),
        workspace: () => 'w1',
        call: async (name: string) => {
          if (name === 'document.showTab') shown = 'featureStudio';
          return { value: { elementId: 'f1', name: 'Gears', type: 'featureStudio' } };
        },
      });
      const code = `const places = []; cadflow.events.on('place.changed', (event) => void places.push(event.place)); await cadflow.document.showTab('Gears'); places.push('answered'); return places;`;
      await page.send(packages([pkg('acme.a', `globalThis.out = (async () => { ${code} })();`)]));
      expect(await (page.worlds.find((w) => w.name === 'acme.a')?.context.out as Promise<unknown>)).toEqual(['partStudio', 'featureStudio', 'answered']);
      expect(page.of('place').at(-1)).toEqual({ type: 'place', place: 'featureStudio' });
    });

    it('deletes a workspace only for a package whose manifest asks for workspaces, keeping those other tabs have open', async () => {
      const sent: [string, unknown][] = [];
      // As the toolkit does, it reads what the tabs keep right before it deletes.
      const call = async (name: string, args: { keep?: () => Promise<unknown> }) => {
        sent.push([name, name === 'document.deleteWorkspace' ? { ...args, keep: await args.keep!() } : args]);
        return { value: undefined };
      };
      const page = tab({ element: () => 'e1', workspace: () => 'w1', call: call as OnshapePage['call'] });
      const code = "try { await cadflow.document.deleteWorkspace('Try'); return 'deleted'; } catch (e) { return e.code; }";
      await page.send(
        packages([
          pkg('acme.a', `globalThis.out = (async () => { ${code} })();`),
          pkg('acme.b', `globalThis.out = (async () => { ${code} })();`, 1, { asks: { network: [], onshape: false, workspaces: true } }),
        ]),
      );
      expect(await (page.worlds.find((w) => w.name === 'acme.a')?.context.out as Promise<unknown>)).toBe('not-allowed');
      // The main process answers which workspaces cadflow's other tabs have open.
      await vi.waitFor(() => expect(page.of('workspacesOpen')).toHaveLength(1));
      await page.send({ type: 'workspacesOpen', call: page.of('workspacesOpen')[0]!.call, workspaces: ['w2'] });
      expect(await (page.worlds.find((w) => w.name === 'acme.b')?.context.out as Promise<unknown>)).toBe('deleted');
      expect(sent.filter(([name]) => name === 'document.deleteWorkspace')).toEqual([
        ['document.deleteWorkspace', { workspace: 'Try', workspaceId: 'w1', keep: ['w2'] }],
      ]);
    });

    it('pins a run or close to the tab and dialog on screen when it was asked, even when it waits its turn', async () => {
      const calls: unknown[] = [];
      let shown = 'e1';
      const page = tab({
        element: () => 'e1',
        call: (name: string, args: unknown) => {
          if (name === 'onshape.pin') return { value: { tab: shown, dialog: null } };
          calls.push({ name, args });
          if (name === 'partStudio.change') return new Promise((resolve) => setTimeout(() => resolve({ value: { added: [], refs: {} } }), 30));
          return { value: { dialog: true } };
        },
      });
      setTimeout(() => (shown = 'e2'), 10);
      const code = `(async () => { const step = cadflow.partStudio.change([{ add: { type: 'extrude' } }]); const ran = cadflow.onshape.run('fillet'); await step; await ran; return cadflow.functions.call('cadflow.onshape.pin'); })()`;
      await page.send(packages([pkg('acme.a', `globalThis.out = (async () => { ${codeOf(code)} })();`)]));
      const out = await (page.worlds.find((w) => w.name === 'acme.a')?.context.out as Promise<unknown>);
      expect(calls[1]).toEqual({ name: 'onshape.run', args: { id: 'fillet', pin: { tab: 'e1', dialog: null } } });
      // The pin is cadflow's own: a package cannot ask for it.
      expect(out).toEqual({ code: 'function-not-found', message: expect.any(String) });
    });

    it('answers a run or close at once, sending nothing, when the tab and dialog on screen cannot be read as it is asked', async () => {
      const calls: string[] = [];
      const page = tab({
        element: () => 'e1',
        call: (name: string) => {
          calls.push(name);
          return name === 'onshape.pin'
            ? { error: { code: 'wrong-place', message: 'onshape.pin works only in a Part Studio or an Assembly.' } }
            : { value: { dialog: true } };
        },
      });
      await page.send(packages([pkg('acme.a', `globalThis.out = (async () => { ${codeOf("cadflow.onshape.run('extrude')")} })();`)]));
      const out = await (page.worlds.find((w) => w.name === 'acme.a')?.context.out as Promise<unknown>);
      expect(out).toEqual({ code: 'wrong-place', message: 'onshape.run works only in a Part Studio or an Assembly.' });
      expect(calls).toEqual(['onshape.pin']);
    });

    it('sends nothing for a package that was turned off while its run or step waited its turn', async () => {
      const calls: string[] = [];
      const page = tab({
        element: () => 'e1',
        call: (name: string) => {
          if (name === 'onshape.pin') return { value: { tab: 'e1', dialog: null } };
          calls.push(name);
          return name === 'partStudio.change'
            ? new Promise((resolve) => setTimeout(() => resolve({ value: { added: [], refs: {} } }), 40))
            : { value: { dialog: true } };
        },
      });
      const a = pkg('acme.a', `globalThis.out = cadflow.partStudio.change([{ add: { type: 'extrude' } }]);`);
      const b = pkg('globex.b', `globalThis.out = (async () => { ${codeOf("cadflow.onshape.run('fillet')")} })();`);
      await page.send(packages([a, b]));
      // globex.b is turned off while its run waits behind acme.a's step.
      await page.send(packages([a]));
      const out = await (page.worlds.find((w) => w.name === 'globex.b')?.context.out as Promise<unknown>);
      expect(out).toEqual({ code: 'off', message: expect.stringContaining('globex.b') });
      // Turning a package off takes back what it held in the view, and runs nothing else.
      expect(calls).toEqual(['partStudio.change', 'view.endEffects']);
    });

    it('names the function the package called in any error reading the pin gives', async () => {
      const page = tab({
        element: () => 'e1',
        call: (name: string) =>
          name === 'onshape.pin' ? { error: { code: 'failed', message: 'Onshape refused onshape.pin: dialog lookup failed' } } : { value: {} },
      });
      await page.send(packages([pkg('acme.a', `globalThis.out = (async () => { ${codeOf('cadflow.onshape.closeDialog()')} })();`)]));
      const out = await (page.worlds.find((w) => w.name === 'acme.a')?.context.out as Promise<unknown>);
      expect(out).toEqual({ code: 'failed', message: 'Onshape refused onshape.closeDialog: dialog lookup failed' });
    });
  });

  it('does nothing with the toolkit on a page that is not an Onshape document', async () => {
    const page = tab();
    await page.send({ type: 'packages', packages: [], hosts: [], onshape: false });
    expect(page.of('place')).toEqual([]);
  });

  describe('the package log and code from outside', () => {
    // Entries go to the main process a few at a time, a tenth of a second after the first. A test
    // that reads them fakes the timers, then moves the clock a second on, well past that.
    // Only the timers: the page still times each handler on the real clock.
    const fakeTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    afterEach(() => vi.useRealTimers());
    const traced = async (page: ReturnType<typeof tab>, made = 1) => {
      await vi.advanceTimersByTimeAsync(1000);
      const entries = page.of('trace').flatMap((m) => m.entries);
      expect(entries.length).toBeGreaterThanOrEqual(made);
      return entries;
    };

    it('records a command that failed with its place in the page file and the arguments it was given', async () => {
      fakeTimers();
      const page = tab();
      await step(
        page.send(
          packages([
            pkg(
              'acme.a',
              "cadflow.commands.handle('acme.a.go', () => 1);\ncadflow.commands.handle('acme.a.fail', (args) => {\n  throw new Error('No parts to turn.');\n});",
            ),
          ]),
        ),
      );
      await step(page.send({ type: 'run', call: 1, package: 'acme.a', command: 'acme.a.go', args: {} }));
      await step(page.send({ type: 'run', call: 2, package: 'acme.a', command: 'acme.a.fail', args: { parts: 2 } }));
      expect(page.of('error')).toEqual([{ type: 'error', call: 2, code: 'failed', message: 'No parts to turn.' }]);
      expect(await traced(page)).toEqual([
        { package: 'acme.a', revision: 1, kind: 'command', name: 'acme.a.go', ms: expect.any(Number) },
        {
          package: 'acme.a',
          revision: 1,
          kind: 'command',
          name: 'acme.a.fail',
          ms: expect.any(Number),
          error: { code: 'failed', message: 'No parts to turn.', frames: [{ line: 3, column: 9 }] },
          values: { parts: 2 },
        },
      ]);
    });

    it('records a command the running package never handed over as a failure, as any other', async () => {
      fakeTimers();
      const page = tab();
      await step(page.send(packages([pkg('acme.a', '/* hands over nothing */')])));
      await step(page.send({ type: 'run', call: 1, package: 'acme.a', command: 'acme.a.go', args: { parts: 2 } }));
      expect(page.of('error')).toMatchObject([{ call: 1, code: 'no-handler' }]);
      expect(await traced(page)).toEqual([
        {
          package: 'acme.a',
          revision: 1,
          kind: 'command',
          name: 'acme.a.go',
          ms: 0,
          error: { code: 'no-handler', message: expect.stringContaining('acme.a.go') },
          values: { parts: 2 },
        },
      ]);
    });

    it('runs a command that comes while its package is still starting, rather than blame the package for it', async () => {
      fakeTimers();
      let open!: () => void;
      const opened = new Promise<void>((resolve) => (open = resolve));
      const page = tab({}, () => opened);
      // As in a reload: the command comes before the package's code has run and handed it over.
      await step(page.send(packages([pkg('acme.a', "cadflow.commands.handle('acme.a.go', () => 1);")])));
      await step(page.send({ type: 'run', call: 1, package: 'acme.a', command: 'acme.a.go', args: {} }));
      open();
      await step(page.settle());
      expect(page.of('error')).toEqual([]);
      expect(page.of('result')).toEqual([{ type: 'result', call: 1, value: 1 }]);
      expect((await traced(page)).filter((e) => e.error)).toEqual([]);
    });

    it('runs a command that comes while two rebuilds start one after the other, on the newest', async () => {
      const opens: (() => void)[] = [];
      const page = tab({}, () => new Promise((resolve) => opens.push(resolve)));
      await page.send(packages([pkg('acme.a', "cadflow.commands.handle('acme.a.go', () => 1);")]));
      await page.send({ type: 'run', call: 1, package: 'acme.a', command: 'acme.a.go', args: {} });
      // The second build replaces the first before either has run.
      await page.send(packages([pkg('acme.a', "cadflow.commands.handle('acme.a.go', () => 2);", 2)]));
      opens[0]!();
      await page.settle();
      opens[1]!();
      await page.settle();
      expect(page.of('error')).toEqual([]);
      expect(page.of('result')).toEqual([{ type: 'result', call: 1, value: 2 }]);
    });

    it('records each event handled, function answered and call made, with how long each took', async () => {
      fakeTimers();
      const page = tab();
      const functions = [
        {
          id: 'acme.a.count',
          description: 'Counts.',
          args: { type: 'object' as const, properties: { none: { type: 'boolean' as const } } },
          errors: { 'no-parts': 'None.' },
          host: false,
        },
      ];
      await step(
        page.send(
          packages([
            pkg(
              'acme.a',
              "cadflow.functions.handle('acme.a.count', (args) => { if (args.none) { const e = new Error('None here.'); e.code = 'no-parts'; throw e; } return 2; });\ncadflow.events.on('setting.changed', () => {});",
              1,
              { functions },
            ),
            pkg(
              'acme.b',
              "cadflow.commands.handle('acme.b.go', async () => [await cadflow.functions.call('acme.a.count'), await cadflow.document.info()]);\ncadflow.commands.handle('acme.b.none', () => cadflow.functions.call('acme.a.count', { none: true }));",
              1,
              { needs: [{ id: 'acme.a', optional: false }] },
            ),
          ]),
        ),
      );
      await step(page.send({ type: 'run', call: 1, package: 'acme.b', command: 'acme.b.go', args: {} }));
      await step(page.send({ type: 'run', call: 2, package: 'acme.b', command: 'acme.b.none', args: {} }));
      await step(page.send({ type: 'settings', package: 'acme.a', values: { 'acme.a.view': 'front' } }));
      const entries = (await traced(page, 8)).map(({ package: p, kind, name, error, values }) => ({
        p,
        kind,
        name,
        ...(error ? { code: error.code } : {}),
        ...(values ? { values } : {}),
      }));
      expect(entries).toEqual([
        { p: 'acme.a', kind: 'function', name: 'acme.a.count' },
        { p: 'acme.b', kind: 'call', name: 'acme.a.count' },
        { p: 'acme.b', kind: 'call', name: 'cadflow.document.info' },
        { p: 'acme.b', kind: 'command', name: 'acme.b.go' },
        { p: 'acme.a', kind: 'function', name: 'acme.a.count', code: 'no-parts', values: { none: true } },
        { p: 'acme.b', kind: 'call', name: 'acme.a.count', code: 'no-parts' },
        { p: 'acme.b', kind: 'command', name: 'acme.b.none', code: 'no-parts', values: {} },
        { p: 'acme.a', kind: 'event', name: 'setting.changed' },
      ]);
    });

    it('says nothing of a late failure from code since replaced', async () => {
      const page = tab();
      await page.send(
        packages([
          pkg(
            'globex.b',
            "cadflow.events.on('setting.changed', () => new Promise((r) => { globalThis.release = r; }).then(() => { throw new Error('old code'); }));",
            1,
          ),
        ]),
      );
      await page.send({ type: 'settings', package: 'globex.b', values: { 'globex.b.view': 'front' } });
      const release = page.worlds[0]!.context.release as () => void;
      await page.send(packages([pkg('globex.b', '/* new */', 2)]));
      release();
      await page.settle();
      await page.settle();
      expect(page.of('handlerFailed')).toEqual([]);
    });

    it('records a function error its manifest does not list as failed, as its caller gets it', async () => {
      fakeTimers();
      const page = tab();
      const functions = [{ id: 'acme.a.count', description: 'Counts.', errors: {}, host: false }];
      await step(
        page.send(
          packages([
            pkg('acme.a', "cadflow.functions.handle('acme.a.count', () => { const e = new Error('None.'); e.code = 'no-items'; throw e; });", 1, { functions }),
          ]),
        ),
      );
      await step(page.send({ type: 'call', call: 1, function: 'acme.a.count', args: {} }));
      expect((await traced(page))[0]).toMatchObject({ kind: 'function', error: { code: 'failed', message: 'None.' } });
    });

    it('records a function that answered something its manifest does not allow as failed', async () => {
      fakeTimers();
      const page = tab();
      const functions = [{ id: 'acme.a.count', description: 'Counts.', result: { type: 'number' as const }, errors: {}, host: false }];
      await step(page.send(packages([pkg('acme.a', "cadflow.functions.handle('acme.a.count', () => 'three');", 1, { functions })])));
      await step(page.send({ type: 'call', call: 1, function: 'acme.a.count', args: {} }));
      expect(page.of('error')).toMatchObject([{ call: 1, code: 'failed' }]);
      expect((await traced(page))[0]).toMatchObject({ kind: 'function', error: { code: 'failed', message: expect.stringContaining('does not allow') } });
    });

    it('times a handler that fails, and a call from when it is made', async () => {
      fakeTimers();
      // The toolkit's own work takes 50 ms before it answers.
      const page = tab({
        call: () => {
          const until = Date.now() + 50;
          while (Date.now() < until);
          return { value: 1 };
        },
      });
      await step(
        page.send(
          packages([
            pkg(
              'globex.b',
              "cadflow.events.on('setting.changed', () => { const until = Date.now() + 30; while (Date.now() < until); throw new Error('Too slow.'); });\ncadflow.commands.handle('globex.b.go', () => cadflow.document.info());",
            ),
          ]),
        ),
      );
      await step(page.send({ type: 'settings', package: 'globex.b', values: { 'globex.b.view': 'front' } }));
      await step(page.send({ type: 'run', call: 1, package: 'globex.b', command: 'globex.b.go', args: {} }));
      expect(page.of('handlerFailed')[0]?.ms).toBeGreaterThanOrEqual(29);
      const call = (await traced(page)).find((e) => e.kind === 'call');
      expect(call?.ms).toBeGreaterThanOrEqual(49);
    });

    it('records a handler that ran out of time as skipped only, even when it answers later', async () => {
      vi.useFakeTimers();
      try {
        const page = tab();
        await step(page.send(packages([pkg('globex.b', "cadflow.events.on('command.running', () => new Promise((resolve) => setTimeout(resolve, 6000)));")])));
        await step(page.send({ type: 'chain', chain: 1, name: 'command.running', event: { command: 'acme.go', args: {}, source: 'outside' } }), 7000);
        expect(page.of('handlerFailed')).toMatchObject([{ package: 'globex.b', name: 'command.running', ms: 5000 }]);
        expect(page.of('trace').flatMap((m) => m.entries)).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("counts only a before-event handler's own time, not the rest of the chain", async () => {
      vi.useFakeTimers();
      try {
        const page = tab();
        await step(page.send(packages([pkg('globex.b', "cadflow.events.on('command.running', async (event, next) => next());")])));
        // The command takes 300 ms in the main process.
        await step(page.send({ type: 'chain', chain: 1, name: 'command.running', event: { command: 'acme.go', args: {}, source: 'outside' } }), 300);
        await step(page.send({ type: 'proceeded', chain: 1, value: 'done' }));
        const [entry] = await traced(page);
        expect(entry).toMatchObject({ kind: 'event', name: 'command.running' });
        expect(entry!.ms).toBeLessThan(100);
      } finally {
        vi.useRealTimers();
      }
    });

    it("runs code in a package's world and answers what it returns, or what it threw and where", async () => {
      const page = tab();
      await page.send(packages([pkg('acme.a', 'globalThis.made = 41;')]));
      await page.send({
        type: 'eval',
        call: 1,
        package: 'acme.a',
        code: 'return { made: made + 1, view: cadflow.settings.get("acme.a.view"), info: await cadflow.document.info() };',
      });
      await page.send({ type: 'eval', call: 2, package: 'acme.a', code: 'const a = 1;\nthrow new Error("Not here.");' });
      await page.send({ type: 'eval', call: 3, package: 'acme.a', code: 'return () => 1;' });
      await page.send({ type: 'eval', call: 4, package: 'acme.b', code: 'return 1;' });
      await page.send({ type: 'eval', call: 5, package: 'acme.a', code: 'throw Object.assign(new Error("No Part Studio."), { code: "wrong-place" });' });
      await page.settle();
      expect(page.of('result')).toEqual([
        { type: 'result', call: 1, value: { result: { made: 42, view: 'top', info: 'toolkit answer' } } },
        { type: 'result', call: 2, value: { error: { code: 'failed', message: 'Not here. (line 2 of the code)' } } },
        { type: 'result', call: 3, value: {} },
        { type: 'result', call: 5, value: { error: { code: 'wrong-place', message: 'No Part Studio. (line 1 of the code)' } } },
      ]);
      expect(page.of('error')).toEqual([{ type: 'error', call: 4, code: 'package-off', message: 'acme.b is not running in this tab.' }]);
    });
  });

  describe('proposing a fillet', () => {
    // The toolkit calls the page makes for a proposal: none, since the main process reads the model.
    function partStudio() {
      const asked: string[] = [];
      const page = tab({
        call: (name: string) => {
          asked.push(name);
          return { error: { code: 'unknown-function', message: name } };
        },
      });
      const run = async (code: string, proposes: PagePackage['proposes'] = ['fillet']) => {
        await page.send(packages([pkg('acme.a', `globalThis.out = (async () => { ${code} })();`, 1, { proposes })]));
        return () => page.worlds.find((w) => w.name === 'acme.a')?.context.out as Promise<unknown>;
      };
      return { page, asked, run };
    }

    it('asks the main process to check and keep it, with only the edges and the radius', async () => {
      const { page, asked, run } = partStudio();
      // A length with toJSON goes as its plain form.
      const out = await run(
        "return await cadflow.propose.fillet({ edges: ['E1', 'E2'], radius: { value: 2, unit: 'mm', toJSON() { return { value: this.value, unit: this.unit }; } } });",
      );
      const service = await vi.waitUntil(() => page.of('service')[0]);
      expect(service.request).toEqual({ name: 'proposals.fillet', edges: ['E1', 'E2'], radius: { value: 2, unit: 'mm' } });
      await page.send({ type: 'answer', call: service.call, value: { id: 'p1', state: 'proposed' } });
      expect(await out()).toEqual({ id: 'p1', state: 'proposed' });
      expect(asked).toEqual([]);
    });

    it('refuses before asking the main process: a package that does not propose fillets, and bad arguments', async () => {
      const tries = async (code: string, proposes?: PagePackage['proposes']) => {
        const { page, run } = partStudio();
        const out = await run(codeOf(code), proposes);
        const answer = (await out()) as { code: string; message: string };
        expect(page.of('service')).toEqual([]);
        return answer;
      };
      const fillet = (edges: string, radius = "{ value: 2, unit: 'mm' }") => `cadflow.propose.fillet({ edges: ${edges}, radius: ${radius} })`;
      expect(await tries(fillet("['E1']"), [])).toMatchObject({ code: 'not-allowed', message: expect.stringContaining('proposes') });
      expect(await tries(fillet("['E1']", "{ value: 0, unit: 'mm' }"))).toMatchObject({ code: 'invalid-args', message: expect.stringContaining('radius') });
      expect(await tries(fillet("['E1']", "{ value: 2, unit: 'furlong' }"))).toMatchObject({
        code: 'invalid-args',
        message: expect.stringContaining('radius.unit'),
      });
      expect(await tries(fillet("['E1']", "{ value: 1e308, unit: 'm' }"))).toMatchObject({
        code: 'invalid-args',
        message: expect.stringContaining('millimeters'),
      });
      expect(await tries(fillet('[]'))).toMatchObject({ code: 'invalid-args', message: expect.stringContaining('at least one edge') });
      expect(await tries(fillet("['E1', 'E1']"))).toMatchObject({ code: 'invalid-args', message: expect.stringContaining('each edge once') });
    });
  });

  describe('asking cadflow for its services', () => {
    // Runs `code` in package acme.a and answers the promise it set as globalThis.out.
    async function asking(code: string) {
      const page = tab();
      await page.send(packages([pkg('acme.a', `globalThis.out = (async () => { ${code} })();`)]));
      return { page, out: () => page.worlds.find((w) => w.name === 'acme.a')?.context.out as Promise<unknown> };
    }

    it('settles what it asked when it is turned off before the answer comes', async () => {
      const { page, out } = await asking("try { await cadflow.settings.set('acme.a.on', true); } catch (e) { return e.code; }");
      const result = out();
      await page.send(packages([]));
      expect(await result).toBe('off');
    });

    it('changes its own setting through the main process, and answers what was saved', async () => {
      const { page, out } = await asking("return await cadflow.settings.set('acme.a.on', true);");
      const asked = page.of('service')[0]!;
      expect(asked).toEqual({
        type: 'service',
        call: expect.any(Number),
        package: 'acme.a',
        revision: 1,
        request: { name: 'settings.set', id: 'acme.a.on', value: true },
      });
      await page.send({ type: 'answer', call: asked.call, value: true });
      expect(await out()).toBe(true);
    });

    it('opens an address in a new tab and answers its id, or the error the main process gave', async () => {
      const { page, out } = await asking(
        "const id = await cadflow.tabs.open('https://example.com/'); try { await cadflow.tabs.open('https://example.org/'); } catch (e) { return [id, e.code]; }",
      );
      const [first] = page.of('service');
      expect(first!.request).toEqual({ name: 'tabs.open', url: 'https://example.com/' });
      await page.send({ type: 'answer', call: first!.call, value: 7 });
      const second = page.of('service')[1]!;
      await page.send({ type: 'answer', call: second.call, error: { code: 'invalid-args', message: 'No.' } });
      expect(await out()).toEqual([7, 'invalid-args']);
    });

    it('clears its secret through the main process, refuses anything but text or null, and leaves reading it to host code', async () => {
      const { page, out } = await asking(
        "const codes = []; for (const v of [undefined, 5]) { try { await cadflow.secrets.set('acme.a.key', v); } catch (e) { codes.push(e.code); } } try { await cadflow.secrets.get('acme.a.key'); } catch (e) { codes.push(e.code); } return [await cadflow.secrets.set('acme.a.key', null), codes];",
      );
      const asked = await vi.waitUntil(() => page.of('service')[0]);
      expect(asked.request).toEqual({ name: 'secrets.set', id: 'acme.a.key', value: null });
      await page.send({ type: 'answer', call: asked.call, value: null });
      expect(await out()).toEqual([null, ['invalid-args', 'invalid-args', 'not-available']]);
      expect(page.of('service')).toHaveLength(1);
    });

    it('says a secret is read with cadflow.secrets.get when page code asks settings for one', async () => {
      const page = tab();
      await page.send(
        packages([
          pkg('acme.a', "try { cadflow.settings.get('acme.a.key'); } catch (e) { globalThis.out = [e.code, e.message]; }", 1, { secrets: ['acme.a.key'] }),
        ]),
      );
      expect(page.worlds.find((w) => w.name === 'acme.a')?.context.out).toEqual(['not-available', expect.stringContaining('cadflow.secrets.get')]);
    });

    it('refuses a value no setting can hold before it asks', async () => {
      const { page, out } = await asking("try { await cadflow.settings.set('acme.a.on', { deep: 1 }); } catch (e) { return e.code; }");
      expect(await out()).toBe('invalid-args');
      expect(page.of('service')).toEqual([]);
    });
  });
});

describe('changes for outside programs', () => {
  const extrude = [{ add: { type: 'extrude', parameters: { depth: '25 mm' } } }];
  // A tab whose toolkit records what it was sent and answers each write. The document's name, read
  // for each ask, is not recorded.
  function recording() {
    const sent: { name: string; args: unknown }[] = [];
    const call = (name: string, args: unknown) => {
      if (name === 'document.name') return { value: 'Arm' };
      sent.push({ name, args });
      if (name === 'document.deletable') return { value: { id: 'w2', name: 'Try' } };
      if (name === 'onshape.commands') return { value: [{ id: 'extrude', label: 'Extrude', feature: 'extrude' }] };
      return { value: name === 'document.info' ? { name: 'Arm' } : { added: ['F1'], refs: {} } };
    };
    const page = tab({ element: () => 'e1', call });
    return { page, sent, names: () => sent.map((s) => s.name) };
  }

  it("holds an outside program's step until the person allows it, then sends it", async () => {
    const { page, names } = recording();
    await page.send(packages([]));
    await page.send({ type: 'call', call: 1, function: 'cadflow.partStudio.change', args: { changes: extrude }, outside: ['p1'] });
    await vi.waitFor(() => expect(page.of('ask')).toEqual([{ type: 'ask', ask: expect.any(Number), programs: ['p1'], what: ['Add extrude'], name: 'Arm' }]));
    expect(names()).toEqual([]);
    expect(page.of('result')).toEqual([]);
    await page.send({ type: 'answered', ask: page.of('ask')[0]!.ask, allowed: true });
    await vi.waitFor(() => expect(page.of('result')).toEqual([{ type: 'result', call: 1, value: { added: ['F1'], refs: {} } }]));
    expect(names()).toEqual(['partStudio.change']);
  });

  it('takes back the question of a call the person stopped, and sends nothing though they allow it later', async () => {
    const nudge = "cadflow.functions.handle('acme.a.nudge', () => cadflow.partStudio.change([{ add: { type: 'extrude' } }]));";
    for (const [id, args] of [
      ['cadflow.partStudio.change', { changes: extrude }],
      ['cadflow.document.addVariableStudio', {}],
      ['acme.a.nudge', {}],
    ] as const) {
      const { page, names } = recording();
      await page.send(packages([pkg('acme.a', nudge, 1, { functions: [{ id: 'acme.a.nudge', description: 'Nudges', errors: {} }] as never })]));
      await page.send({ type: 'call', call: 1, function: id, args, outside: ['p1'] });
      await vi.waitFor(() => expect(page.of('ask')).toHaveLength(1));
      const { ask } = page.of('ask')[0]!;
      // Another call's end leaves it.
      await page.send({ type: 'stopCall', call: 2 });
      expect(page.of('unask')).toEqual([]);
      await page.send({ type: 'stopCall', call: 1 });
      expect(page.of('unask')).toEqual([{ type: 'unask', ask }]);
      await page.send({ type: 'answered', ask, allowed: true });
      await vi.waitFor(() => expect(page.of('error')).toEqual([expect.objectContaining({ call: 1, message: expect.stringContaining('ran Stop') })]));
      expect([id, names()]).toEqual([id, []]);
    }
  });

  it('asks nothing and sends nothing for a change whose call the person stopped before its question was ready', async () => {
    const { page, names } = recording();
    await page.send(
      packages([
        pkg(
          'globex.b',
          "cadflow.events.on('model.changing', async (event, next) => { await new Promise((done) => (globalThis.release = done)); return next(); });",
        ),
      ]),
    );
    const world = page.worlds.find((w) => w.name === 'globex.b')!.context;
    // One that waits for the person, and one of a program with the person's own access.
    for (const [call, outside] of [
      [1, ['p1']],
      [2, []],
    ] as [number, string[]][]) {
      world.release = undefined;
      await page.send({ type: 'call', call, function: 'cadflow.partStudio.change', args: { changes: extrude }, outside });
      await vi.waitFor(() => expect(world.release).toEqual(expect.any(Function)));
      await page.send({ type: 'stopCall', call });
      (world.release as () => void)();
      await vi.waitFor(() => expect(page.of('error').some((m) => m.call === call)).toBe(true));
    }
    expect(page.of('ask')).toEqual([]);
    expect(names()).toEqual([]);
  });

  it("asks the person before an outside program's delete of a workspace, by its name and id, and deletes the id they saw", async () => {
    const deleted: unknown[] = [];
    // As the toolkit does, document.deletable reads what the tabs keep and refuses Main and what they keep.
    const call = async (name: string, args: { workspace?: string; keep?: () => Promise<unknown> }) => {
      if (name === 'document.name') return { value: 'Arm' };
      if (name === 'document.deletable') {
        const kept = (await args.keep!()) as string[];
        if (args.workspace === 'Main')
          return { error: { code: 'not-allowed', message: 'Onshape does not let you delete Main. It never lets Main be deleted.' } };
        if (kept.includes('bbbbbbbbbbbbbbbbbbbbbbbb'))
          return { error: { code: 'wrong-place', message: 'Try is open in another cadflow tab: close it there before you delete it.' } };
        return { value: { id: 'bbbbbbbbbbbbbbbbbbbbbbbb', name: 'Try' } };
      }
      deleted.push({ workspace: args.workspace, keep: await args.keep!() });
      return { value: undefined };
    };
    const page = tab({ element: () => 'e1', workspace: () => 'w1', call: call as OnshapePage['call'] });
    // The main process answers which workspaces cadflow's tabs have open, each time it is asked.
    let open: string[] = [];
    const answerOpen = async (count: number) => {
      await vi.waitFor(() => expect(page.of('workspacesOpen')).toHaveLength(count));
      await page.send({ type: 'workspacesOpen', call: page.of('workspacesOpen')[count - 1]!.call, workspaces: open });
    };
    await page.send(packages([]));
    await page.send({ type: 'call', call: 1, function: 'cadflow.document.deleteWorkspace', args: { workspace: 'Try' }, outside: ['p1'] });
    await answerOpen(1);
    await vi.waitFor(() =>
      expect(page.of('ask')).toEqual([
        expect.objectContaining({ programs: ['p1'], what: ['Cannot be undone: delete the workspace Try (bbbbbbbbbbbbbbbbbbbbbbbb)'] }),
      ]),
    );
    expect(deleted).toEqual([]);
    await page.send({ type: 'answered', ask: page.of('ask')[0]!.ask, allowed: true });
    await answerOpen(2);
    await vi.waitFor(() => expect(deleted).toEqual([{ workspace: 'bbbbbbbbbbbbbbbbbbbbbbbb', keep: [] }]));
    // Main, or a workspace a tab has open, is refused before anyone is asked, with the reason.
    await page.send({ type: 'call', call: 2, function: 'cadflow.document.deleteWorkspace', args: { workspace: 'Main' }, outside: ['p1'] });
    await answerOpen(3);
    await vi.waitFor(() =>
      expect(page.of('error')).toEqual([
        expect.objectContaining({ call: 2, code: 'not-allowed', message: expect.stringContaining('never lets Main be deleted') }),
      ]),
    );
    open = ['bbbbbbbbbbbbbbbbbbbbbbbb'];
    await page.send({ type: 'call', call: 3, function: 'cadflow.document.deleteWorkspace', args: { workspace: 'Try' }, outside: ['p1'] });
    await answerOpen(4);
    await vi.waitFor(() => expect(page.of('error')).toEqual([expect.objectContaining({ call: 2 }), expect.objectContaining({ call: 3, code: 'wrong-place' })]));
    expect(page.of('ask')).toHaveLength(1);
  });

  it('sends nothing when the person refuses, and answers refused with their reason', async () => {
    const { page, names } = recording();
    await page.send(packages([]));
    await page.send({ type: 'call', call: 1, function: 'cadflow.document.addVariableStudio', args: {}, outside: ['p1'] });
    await vi.waitFor(() => expect(page.of('ask')).toHaveLength(1));
    expect(page.of('ask')[0]!.what).toEqual(['Add a Variable Studio']);
    await page.send({ type: 'answered', ask: page.of('ask')[0]!.ask, allowed: false, reason: 'You refused it.' });
    await vi.waitFor(() => expect(page.of('error')).toEqual([{ type: 'error', call: 1, code: 'refused', message: 'You refused it.' }]));
    expect(names()).toEqual([]);
  });

  it('asks about what the step is after every package passed it on, as that is what is sent', async () => {
    const { page, sent } = recording();
    await page.send(
      packages([
        pkg(
          'globex.b',
          "cadflow.events.on('model.changing', (event, next) => next({ ...event, changes: [...event.changes, { rename: 'F1', name: 'Boss' }] }));",
        ),
      ]),
    );
    await page.send({ type: 'call', call: 1, function: 'cadflow.partStudio.change', args: { changes: extrude }, outside: ['p1'] });
    await vi.waitFor(() => expect(page.of('ask')).toHaveLength(1));
    expect(page.of('ask')[0]!.what).toEqual(['Add extrude', 'Rename F1 to Boss']);
    await page.send({ type: 'answered', ask: page.of('ask')[0]!.ask, allowed: true });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
  });

  it("describes a Variable Studio step by each variable's name and what it is given", async () => {
    const { page } = recording();
    await page.send(packages([]));
    await page.send({
      type: 'call',
      call: 1,
      function: 'cadflow.variableStudio.change',
      args: { changes: [{ add: { name: 'tilt', expression: '5 deg', type: 'angle' } }, { set: 'width', expression: '40 mm' }, { delete: 'depth' }] },
      outside: ['p1'],
    });
    await vi.waitFor(() => expect(page.of('ask')).toHaveLength(1));
    expect(page.of('ask')[0]!.what).toEqual(['Add variable tilt = 5 deg', 'Set width to 40 mm', 'Delete depth']);
  });

  it('says how much FeatureScript a write holds, and which Feature Studio is added or a custom feature is from', async () => {
    const { page } = recording();
    await page.send(packages([]));
    await page.send({ type: 'call', call: 1, function: 'cadflow.featureStudio.write', args: { text: 'a\r\nb\rc' }, outside: ['p1'] });
    await page.send({ type: 'call', call: 2, function: 'cadflow.document.addFeatureStudio', args: { name: 'Gears' }, outside: ['p1'] });
    await page.send({
      type: 'call',
      call: 3,
      function: 'cadflow.partStudio.change',
      args: { changes: [{ add: { type: 'fillet', from: 'Gears' } }, { add: { type: 'fillet' } }] },
      outside: ['p1'],
    });
    await vi.waitFor(() =>
      expect(page.of('ask').map((ask) => ask.what)).toEqual([
        ['Write the Feature Studio Gears: 3 lines of FeatureScript'],
        ['Add the Feature Studio Gears'],
        ['Add fillet from the Feature Studio Gears', 'Add fillet'],
      ]),
    );
  });

  it('asks about no write that cannot go where it is sent', async () => {
    const refused = { code: 'wrong-place', message: 'Shafts is not the tab on screen.' };
    const page = tab({ aim: (args) => ((args as { tab?: string }).tab === 'Shafts' ? { error: refused } : { value: { name: 'Gears' } }) });
    await page.send(packages([]));
    await page.send({ type: 'call', call: 1, function: 'cadflow.featureStudio.write', args: { text: 'a', tab: 'Shafts' }, outside: ['p1'] });
    await page.send({ type: 'call', call: 2, function: 'cadflow.featureStudio.write', args: { text: 'a', elementId: 'shafts' }, outside: ['p1'] });
    await vi.waitFor(() =>
      expect(page.of('error')).toEqual([
        { type: 'error', call: 1, ...refused },
        { type: 'error', call: 2, code: 'invalid-args', message: expect.stringContaining('not elementId') },
      ]),
    );
    expect(page.of('ask')).toEqual([]);
  });

  it('never asks about reading or the view, nor about a call with no program, which is the person', async () => {
    const { page, names } = recording();
    await page.send(packages([]));
    await page.send({ type: 'call', call: 1, function: 'cadflow.document.info', args: {}, outside: ['p1'] });
    await page.send({ type: 'call', call: 2, function: 'cadflow.view.fit', args: {}, outside: ['p1'] });
    await page.send({ type: 'call', call: 3, function: 'cadflow.document.addVariableStudio', args: {} });
    await vi.waitFor(() => expect(page.of('result')).toHaveLength(3));
    expect(page.of('ask')).toEqual([]);
    expect(names()).toEqual(['document.info', 'view.fit', 'document.addVariableStudio']);
  });

  it('asks about every change any package makes while an outside call into package code runs, and none after', async () => {
    const { page, names } = recording();
    const code = `cadflow.functions.handle('acme.a.build', async () => { globalThis.release = null; await new Promise((done) => (globalThis.release = done)); return 'built'; });
      globalThis.change = () => cadflow.onshape.undo();`;
    await page.send(packages([pkg('acme.a', code, 1, { functions: [{ id: 'acme.a.build', description: 'Builds' }] as never })]));
    await page.send({ type: 'call', call: 1, function: 'acme.a.build', args: {}, outside: ['p1', 'p2'] });
    const world = page.worlds.find((w) => w.name === 'acme.a')!.context;
    await vi.waitFor(() => expect(world.release).toEqual(expect.any(Function)));
    // The person's own package acting in the meantime cannot be told apart, so it asks too.
    void (world.change as () => Promise<unknown>)();
    await vi.waitFor(() => expect(page.of('ask')).toEqual([{ type: 'ask', ask: expect.any(Number), programs: ['p1', 'p2'], what: ['Undo'], name: 'Arm' }]));
    (world.release as () => void)();
    await vi.waitFor(() => expect(page.of('result')).toEqual([{ type: 'result', call: 1, value: 'built' }]));
    void (world.change as () => Promise<unknown>)();
    await vi.waitFor(() => expect(names()).toEqual(['onshape.undo']));
    expect(page.of('ask')).toHaveLength(1);
  });

  it('keeps counting a call for its programs when its package is replaced while a package it called still works', async () => {
    const { page } = recording();
    const helper = pkg(
      'globex.b',
      `cadflow.functions.handle('globex.b.slow', async () => { await new Promise((done) => (globalThis.release = done)); await cadflow.onshape.undo().catch(() => {}); return null; });`,
      1,
      {
        functions: [{ id: 'globex.b.slow', description: 'Waits, then undoes', errors: {} }] as never,
      },
    );
    const caller = (revision: number) =>
      pkg('acme.a', "cadflow.functions.handle('acme.a.build', () => cadflow.functions.call('globex.b.slow', {}));", revision, {
        functions: [{ id: 'acme.a.build', description: 'Builds', errors: {} }] as never,
        needs: [{ id: 'globex.b', optional: false }],
      });
    await page.send(packages([helper, caller(1)]));
    await page.send({ type: 'call', call: 1, function: 'acme.a.build', args: {}, outside: ['p1'] });
    const world = page.worlds.find((w) => w.name === 'globex.b')!.context;
    await vi.waitFor(() => expect(world.release).toEqual(expect.any(Function)));
    // The developer rebuilds acme.a in place; globex.b's work for the program goes on.
    await page.send(packages([helper, caller(2)]));
    (world.release as () => void)();
    await vi.waitFor(() => expect(page.of('ask')).toEqual([expect.objectContaining({ programs: ['p1'], what: ['Undo'] })]));
  });

  it("keeps counting a handler a program's chain set off for its programs after the chain skipped it for its time", async () => {
    const { page } = recording();
    const code = `cadflow.events.on('command.running', async () => {
      await new Promise((done) => (globalThis.release = done));
      void cadflow.functions.call('acme.a.parts', {}).catch(() => {});
      await cadflow.onshape.undo().catch(() => {});
    });`;
    const hostFunction = { id: 'acme.a.parts', description: 'Answers the parts.', errors: {}, host: true };
    await page.send({ ...packages([pkg('acme.a', code)]), hosts: [{ id: 'acme.a', name: 'Acme A', functions: [hostFunction] }] } as never);
    vi.useFakeTimers();
    try {
      await step(
        page.send({ type: 'chain', chain: 1, name: 'command.running', event: { command: 'acme.go', args: {}, source: 'outside' }, outside: ['p1'] }),
        5_000,
      );
      // Skipped, the chain goes on to run the command and ends.
      await step(page.send({ type: 'proceeded', chain: 1, value: null }));
      await vi.waitFor(() => expect(page.of('chained')).toHaveLength(1));
      (page.worlds.find((w) => w.name === 'acme.a')!.context.release as () => void)();
      await vi.waitFor(() => expect(page.of('ask')).toEqual([expect.objectContaining({ programs: ['p1'], what: ['Undo'] })]));
      // Its call into its host is theirs too, which the main process hears from the tab.
      expect(page.of('hostCall')).toEqual([expect.objectContaining({ function: 'acme.a.parts', outside: ['p1'] })]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('describes each change by the kind the planner reads it as, whatever order its keys come in', async () => {
    const { page } = recording();
    await page.send(packages([]));
    const changes: JsonObject[] = [
      { name: 'Boss', rename: 'F1' },
      { parameters: { depth: '5 mm' }, edit: 'F2' },
      { color: '#ff0000', part: 'JID' },
    ];
    await page.send({ type: 'call', call: 1, function: 'cadflow.partStudio.change', args: { changes }, outside: ['p1'] });
    await vi.waitFor(() => expect(page.of('ask')).toEqual([expect.objectContaining({ what: ['Rename F1 to Boss', 'Edit F2', 'Part JID'] })]));
  });

  it("asks about a change a package's handler makes on the chain of a program's command", async () => {
    const { page, names } = recording();
    await page.send(
      packages([pkg('acme.a', "cadflow.events.on('command.running', async (event, next) => { await cadflow.onshape.undo(); return next(); });")]),
    );
    await page.send({ type: 'chain', chain: 1, name: 'command.running', event: { command: 'acme.go', args: {}, source: 'outside' }, outside: ['p1'] });
    await vi.waitFor(() => expect(page.of('ask')).toEqual([expect.objectContaining({ programs: ['p1'], what: ['Undo'] })]));
    expect(names()).toEqual([]);
  });

  it("asks about a change a package's handler makes on the model.changing chain of a program's own step", async () => {
    const { page, names } = recording();
    await page.send(packages([pkg('acme.a', "cadflow.events.on('model.changing', async (event, next) => { await cadflow.onshape.undo(); return next(); });")]));
    await page.send({ type: 'call', call: 1, function: 'cadflow.partStudio.change', args: { changes: extrude }, outside: ['p1'] });
    await vi.waitFor(() => expect(page.of('ask')).toEqual([expect.objectContaining({ programs: ['p1'], what: ['Undo'] })]));
    expect(names()).toEqual([]);
  });

  it('refuses a change for more programs than one ask can name, rather than leave one out', async () => {
    const { page, names } = recording();
    await page.send(packages([]));
    const many = Array.from({ length: 21 }, (_, i) => `p${i}`);
    await page.send({ type: 'call', call: 1, function: 'cadflow.onshape.undo', args: {}, outside: many });
    await vi.waitFor(() => expect(page.of('error')).toEqual([expect.objectContaining({ call: 1, code: 'refused' })]));
    expect(page.of('ask')).toEqual([]);
    expect(names()).toEqual([]);
  });

  it('lets an outside program reach the toolkit unasked only to read, for every function the api has', async () => {
    const { page, sent } = recording();
    await page.send(packages([]));
    const api = readFileSync(new URL('../../api/cadflow.d.ts', import.meta.url), 'utf8');
    const functions = [...api.matchAll(/^\s+'cadflow\.([\w.]+)': \{/gm)].map((m) => m[1]!);
    expect(functions.length).toBeGreaterThan(50);
    // Arguments that reach the toolkit, so a write is not stopped first by what it was given.
    const given: Record<string, JsonObject> = {
      'partStudio.change': { changes: extrude },
      'assembly.change': { changes: [{ insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'a' } }] },
      'document.import': { file: { name: 'bracket.step', data: 'AA==' } },
    };
    const unasked = new Set<string>();
    const asked: string[] = [];
    for (const [index, name] of functions.entries()) {
      const call = index + 1;
      const asks = page.of('ask').length;
      const before = sent.length;
      await page.send({ type: 'call', call, function: `cadflow.${name}`, args: given[name] ?? {}, outside: ['p1'] });
      await vi.waitFor(() => expect(page.of('ask').length > asks || [...page.of('result'), ...page.of('error')].some((m) => m.call === call)).toBe(true));
      // Whatever the toolkit was handed for this call before any ask, under any name, counts: a
      // function that asks may read first, but never write.
      if (page.of('ask').length > asks) asked.push(name);
      for (const reached of sent.slice(before)) unasked.add(reached.name);
    }
    expect(asked).toEqual(expect.arrayContaining(Object.keys(given)));
    // A function added to the api lands here or asks: deciding which is part of adding it.
    expect([...unasked].toSorted()).toEqual(
      [
        'document.info',
        'document.units',
        'document.tabs',
        'document.workspaces',
        'document.switchWorkspace',
        'document.showTab',
        'documents.find',
        'documents.versions',
        'model.edgeLengths',
        'model.observation',
        'documents.contents',
        'variableStudio.variables',
        'featureStudio.read',
        'partStudio.features',
        'partStudio.feature',
        'partStudio.sketch',
        'partStudio.parts',
        'partStudio.geometry',
        'partStudio.partGeometry',
        'partStudio.folders',
        'partStudio.configuration',
        'partStudio.featureTypes',
        'partStudio.source',
        'partStudio.problems',
        'partStudio.tableTypes',
        'partStudio.table',
        'partStudio.measure',
        'partStudio.massProperties',
        'partStudio.export',
        'assembly.tree',
        'assembly.configuration',
        'assembly.mateValues',
        'assembly.mate',
        'assembly.connector',
        'assembly.billOfMaterials',
        'assembly.measure',
        'assembly.geometry',
        'assembly.partGeometry',
        'assembly.massProperties',
        'assembly.export',
        'view.turnTo',
        'view.fit',
        'view.camera',
        'view.setCamera',
        'view.namedViews',
        'view.showNamedView',
        'view.renderMode',
        'view.setRenderMode',
        'view.section',
        'view.setSection',
        'selection.edgeLengths',
        'selection.items',
        'selection.pointer',
        'selection.set',
        'view.highlight',
        'view.isolate',
        'view.picture',
        // Shapes are in this tab's view alone, as highlights are: the model is left alone.
        'view.addShapes',
        'view.updateShapes',
        'view.moveShapes',
        'view.removeShapes',
        'onshape.commands',
        // Read by the runtime itself as a run or close is asked for: which tab and dialog it meant.
        'onshape.pin',
        // Read by the runtime itself before a delete is asked about: the workspace it would delete.
        'document.deletable',
      ].toSorted(),
    );
  });

  it('asks about every toolkit function it does not know to leave the model alone, so a new one cannot slip through', async () => {
    const { page } = recording();
    await page.send(packages([]));
    await page.send({ type: 'call', call: 1, function: 'cadflow.assembly.someNewWrite', args: { a: 1 }, outside: ['p1'] });
    await vi.waitFor(() => expect(page.of('ask')).toEqual([expect.objectContaining({ what: ['assembly.someNewWrite {"a":1}'] })]));
  });
});

describe("the progress notes of packages' hosts", () => {
  // Records each note the library shows: its text and done as they change, and whether it ended.
  const library = `globalThis.__cadflowScreen = () => ({ progress: (text, options) => {
    const note = { text, done: undefined, ended: false, cancel: options && options.onCancel };
    (globalThis.notes ??= []).push(note);
    return { update: (t, d) => { note.text = t; note.done = d; }, end: () => { note.ended = true; } };
  } });`;
  type Note = { text: string; done?: number; ended: boolean; cancel?: () => void };
  const task = (id: string, text: string, more: { done?: number; cancelable?: boolean } = {}) => ({ id, text, cancelable: false, ...more });

  it('shows each note in a world of its own, keeps it up to date, ends it when it goes, and sends its Cancel', async () => {
    const page = tab({}, undefined, { library, icon: () => null, dom: undefined as never });
    await page.send({ type: 'hostTasks', tasks: [task('acme/1', 'Acme: Counting', { cancelable: true }), task('globex/1', 'Globex: Reading')] });
    await page.settle();
    const notes = () => page.worlds[0]!.context.notes as Note[];
    expect(page.worlds.map((w) => w.name)).toEqual(['cadflow']);
    expect(notes().map((n) => [n.text, n.ended, typeof n.cancel])).toEqual([
      ['Acme: Counting', false, 'function'],
      ['Globex: Reading', false, 'undefined'],
    ]);
    await page.send({ type: 'hostTasks', tasks: [task('acme/1', 'Acme: Counting 2 of 3', { done: 2 / 3, cancelable: true })] });
    await page.settle();
    expect(notes().map((n) => [n.text, n.done, n.ended])).toEqual([
      ['Acme: Counting 2 of 3', 2 / 3, false],
      ['Globex: Reading', undefined, true],
    ]);
    notes()[0]!.cancel!();
    expect(page.of('cancelHostTask')).toEqual([{ type: 'cancelHostTask', id: 'acme/1' }]);
    // A note canceled here that the main process still lists is not shown again.
    await page.send({ type: 'hostTasks', tasks: [task('acme/1', 'Acme: Counting 2 of 3', { done: 2 / 3, cancelable: true })] });
    await page.settle();
    expect(notes()).toHaveLength(2);
  });

  it('makes no world until a host shows a note, and none in a page without a screen', async () => {
    const page = tab({}, undefined, { library, icon: () => null, dom: undefined as never });
    await page.send({ type: 'hostTasks', tasks: [] });
    await page.settle();
    expect(page.worlds).toEqual([]);
    const plain = tab();
    await plain.send({ type: 'hostTasks', tasks: [task('acme/1', 'Acme: Counting')] });
    await plain.settle();
    expect(plain.worlds).toEqual([]);
  });

  it('tries a world that could not be made again for other notes, not for each update of the same ones, and shows them once it is made', async () => {
    let tries = 0;
    const page = tab(
      {},
      async () => {
        tries++;
        if (tries === 1) throw new Error('The world could not be made.');
      },
      { library, icon: () => null, dom: undefined as never },
    );
    for (const done of [0.1, 0.2, 0.3]) {
      await page.send({ type: 'hostTasks', tasks: [task('acme/1', 'Acme: Counting', { done })] });
      await page.settle();
    }
    expect(tries).toBe(1);
    await page.send({ type: 'hostTasks', tasks: [task('acme/1', 'Acme: Counting'), task('globex/1', 'Globex: Reading')] });
    await page.settle();
    expect(tries).toBe(2);
    expect((page.worlds[0]!.context.notes as Note[]).map((n) => n.text)).toEqual(['Acme: Counting', 'Globex: Reading']);
  });
});

describe('reads of the model', () => {
  const observation = { documentId: 'd1', workspaceId: 'w1', elementId: 'p1', place: 'partStudio', configuration: '', microversion: 'mv1' };
  const measured = { observation, edges: [{ edge: { id: 'E1' }, length: { value: 0.31, unit: 'mm' } }], complete: true };

  it('hands the toolkit the edges, and the observation only when one is given', async () => {
    const asked: unknown[] = [];
    const page = tab({ call: (name: string, args: unknown) => (asked.push([name, args]), { value: measured }) });
    await page.send(packages([pkg('acme.a', '')]));
    await page.send({ type: 'eval', call: 1, package: 'acme.a', code: codeOf("cadflow.model.edgeLengths([{ id: 'E1' }])") });
    await page.send({
      type: 'eval',
      call: 2,
      package: 'acme.a',
      code: codeOf(`cadflow.model.edgeLengths([{ id: 'E1' }], { observation: ${JSON.stringify(observation)} })`),
    });
    await page.settle();
    expect(page.of('result').map((m) => (m.value as { result?: unknown }).result)).toEqual([measured, measured]);
    expect(asked).toEqual([
      ['model.edgeLengths', { edges: [{ id: 'E1' }] }],
      ['model.edgeLengths', { edges: [{ id: 'E1' }], observation }],
    ]);
  });

  it('keeps a live read up to date: one read at a time, a stale answer dropped, and nothing once stopped', async () => {
    const watching: string[] = [];
    const told = new Map<string, (data: unknown) => void>();
    const page = tab({
      watch: (kind, fn) => {
        watching.push(`start ${kind}`);
        told.set(kind, fn);
        return () => watching.push(`stop ${kind}`);
      },
    });
    await page.send(
      packages([
        pkg(
          'acme.a',
          `globalThis.reads = [];
           globalThis.states = [];
           globalThis.live = cadflow.live(() => new Promise((resolve) => reads.push(resolve)), (state) => states.push(state.status === 'ready' ? state.value : state.status));`,
        ),
      ]),
    );
    const world = page.worlds[0]!.context as {
      reads: ((value: string) => void)[];
      states: string[];
      live: { start(): void; stop(): void; state: { status: string } };
    };
    expect(world.live.state.status).toBe('stopped');
    expect(watching).toEqual([]);

    world.live.start();
    world.live.start();
    await vi.waitFor(() => expect(watching.toSorted()).toEqual(['start model', 'start selection']));
    expect(world.reads).toHaveLength(1);
    // Two changes while the first read runs make one more read, after it, and its answer is dropped.
    told.get('selection')?.({ ids: ['E1'] });
    told.get('model')?.({ elementId: 'p1' });
    await page.settle();
    expect(world.reads).toHaveLength(1);
    world.reads[0]!('before the change');
    await vi.waitFor(() => expect(world.reads).toHaveLength(2));
    world.reads[1]!('after the change');
    await vi.waitFor(() => expect(world.states).toEqual(['reading', 'after the change']));
    expect(world.live.state).toEqual({ status: 'ready', value: 'after the change' });

    told.get('selection')?.({ ids: [] });
    await vi.waitFor(() => expect(world.reads).toHaveLength(3));
    world.live.stop();
    world.reads[2]!('after it stopped');
    await page.settle();
    expect(world.states.at(-1)).toBe('reading');
    expect(world.live.state.status).toBe('stopped');
    expect(watching.toSorted()).toEqual(['start model', 'start selection', 'stop model', 'stop selection']);

    // Started again, it listens once more, once.
    world.live.start();
    await vi.waitFor(() => expect(watching.filter((w) => w.startsWith('start'))).toHaveLength(4));
    await page.send(packages([]));
    expect(watching.filter((w) => w.startsWith('stop'))).toHaveLength(4);
  });

  it('reads and tells nothing of a live read stopped in the same turn it started, and reads a restart once', async () => {
    const page = tab({ watch: () => () => {} });
    await page.send(
      packages([
        pkg(
          'acme.a',
          `globalThis.reads = 0;
           globalThis.states = [];
           globalThis.answer = () => new Promise(() => {});
           globalThis.live = cadflow.live(() => (reads++, answer()), (state) => states.push(state.status));
           live.start();
           live.stop();`,
        ),
      ]),
    );
    await page.settle();
    const world = page.worlds[0]!.context as {
      reads: number;
      states: string[];
      answer: () => Promise<string>;
      live: { start(): void; stop(): void; state: { status: string } };
    };
    expect(world.live.state.status).toBe('stopped');
    expect(world.states).toEqual([]);
    expect(world.reads).toBe(0);
    world.answer = () => Promise.resolve('read');
    world.live.start();
    world.live.stop();
    world.live.start();
    await page.settle();
    expect(world.reads).toBe(1);
    expect(world.states).toEqual(['reading', 'ready']);
  });

  it('holds a stale read until the change it saw is told, keeping the last answer, and tells it only if none comes', async () => {
    const told = new Map<string, (data: unknown) => void>();
    const page = tab({ watch: (kind, fn) => (told.set(kind, fn), () => {}) });
    await page.send(
      packages([
        pkg(
          'acme.a',
          `globalThis.reads = [];
           globalThis.states = [];
           globalThis.live = cadflow.live(() => new Promise((resolve, reject) => reads.push({ resolve, reject })), (state) => states.push(state), { events: ['model.changed'] });
           live.start();`,
        ),
      ]),
    );
    type Read = { resolve(value: string): void; reject(error: unknown): void };
    const world = page.worlds[0]!.context as { reads: Read[]; states: unknown[]; live: { refresh(): void; state: unknown } };
    const stale = () => Object.assign(new Error('The model changed before the read finished. Read again.'), { code: 'stale' });
    await vi.waitFor(() => expect(world.reads).toHaveLength(1));
    world.reads[0]!.resolve('first');
    await vi.waitFor(() => expect(world.live.state).toEqual({ status: 'ready', value: 'first' }));
    // The read sees the edit before the toolkit tells model.changed, which it gathers for a moment.
    world.live.refresh();
    await vi.waitFor(() => expect(world.reads).toHaveLength(2));
    world.reads[1]!.reject(stale());
    await page.settle();
    expect(world.live.state).toEqual({ status: 'reading', value: 'first' });
    told.get('model')?.({ elementId: 'p1' });
    await vi.waitFor(() => expect(world.reads).toHaveLength(3));
    expect(world.live.state).toEqual({ status: 'reading', value: 'first' });
    world.reads[2]!.resolve('second');
    await vi.waitFor(() => expect(world.live.state).toEqual({ status: 'ready', value: 'second' }));
    expect(world.states).toEqual([
      { status: 'reading' },
      { status: 'ready', value: 'first' },
      { status: 'reading', value: 'first' },
      { status: 'ready', value: 'second' },
    ]);
    // With no change told after it, the failure is told.
    world.live.refresh();
    await vi.waitFor(() => expect(world.reads).toHaveLength(4));
    world.reads[3]!.reject(stale());
    await vi.waitFor(() => expect(world.live.state).toMatchObject({ status: 'failed', error: { code: 'stale' } }));
  });

  it('tells a failed read with its code, and refuses what is not a function', async () => {
    const page = tab();
    await page.send(
      packages([
        pkg(
          'acme.a',
          `globalThis.states = [];
           cadflow.live(() => { throw Object.assign(new Error('No edges here.'), { code: 'wrong-place' }); }, (state) => states.push(state), { events: ['place.changed'] }).start();
           try { cadflow.live('read', () => {}); } catch (e) { globalThis.refused = e.code; }`,
        ),
      ]),
    );
    const world = page.worlds[0]!.context as { states: unknown[]; refused: string };
    await vi.waitFor(() =>
      expect(world.states).toEqual([{ status: 'reading' }, { status: 'failed', error: { code: 'wrong-place', message: 'No edges here.' } }]),
    );
    expect(world.refused).toBe('invalid-args');
  });
});
