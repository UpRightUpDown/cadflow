import { describe, expect, it } from 'vitest';
import { edgeRefsType, observationType } from './geometry.ts';
import { manifest } from './package.ts';

const hosted = {
  id: 'acme',
  name: 'Acme',
  version: '1.0.0',
  developer: 'Acme',
  page: 'page.js',
  host: 'host.js',
  asks: { data: true, network: ['api.acme.example'], programs: ['git'] },
  commands: [
    { id: 'acme.count', title: 'Count the features', places: ['partStudio'] },
    { id: 'acme.tally', title: 'Tally the parts', places: ['app'] },
  ],
  functions: [
    { id: 'acme.features', description: 'Answers how many features there are.' },
    { id: 'acme.parts', description: 'Answers the parts list.', host: true },
  ],
  settings: [{ id: 'acme.folder', title: 'Parts folder', type: 'folder', default: '' }],
};

describe('manifest', () => {
  it('keeps the name, version and developer on one line, since the generated types put them in comments', () => {
    expect(manifest.safeParse({ ...hosted, name: 'Acme\nViews' }).success).toBe(false);
    expect(manifest.safeParse({ ...hosted, version: '1.0.0\n*/ declare const x: 1; /*' }).success).toBe(false);
    expect(manifest.safeParse({ ...hosted, developer: 'Acme\rInc' }).success).toBe(false);
    expect(manifest.safeParse(hosted).success).toBe(true);
  });
});

