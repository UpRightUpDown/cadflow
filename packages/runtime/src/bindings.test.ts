import { describe, expect, it } from 'vitest';
import { KeyDispatcher, resolveBindings } from './bindings.ts';
import { parseKeys } from './keys.ts';

const known = (id: string) => ['tabs.new', 'tabs.close', 'page.reload', 'palette.open', 'keys.open'].includes(id);
const suggested = [
  { command: 'tabs.new', keys: 'Mod+T' },
  { command: 'page.reload', keys: 'Mod+R' },
  { command: 'page.reload', keys: 'F5' },
];

const runs = (user: { keys: string; command: string; inText?: boolean }[]) =>
  resolveBindings([], user, 'win32', () => true).bindings.map((b) => [b.command, b.runs, b.runsInText]);

describe('resolveBindings', () => {
  it("lists cadflow's suggested bindings with their source", () => {
    const { bindings } = resolveBindings(suggested, [], 'win32', known);
    expect(bindings.map((b) => [b.keys, b.command, b.source, b.runs])).toEqual([
      ['Ctrl+T', 'tabs.new', 'cadflow', true],
      ['Ctrl+R', 'page.reload', 'cadflow', true],
      ['F5', 'page.reload', 'cadflow', true],
    ]);
  });

  it('adds the person’s bindings and removes a suggested one they took away', () => {
    const { bindings } = resolveBindings(
      suggested,
      [
        { keys: 'ctrl+r', command: '-page.reload' },
        { keys: 'Ctrl+K Ctrl+S', command: 'keys.open' },
      ],
      'win32',
      known,
    );
    expect(bindings.map((b) => `${b.keys} ${b.command} ${b.source}`)).toEqual([
      'Ctrl+T tabs.new cadflow',
      'F5 page.reload cadflow',
      'Ctrl+K Ctrl+S keys.open you',
    ]);
  });

  it('shows a clash, and the person’s binding is the one that runs', () => {
    const { bindings } = resolveBindings(suggested, [{ keys: 'Ctrl+T', command: 'tabs.close' }], 'win32', known);
    const theirs = bindings.find((b) => b.command === 'tabs.close')!;
    const ours = bindings.find((b) => b.command === 'tabs.new')!;
    expect(theirs).toMatchObject({ runs: true, clashesWith: ['tabs.new'] });
    expect(ours).toMatchObject({ runs: false, clashesWith: ['tabs.close'] });
  });

  it('counts a key that starts a longer sequence as a clash: the sequence runs', () => {
    const { bindings } = resolveBindings(
      [],
      [
        { keys: 'Ctrl+K', command: 'palette.open' },
        { keys: 'Ctrl+K Ctrl+S', command: 'keys.open' },
      ],
      'win32',
      known,
    );
    expect(bindings.map((b) => [b.command, b.runs, b.clashesWith])).toEqual([
      ['palette.open', false, ['keys.open']],
      ['keys.open', true, ['palette.open']],
    ]);
  });

  it('says which binding runs outside and inside text boxes, the way keys are dispatched', () => {
    // Three bindings of G: the second of the two that apply in text boxes runs there.
    expect(
      runs([
        { keys: 'G', command: 'a', inText: true },
        { keys: 'G', command: 'b', inText: true },
        { keys: 'G', command: 'c' },
      ]),
    ).toEqual([
      ['a', false, false],
      ['b', false, true],
      ['c', true, false],
    ]);
    // G for a in text boxes, and the sequence G H: outside, G waits for H; in a text box, G runs a.
    expect(
      runs([
        { keys: 'G', command: 'a', inText: true },
        { keys: 'G H', command: 'b' },
      ]),
    ).toEqual([
      ['a', false, true],
      ['b', true, false],
    ]);
    // A sequence ending in a key that types text does not run in a text box.
    expect(runs([{ keys: 'Ctrl+K G', command: 'a' }])).toEqual([['a', true, false]]);
  });

  it('skips an entry with keys or a command it cannot read, and says which line', () => {
    const { bindings, problems } = resolveBindings(
      [],
      [
        { keys: 'Ctrl+Nope', command: 'tabs.new', line: 3 },
        { keys: 'Ctrl+J', command: 'no.such', line: 4 },
      ],
      'win32',
      known,
    );
    expect(bindings).toEqual([]);
    expect(problems).toEqual([
      { line: 3, message: '"Ctrl+Nope" is not a key cadflow knows.' },
      { line: 4, message: 'There is no command named no.such.' },
    ]);
  });

  it('reports a removal whose keys match no suggestion of its command, and the keys it does suggest', () => {
    const { bindings, problems } = resolveBindings(
      suggested,
      [
        { keys: 'Ctrl+T', command: '-page.reload', line: 2 },
        { keys: 'Ctrl+R', command: '-keys.open', line: 3 },
        { keys: 'Ctrl+R', command: '-no.such', line: 4 },
        { keys: 'Mod+R', command: '-page.reload', line: 5 },
      ],
      'win32',
      known,
    );
    expect(bindings.map((b) => `${b.keys} ${b.command}`)).toEqual(['Ctrl+T tabs.new', 'F5 page.reload']);
    expect(problems).toEqual([
      { line: 2, message: 'Ctrl+T takes nothing away: page.reload is suggested on Ctrl+R and F5.' },
      { line: 3, message: 'Ctrl+R takes nothing away: keys.open has no suggested keys.' },
      { line: 4, message: 'There is no command named no.such.' },
    ]);
  });

  it("checks a removal for a package that is off against that package's suggestions", () => {
    const off = new Map([['acme.views.turn', ['Alt+V']]]);
    const { bindings, problems } = resolveBindings(
      suggested,
      [
        { keys: 'Alt+V', command: '-acme.views.turn', line: 2 },
        { keys: 'Alt+X', command: '-acme.views.turn', line: 3 },
      ],
      'win32',
      known,
      off,
    );
    expect(bindings.map((b) => b.command)).toEqual(['tabs.new', 'page.reload', 'page.reload']);
    expect(problems).toEqual([{ line: 3, message: 'Alt+X takes nothing away: acme.views.turn is suggested on Alt+V.' }]);
  });
});

const chord = (text: string) => parseKeys(text, 'win32')![0]!;
const dispatcher = (user: { keys: string; command: string; inText?: boolean }[]) => {
  const keys = new KeyDispatcher();
  keys.set(resolveBindings(suggested, user, 'win32', () => true).bindings);
  return keys;
};

describe('KeyDispatcher', () => {
  it('runs the command bound to a key and lets every other key through', () => {
    const keys = dispatcher([]);
    expect(keys.press(chord('Ctrl+T'), false)).toEqual({ kind: 'run', command: 'tabs.new' });
    expect(keys.press(chord('Ctrl+B'), false)).toEqual({ kind: 'pass' });
  });

  it('leaves out a binding whose command cannot run now: its first key passes, and the same keys fall back', () => {
    const keys = dispatcher([
      { keys: 'Ctrl+K Ctrl+S', command: 'keys.open' },
      { keys: 'Ctrl+T', command: 'keys.open' },
    ]);
    const usable = (command: string) => command !== 'keys.open';
    expect(keys.press(chord('Ctrl+K'), false, Date.now(), usable)).toEqual({ kind: 'pass' });
    expect(keys.press(chord('Ctrl+T'), false, Date.now(), usable)).toEqual({ kind: 'run', command: 'tabs.new' });
    expect(keys.press(chord('Ctrl+T'), false)).toEqual({ kind: 'run', command: 'keys.open' });
  });

  it("runs the person's own key at once, even where a suggested sequence starts with it", () => {
    const keys = new KeyDispatcher();
    keys.set(
      resolveBindings(
        [...suggested, { command: 'acme.save', keys: 'Ctrl+K Ctrl+S', package: 'acme' }],
        [{ keys: 'Ctrl+K', command: 'keys.open' }],
        'win32',
        () => true,
      ).bindings,
    );
    expect(keys.press(chord('Ctrl+K'), false)).toEqual({ kind: 'run', command: 'keys.open' });
  });

  it('waits for the rest of a sequence', () => {
    const keys = dispatcher([{ keys: 'Ctrl+K Ctrl+S', command: 'keys.open' }]);
    expect(keys.press(chord('Ctrl+K'), false)).toEqual({ kind: 'wait' });
    expect(keys.press(chord('Ctrl+S'), false)).toEqual({ kind: 'run', command: 'keys.open' });
  });

  it('gives up a sequence that a key does not continue, and takes that key on its own', () => {
    const keys = dispatcher([{ keys: 'G H', command: 'keys.open' }]);
    expect(keys.press(chord('G'), false)).toEqual({ kind: 'wait' });
    expect(keys.press(chord('Ctrl+T'), false)).toEqual({ kind: 'run', command: 'tabs.new' });
    expect(keys.press(chord('G'), false)).toEqual({ kind: 'wait' });
    expect(keys.press(chord('X'), false)).toEqual({ kind: 'pass' });
    expect(keys.press(chord('H'), false)).toEqual({ kind: 'pass' });
  });

  it('forgets the start of a sequence after a pause', () => {
    const keys = dispatcher([{ keys: 'G H', command: 'keys.open' }]);
    expect(keys.press(chord('G'), false, 1000)).toEqual({ kind: 'wait' });
    expect(keys.press(chord('H'), false, 1000 + 5000)).toEqual({ kind: 'pass' });
    expect(keys.press(chord('G'), false, 7000)).toEqual({ kind: 'wait' });
    expect(keys.press(chord('H'), false, 7500)).toEqual({ kind: 'run', command: 'keys.open' });
  });

  it('in a text box, runs the binding that applies there, even when another of the same keys wins elsewhere', () => {
    const keys = dispatcher([
      { keys: 'G', command: 'page.reload', inText: true },
      { keys: 'G', command: 'keys.open' },
    ]);
    expect(keys.press(chord('G'), false)).toEqual({ kind: 'run', command: 'keys.open' });
    expect(keys.press(chord('G'), true)).toEqual({ kind: 'run', command: 'page.reload' });
  });

  it('lets a key that types text type it in a text box, unless the binding says it applies there', () => {
    const keys = dispatcher([
      { keys: 'G', command: 'palette.open' },
      { keys: 'H', command: 'keys.open', inText: true },
    ]);
    expect(keys.press(chord('G'), true)).toEqual({ kind: 'pass' });
    expect(keys.press(chord('G'), false)).toEqual({ kind: 'run', command: 'palette.open' });
    expect(keys.press(chord('H'), true)).toEqual({ kind: 'run', command: 'keys.open' });
    expect(keys.press(chord('Ctrl+T'), true)).toEqual({ kind: 'run', command: 'tabs.new' });
  });

  it("leaves a package's box all but its function keys and those with Ctrl, Alt or Cmd, unless the binding says it applies there", () => {
    const keys = dispatcher([
      { keys: 'Enter', command: 'keys.open' },
      { keys: 'Shift+Enter', command: 'keys.open' },
      { keys: 'Escape', command: 'palette.open' },
      { keys: 'G', command: 'palette.open' },
      { keys: 'Up', command: 'keys.open', inText: true },
      { keys: 'F6', command: 'keys.open' },
    ]);
    for (const own of ['Enter', 'Shift+Enter', 'Escape', 'G']) expect(keys.press(chord(own), 'box')).toEqual({ kind: 'pass' });
    for (const bound of ['Up', 'F6']) expect(keys.press(chord(bound), 'box')).toEqual({ kind: 'run', command: 'keys.open' });
    expect(keys.press(chord('Ctrl+T'), 'box')).toEqual({ kind: 'run', command: 'tabs.new' });
    expect(keys.press(chord('Enter'), true)).toEqual({ kind: 'run', command: 'keys.open' });
  });

  it('lets a key that types text type it in a text box, even after the start of a sequence', () => {
    const keys = dispatcher([{ keys: 'Ctrl+K G', command: 'keys.open' }]);
    expect(keys.press(chord('Ctrl+K'), true)).toEqual({ kind: 'wait' });
    expect(keys.press(chord('G'), true)).toEqual({ kind: 'pass' });
    expect(keys.press(chord('Ctrl+K'), true)).toEqual({ kind: 'wait' });
    expect(keys.press(chord('X'), true)).toEqual({ kind: 'pass' });
    expect(keys.press(chord('Ctrl+K'), false)).toEqual({ kind: 'wait' });
    expect(keys.press(chord('G'), false)).toEqual({ kind: 'run', command: 'keys.open' });
  });
});