describe('a manifest with host code', () => {
  const problems = (value: unknown) => manifest.safeParse(value).error?.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`) ?? [];

  it('takes host code, what it asks for, host functions, app commands and folder settings', () => {
    expect(problems(hosted)).toEqual([]);
    expect(manifest.parse(hosted).settings.at(-1)).toMatchObject({ type: 'folder', write: false });
  });

  it('refuses data, programs, host functions and app commands without host code', () => {
    const { host: _host, ...pageOnly } = hosted;
    expect(problems(pageOnly)).toEqual([
      'asks: Only host code can use data, programs and browser. Add host',
      'commands.1.places: A command in the app place runs in host code. Add host',
      'functions.1.host: A host function runs in host code. Add host',
    ]);
  });

  it("refuses an event named like one of cadflow's, so outside programs cannot mistake it for one", () => {
    const tab = {
      ...hosted,
      id: 'tab',
      commands: [],
      settings: [],
      functions: [],
      panels: [],
      events: [{ id: 'tab.opened', kind: 'after', description: 'A tab opened.' }],
    };
    expect(problems(tab)).toEqual(["events.0.id: tab.opened is one of cadflow's events"]);
  });

  it('keeps the app place on its own, since a command runs either in the host or in a tab', () => {
    const mixed = { ...hosted, commands: [{ id: 'acme.tally', title: 'Tally', places: ['app', 'partStudio'] }] };
    expect(problems(mixed)).toEqual(['commands.0.places: app runs in the host, so it cannot share a command with a place in a tab']);
  });

  it('lets page code alone ask for sites, any site and Onshape', () => {
    const { host: _host, functions: _functions, commands: _commands, ...pageOnly } = hosted;
    expect(problems({ ...pageOnly, asks: { network: ['api.acme.example'] } })).toEqual([]);
    expect(problems({ ...pageOnly, asks: { network: ['*'], onshape: true } })).toEqual([]);
  });

  it("refuses Onshape's own sites by name, and Onshape without page code", () => {
    expect(problems({ ...hosted, asks: { network: ['cad.onshape.com'] } })).toEqual(['asks.network.0: Ask for onshape instead of naming its sites']);
    expect(problems({ ...hosted, asks: { network: ['acme.onshape.com'] } })).toEqual(['asks.network.0: Ask for onshape instead of naming its sites']);
    const { page: _page, functions: _functions, commands: _commands, ...hostOnly } = hosted;
    expect(problems({ ...hostOnly, asks: { onshape: true } })).toEqual(['asks.onshape: Only page code reaches Onshape as the person. Add page']);
  });

  it('takes network hosts and programs only by name, never an address or a path', () => {
    expect(problems({ ...hosted, asks: { network: ['https://api.acme.example/'] } })).toEqual([expect.stringMatching(/^asks\.network\.0: /)]);
    expect(problems({ ...hosted, asks: { network: ['api.acme.example:8080'] } })).toEqual([expect.stringMatching(/^asks\.network\.0: /)]);
    expect(problems({ ...hosted, asks: { programs: ['C:\\Windows\\cmd.exe'] } })).toEqual([expect.stringMatching(/^asks\.programs\.0: /)]);
    for (const browser of ['*', 'https://login.acme.example/', 'login.acme.example:443', 'cad.onshape.com'])
      expect(problems({ ...hosted, asks: { browser: [browser] } })).toEqual([expect.stringMatching(/^asks\.browser\.0: /)]);
    expect(problems({ ...hosted, asks: { browser: ['login.acme.example', '127.0.0.1'] } })).toEqual([]);
    expect(problems({ ...hosted, asks: { programs: ['../git'] } })).toEqual([expect.stringMatching(/^asks\.programs\.0: /)]);
  });

  it('starts a folder setting with no folder chosen, as only the person chooses one', () => {
    const chosen = { ...hosted, settings: [{ id: 'acme.folder', title: 'Parts folder', type: 'folder', default: 'C:\\parts' }] };
    expect(problems(chosen)).toEqual([expect.stringMatching(/^settings\.0\.default: /)]);
  });
});

describe('the settings a manifest declares', () => {
  const withSettings = (settings: unknown[]) => ({ ...hosted, settings });
  const problems = (settings: unknown[]) =>
    manifest.safeParse(withSettings(settings)).error?.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`) ?? [];
  const standards = [
    { value: 'iso', label: 'ISO' },
    { value: 'din', label: 'DIN' },
  ];

  it('takes a number with a unit, several choices, a key, a color and a list', () => {
    expect(
      problems([
        { id: 'acme.clearance', title: 'Hole clearance', type: 'number', default: 0.2, min: 0, max: 5, step: 0.05, unit: 'mm' },
        { id: 'acme.standards', title: 'Standards', type: 'choices', options: standards, default: ['iso'] },
        { id: 'acme.insert', title: 'Quick insert', type: 'key', default: 'Alt+Shift+I' },
        { id: 'acme.highlight', title: 'Highlight', type: 'color', default: '#e0792f' },
        { id: 'acme.prefixes', title: 'Part prefixes', type: 'list', default: ['BP-', 'VND_'] },
      ]),
    ).toEqual([]);
  });

  it('keeps a number default between its least and greatest', () => {
    expect(problems([{ id: 'acme.n', title: 'N', type: 'number', default: 9, min: 0, max: 5 }])).toEqual([expect.stringMatching(/^settings\.0\.default: /)]);
    expect(problems([{ id: 'acme.n', title: 'N', type: 'number', default: 1, min: 5, max: 0 }])).toContain('settings.0.max: max must not be less than min');
  });

  it('takes only options as the default of several choices, each once', () => {
    expect(problems([{ id: 'acme.s', title: 'S', type: 'choices', options: standards, default: ['ansi'] }])).toEqual([
      expect.stringMatching(/^settings\.0\.default: /),
    ]);
    expect(problems([{ id: 'acme.s', title: 'S', type: 'choices', options: standards, default: ['iso', 'iso'] }])).toEqual([
      expect.stringMatching(/^settings\.0\.default: /),
    ]);
  });

  it('takes a color as #rrggbb only', () => {
    expect(problems([{ id: 'acme.c', title: 'C', type: 'color', default: 'orange' }])).toEqual([expect.stringMatching(/^settings\.0\.default: /)]);
  });

  it('puts a setting in a section, shown only when another setting of the package has a value', () => {
    expect(
      problems([
        { id: 'acme.export', title: 'Export on save', type: 'boolean', default: false, section: 'Export' },
        { id: 'acme.format', title: 'Format', type: 'text', default: 'step', section: 'Export', when: { setting: 'acme.export', is: true } },
      ]),
    ).toEqual([]);
  });

  it('refuses a setting shown when another has a value that setting can never have', () => {
    const exported = { id: 'acme.export', title: 'Export', type: 'boolean', default: false };
    const standard = { id: 'acme.standard', title: 'Standard', type: 'choices', options: standards, default: [] };
    const waiting = (is: unknown, on = 'acme.export') => ({ id: 'acme.format', title: 'Format', type: 'text', default: '', when: { setting: on, is } });
    expect(problems([exported, waiting('true')])).toEqual(['settings.1.when.is: acme.export never has the value "true"']);
    expect(problems([standard, waiting('ansi', 'acme.standard')])).toEqual(['settings.1.when.is: acme.standard never has the value "ansi"']);
    expect(problems([standard, waiting('din', 'acme.standard')])).toEqual([]);
  });

  it('refuses a setting shown when another has a value outside its limits, or a secret', () => {
    const waiting = (is: unknown) => ({ id: 'acme.format', title: 'Format', type: 'text', default: '', when: { setting: 'acme.other', is } });
    const color = { id: 'acme.other', title: 'Color', type: 'color', default: '#e0792f' };
    const number = { id: 'acme.other', title: 'Clearance', type: 'number', default: 1, min: 0, max: 5 };
    const list = { id: 'acme.other', title: 'Prefixes', type: 'list', default: [] };
    const secret = { id: 'acme.other', title: 'Key', type: 'secret' };
    expect(problems([color, waiting('orange')])).toEqual(['settings.1.when.is: acme.other never has the value "orange"']);
    expect(problems([color, waiting('#00ff88')])).toEqual([]);
    expect(problems([number, waiting(6)])).toEqual(['settings.1.when.is: acme.other never has the value 6']);
    expect(problems([number, waiting(5)])).toEqual([]);
    expect(problems([list, waiting('')])).toEqual(['settings.1.when.is: acme.other never has the value ""']);
    expect(problems([list, waiting('BP-')])).toEqual([]);
    expect(problems([secret, waiting('abc')])).toEqual(['settings.1.when.is: acme.other never has the value "abc"']);
  });

  it('lets a setting wait on keys however long their spelling, as the keys are written short before they are compared', () => {
    const key = { id: 'acme.other', title: 'Insert', type: 'key', default: 'Alt+Shift+I' };
    const long = Array.from({ length: 3 }, () => 'control+option+shift+command+backspace').join(' ');
    expect(problems([key, { id: 'acme.format', title: 'Format', type: 'text', default: '', when: { setting: 'acme.other', is: long } }])).toEqual([]);
  });

  it('refuses a setting shown when a setting the package lacks, or itself, has a value', () => {
    expect(problems([{ id: 'acme.format', title: 'Format', type: 'text', default: '', when: { setting: 'acme.export', is: true } }])).toEqual([
      'settings.0.when.setting: acme.export is not a setting of this package',
    ]);
    expect(problems([{ id: 'acme.format', title: 'Format', type: 'text', default: '', when: { setting: 'acme.format', is: '' } }])).toEqual([
      'settings.0.when.setting: A setting cannot wait on itself',
    ]);
  });
});