const fromPackage = (id: string) => id.startsWith('acme.');
const resolve = (user: { keys: string; command: string; args?: Record<string, number>; inText?: boolean }[], off = new Map<string, string[]>()) =>
  resolveBindings(suggested, user, 'win32', (id) => known(id) || id === 'acme.find', off, fromPackage);

describe('presets', () => {
  it("runs a package's command with the arguments its binding saves", () => {
    const keys = new KeyDispatcher();
    const { bindings, problems } = resolve([
      { keys: 'Ctrl+J', command: 'acme.find', args: { under: 0.5 } },
      { keys: 'Ctrl+K', command: 'acme.find' },
    ]);
    keys.set(bindings);
    expect(problems).toEqual([]);
    expect(keys.press(chord('Ctrl+J'), false)).toEqual({ kind: 'run', command: 'acme.find', args: { under: 0.5 } });
    expect(keys.press(chord('Ctrl+K'), false)).toEqual({ kind: 'run', command: 'acme.find' });
  });

  it("binds no preset to cadflow's own command or a line that takes a binding away, and says why", () => {
    const { bindings, problems } = resolve([
      { keys: 'Ctrl+J', command: 'tabs.close', args: { id: 3 } },
      { keys: 'Ctrl+R', command: '-page.reload', args: { a: 1 } },
    ]);
    expect(bindings.map((b) => `${b.keys} ${b.command}`)).toEqual(['Ctrl+T tabs.new', 'Ctrl+R page.reload', 'F5 page.reload']);
    expect(problems.map((p) => p.message)).toEqual([
      "tabs.close is one of cadflow's own commands, which cannot have a preset.",
      'A line that takes a binding away cannot have a preset.',
    ]);
  });

  it('says a binding waits for its package while it is off, preset or not', () => {
    const { bindings, problems } = resolveBindings(
      suggested,
      [{ keys: 'Ctrl+J', command: 'acme.gone', args: { under: 1 } }],
      'win32',
      known,
      new Map([['acme.gone', []]]),
      fromPackage,
    );
    expect(bindings.some((b) => b.command === 'acme.gone')).toBe(false);
    expect(problems.map((p) => p.message)).toEqual(['acme.gone belongs to a package that is off. Its keys work again when it is on.']);
  });
});