describe('the tabs a manifest declares', () => {
  const base = { id: 'acme', name: 'Acme', version: '1.0.0', developer: 'Acme', commands: [{ id: 'acme.count', title: 'Count the features' }] };
  const problems = (tabs: unknown) => manifest.safeParse({ ...base, tabs }).error?.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`) ?? [];

  it('takes a tab of its own, with no page or host code', () => {
    expect(problems([{ id: 'acme.parts', title: 'Parts', page: 'tabs/parts.html' }])).toEqual([]);
  });

  it("starts each id with the package id, and keeps its show and close commands apart from the package's commands", () => {
    expect(problems([{ id: 'globex.parts', title: 'Parts', page: 'parts.html' }])).toEqual(["tabs.0.id: Start it with the package's id: acme."]);
    const clash = manifest.safeParse({
      ...base,
      commands: [{ id: 'acme.parts.close', title: 'Close' }],
      tabs: [{ id: 'acme.parts', title: 'Parts', page: 'parts.html' }],
    });
    expect(clash.error?.issues.map((issue) => issue.message)).toEqual([
      'acme.parts.close is already one of your commands, and the tab makes a command with that id',
    ]);
  });

  it("keeps a tab's id short enough for its close command to be run from a tab", () => {
    expect(problems([{ id: `acme.${'a'.repeat(189)}`, title: 'Parts', page: 'parts.html' }])).toEqual([]);
    expect(problems([{ id: `acme.${'a'.repeat(190)}`, title: 'Parts', page: 'parts.html' }])).toHaveLength(1);
  });

  it('takes only an HTML file inside the package folder', () => {
    expect(problems([{ id: 'acme.parts', title: 'Parts', page: '../parts.html' }])).toHaveLength(1);
    expect(problems([{ id: 'acme.parts', title: 'Parts', page: '/parts.html' }])).toHaveLength(1);
    expect(problems([{ id: 'acme.parts', title: 'Parts', page: 'parts.js' }])).toHaveLength(1);
    // Two names for one page would let a restored tab open twice.
    expect(problems([{ id: 'acme.parts', title: 'Parts', page: 'tabs/./parts.html' }])).toHaveLength(1);
    expect(problems([{ id: 'acme.parts', title: 'Parts', page: 'tabs//parts.html' }])).toHaveLength(1);
  });
});

describe('a manifest with panels', () => {
  const problems = (value: unknown) => manifest.safeParse(value).error?.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`) ?? [];
  const withPanels = (panels: unknown[], more: object = {}) => ({ ...hosted, panels, ...more });

  it('takes side and float panels, a float in a corner of its own or none', () => {
    const parsed = manifest.parse(
      withPanels([
        { id: 'acme.panel', title: 'Acme', place: 'side' },
        { id: 'acme.keys', title: 'Keys', place: 'float', corner: 'top-left' },
        { id: 'acme.note', title: 'Note', place: 'float' },
      ]),
    );
    expect(parsed.panels.map((p) => p.corner)).toEqual([undefined, 'top-left', undefined]);
  });

  it("starts each panel's id with the package's, once, and leaves the commands it makes free", () => {
    expect(problems(withPanels([{ id: 'globex.panel', title: 'Globex', place: 'side' }]))).toEqual(["panels.0.id: Start it with the package's id: acme."]);
    expect(
      problems(
        withPanels([
          { id: 'acme.panel', title: 'A', place: 'side' },
          { id: 'acme.panel', title: 'B', place: 'side' },
        ]),
      ),
    ).toEqual(['panels.1.id: acme.panel is declared twice']);
    expect(problems(withPanels([{ id: 'acme.count', title: 'A', place: 'side' }], { commands: [{ id: 'acme.count.show', title: 'Show' }] }))).toEqual([
      'panels.0.id: acme.count.show is already one of your commands, and the panel makes a command with that id',
    ]);
  });

  it('puts a corner only on a float panel, and needs page code to draw it', () => {
    expect(problems(withPanels([{ id: 'acme.panel', title: 'Acme', place: 'side', corner: 'top-left' }]))).toEqual([
      'panels.0.corner: Only a float panel has a corner',
    ]);
    const { page: _page, host: _host, asks: _asks, ...noPage } = hosted;
    expect(
      problems({ ...noPage, commands: [], functions: [{ ...hosted.functions[0] }], panels: [{ id: 'acme.panel', title: 'Acme', place: 'side' }] }),
    ).toContain('panels: Page code draws a panel. Add page');
  });
});

describe('a typed command', () => {
  const typed = (command: object) => ({
    id: 'shop',
    name: 'Shop',
    version: '1.0.0',
    developer: 'Shop',
    page: 'page.js',
    commands: [{ id: 'shop.short', title: 'Find short edges', places: ['partStudio'], ...command }],
  });
  const problems = (value: unknown) => manifest.safeParse(value).error?.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`) ?? [];
  const under = {
    type: 'object',
    properties: { under: { type: 'number', minimum: 0 }, strict: { type: 'boolean' }, edges: { type: 'array', items: { type: 'string' } } },
    required: ['under'],
  };

  it('takes arguments, an answer and defaults that fit their fields, and leaves a command without them as it was', () => {
    expect(problems(typed({ args: under, result: { type: 'array', items: { type: 'string' } }, defaults: { under: 2, strict: true } }))).toEqual([]);
    expect(manifest.parse(typed({})).commands[0]).not.toHaveProperty('args');
  });

  it('suggests no keys for a command that needs an argument without a default, since a key gives none', () => {
    expect(problems(typed({ args: under, keys: ['Alt+S'] }))).toEqual([
      'commands.0.keys: A key gives no arguments, and shop.short needs under. Give each a default, or suggest no keys',
    ]);
    expect(problems(typed({ args: under, defaults: { under: 2 }, keys: ['Alt+S'] }))).toEqual([]);
  });

  it('takes only an object type as arguments', () => {
    expect(problems(typed({ args: { type: 'string' } }))).toEqual(['commands.0.args: Give an object type: { "type": "object", "properties": { ... } }']);
  });

  it('refuses a default for a field args lacks, for a field that is not a plain value, or that does not fit its field', () => {
    expect(problems(typed({ defaults: { under: 2 } }))).toEqual(['commands.0.defaults.under: under is not a field of args']);
    expect(problems(typed({ args: under, defaults: { edges: 'a' } }))).toEqual([
      'commands.0.defaults.edges: edges is of type array: only a string, number, integer or boolean field takes a default',
    ]);
    expect(problems(typed({ args: under, defaults: { under: -1 } }))).toEqual([
      expect.stringMatching(/^commands\.0\.defaults\.under: The default does not fit under: /),
    ]);
    expect(problems(typed({ args: under, defaults: { strict: 'yes' } }))).toEqual([
      expect.stringMatching(/^commands\.0\.defaults\.strict: The default does not fit strict: /),
    ]);
  });
});

describe("a manifest that runs another package's commands", () => {
  const scout = (need: object) => ({ id: 'scout', name: 'Scout', version: '1.0.0', developer: 'Scout', page: 'page.js', needs: [{ id: 'shop', ...need }] });
  const problems = (value: unknown) => manifest.safeParse(value).error?.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`) ?? [];

  it("lists them in the need for their package, each once and each that package's", () => {
    expect(problems(scout({ commands: ['shop.short', 'shop.tally'] }))).toEqual([]);
    expect(problems(scout({ commands: ['acme.turn', 'shop.short', 'shop.short'] }))).toEqual([
      'needs.0.commands.0: acme.turn is not a command of shop. Start it with shop.',
      'needs.0.commands.2: shop.short is listed twice',
    ]);
  });
});

describe('a command that picks edges', () => {
  const picking = (command: object, more: object = {}) => ({
    id: 'shop',
    name: 'Shop',
    version: '1.0.0',
    developer: 'Shop',
    page: 'page.js',
    commands: [{ id: 'shop.short', title: 'Find short edges', places: ['partStudio', 'assembly'], ...command }],
    ...more,
  });
  const problems = (value: unknown) => manifest.safeParse(value).error?.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`) ?? [];
  const args = { type: 'object', properties: { edges: edgeRefsType, observation: observationType, under: { type: 'string', format: 'positive-length' } } };

  it('takes a pick of edges, with the observation they were read against beside it', () => {
    expect(problems(picking({ args, picks: { edges: 'edges' }, defaults: { under: '2 mm' } }))).toEqual([]);
    // Described edges are the same edges.
    const described = { ...args, properties: { ...args.properties, edges: { ...edgeRefsType, description: 'The edges to measure' } } };
    expect(problems(picking({ args: described, picks: { edges: 'edges' } }))).toEqual([]);
    // A hand-written manifest may list fields and required names in any order.
    const reversed = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).toReversed()) as T;
    const item = edgeRefsType.items as { properties: object; required: string[] };
    const edges = { ...edgeRefsType, items: { ...item, properties: reversed(item.properties) } };
    const place = observationType.properties!.place!;
    const observation = {
      ...observationType,
      properties: { ...reversed(observationType.properties!), place: { ...place, enum: place.enum!.toReversed() } },
      required: observationType.required!.toReversed(),
    };
    expect(problems(picking({ args: { ...args, properties: { ...args.properties, edges, observation } }, picks: { edges: 'edges' } }))).toEqual([]);
  });

  it('refuses a pick a caller cannot leave out, of another shape, without an observation, or in the app place', () => {
    expect(problems(picking({ args, picks: { edge: 'edges' } }))).toEqual(['commands.0.picks.edge: edge is not a field of args']);
    expect(problems(picking({ args: { ...args, required: ['edges'] }, picks: { edges: 'edges' } }))).toEqual([
      'commands.0.picks.edges: A key or the palette leaves edges out to pick the selection, so it cannot be required',
    ]);
    const lengths = {
      ...args,
      properties: {
        ...args.properties,
        edges: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, length: { type: 'number' } } } },
      },
    };
    expect(problems(picking({ args: lengths, picks: { edges: 'edges' } }))).toEqual([
      'commands.0.picks.edges: A pick of edges is a list of { id, path }, so a caller names edges and cadflow measures them',
    ]);
    const { observation: _observation, ...alone } = args.properties;
    expect(problems(picking({ args: { ...args, properties: alone }, picks: { edges: 'edges' } }))).toEqual([
      'commands.0.args.properties.observation: A command that picks takes the observation its edges were read against, as an optional observation field',
    ]);
    expect(problems({ ...picking({ args, picks: { edges: 'edges' }, places: ['app'] }), host: 'host.js' })).toEqual([
      'commands.0.picks: The selection is in a tab, so a command in the app place picks nothing',
    ]);
  });
});
