import { z } from 'zod';
import { defineOperation } from './operation.ts';
import { problem } from './operations.ts';

// Packages (PRD "Packages"): the manifest a package declares itself with, and the operations that
// list, turn on, turn off and reload them.

/** The first words of ids that belong to cadflow itself, so no package can take one of its names. */
export const reservedIds = ['address', 'app', 'cadflow', 'commands', 'keys', 'logs', 'packages', 'page', 'palette', 'search', 'settings', 'shell', 'tabs', 'toolkit', 'updates', 'window'];

export const packageId = z
  .string()
  .regex(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/, 'Use lowercase words joined by dots, such as acme.views')
  .max(60)
  .refine((id) => !reservedIds.includes(id.split('.')[0]!), 'That first word belongs to cadflow');

/**
 * Where a command works (PRD P6). `onshape` is any Onshape document; `partStudio` and `assembly`
 * are the tab of the document on screen.
 */
export const place = z.enum(['onshape', 'partStudio', 'assembly']);
export type Place = z.infer<typeof place>;

const ownId = z.string().regex(/^[a-z][a-z0-9-]*(\.[a-zA-Z][a-zA-Z0-9-]*)+$/, 'Use dotted words, such as acme.views.turn');

// The descriptions and examples below are the manifest's reference: npm run docs makes
// docs/api/reference.md and packages/api/manifest.schema.json from them, and every field needs one.
const manifestCommand = z
  .object({
    id: ownId.describe("The command's id: your package's id, a dot, then a name of its own, such as acme.count"),
    title: z.string().min(1).max(80).describe('What the palette and the Keys screen show, such as Count the features'),
    places: z
      .array(place.describe('onshape is any Onshape document; partStudio and assembly are the kind of tab on screen'))
      .min(1)
      .default(['onshape'])
      .describe('Where it works. cadflow offers it and runs its keys only there'),
    keys: z
      .array(z.string().min(1).max(60).describe('Such as Alt+Shift+C, written as the Keys screen shows keys'))
      .max(4)
      .optional()
      .describe('Suggested keys. They apply only where the person has not chosen otherwise, and the person can change them'),
  })
  .strict()
  .describe('A command your page code handles with cadflow.commands.handle');

const settingCommon = {
  id: ownId.describe("The setting's id: your package's id, a dot, then a name of its own, such as acme.view"),
  title: z.string().min(1).max(80).describe('What the Settings screen shows, such as View to turn to'),
  description: z.string().max(300).default('').describe('One or two sentences under the title on the Settings screen'),
};

const manifestSetting = z.discriminatedUnion('type', [
  z
    .object({ ...settingCommon, type: z.literal('boolean').describe('An on/off switch'), default: z.boolean().describe('On or off until the person changes it') })
    .strict()
    .meta({
      description: 'An on/off setting. Your code reads true or false',
      examples: [{ id: 'acme.announce', title: 'Say what was counted', type: 'boolean', default: true }],
    }),
  z
    .object({
      ...settingCommon,
      type: z.literal('choice').describe('One of a list'),
      options: z
        .array(
          z
            .object({
              value: z.string().min(1).max(60).describe('What your code reads'),
              label: z.string().min(1).max(80).describe('What the person sees'),
            })
            .strict()
            .describe('One choice'),
        )
        .min(1)
        .max(50)
        .describe('The choices, in the order shown'),
      default: z.string().describe('The value chosen until the person changes it. It must be one of the options'),
    })
    .strict()
    .refine((s) => s.options.some((o) => o.value === s.default), { message: 'The default must be one of the options', path: ['default'] })
    .meta({
      description: "A choice from a list. Your code reads the chosen option's value",
      examples: [
        {
          id: 'acme.view',
          title: 'View to turn to',
          type: 'choice',
          options: [
            { value: 'isometric', label: 'Isometric' },
            { value: 'top', label: 'Top' },
          ],
          default: 'isometric',
        },
      ],
    }),
  z
    .object({ ...settingCommon, type: z.literal('text').describe('A line of text'), default: z.string().max(2000).describe('The text until the person changes it') })
    .strict()
    .meta({
      description: 'A line of text. Your code reads the text',
      examples: [{ id: 'acme.prefix', title: 'Notice prefix', type: 'text', default: 'Acme' }],
    }),
]).describe('A setting the person can change on the Settings screen. Its type decides the rest of its fields');

/** The made-up package acme (PRD V14), as every example in the docs uses it. */
export const acmeManifest = {
  $schema: './manifest.schema.json',
  id: 'acme',
  name: 'Acme',
  version: '1.0.0',
  developer: 'Acme',
  description: 'Counts the features in a Part Studio and turns the model to a chosen view.',
  page: 'page.js',
  commands: [
    { id: 'acme.count', title: 'Count the features', places: ['partStudio'], keys: ['Alt+Shift+C'] },
    { id: 'acme.turn', title: 'Turn to the chosen view', places: ['partStudio', 'assembly'], keys: ['Alt+Shift+V'] },
  ],
  settings: [
    {
      id: 'acme.view',
      title: 'View to turn to',
      description: 'The standard view that Turn to the chosen view shows.',
      type: 'choice',
      options: [
        { value: 'isometric', label: 'Isometric' },
        { value: 'top', label: 'Top' },
        { value: 'front', label: 'Front' },
        { value: 'right', label: 'Right' },
      ],
      default: 'isometric',
    },
    { id: 'acme.announce', title: 'Say what was counted', type: 'boolean', default: true },
    { id: 'acme.prefix', title: 'Notice prefix', description: 'Put before each notice.', type: 'text', default: 'Acme' },
  ],
};

/**
 * A package's `manifest.json`: everything it adds, readable without running its code (PRD P2).
 * Every id it declares starts with its own id (P4).
 */
export const manifest = z
  .object({
    $schema: z.string().optional().describe("Where your editor finds this file's schema, such as ./manifest.schema.json. cadflow ignores it"),
    id: packageId.describe("The package's id: lowercase words joined by dots, such as acme. Every command and setting id starts with it"),
    name: z.string().min(1).max(60).describe('The name the person sees, such as Acme'),
    version: z.string().min(1).max(40).describe('Such as 1.0.0'),
    developer: z.string().min(1).max(60).describe('Who made it, as the Packages screen shows'),
    description: z.string().max(300).default('').describe('What it does, in a sentence or two, for the Packages screen'),
    page: z
      .string()
      .regex(/^(?!.*\.\.)[\w./-]+\.js$/, 'Name a .js file inside the package folder, such as page.js')
      .optional()
      .describe('The page code: a JavaScript file in the package folder that runs in each Onshape document tab while the package is on'),
    commands: z.array(manifestCommand).max(200).default([]).describe('The commands it adds'),
    settings: z.array(manifestSetting).max(200).default([]).describe('The settings it adds, in the order the Settings screen shows them'),
  })
  .strict()
  .superRefine((m, context) => {
    const check = (list: { id: string }[], field: 'commands' | 'settings') => {
      const seen = new Set<string>();
      for (const [index, { id }] of list.entries()) {
        if (!id.startsWith(`${m.id}.`)) context.addIssue({ code: 'custom', path: [field, index, 'id'], message: `Start it with the package's id: ${m.id}.` });
        if (seen.has(id)) context.addIssue({ code: 'custom', path: [field, index, 'id'], message: `${id} is declared twice` });
        seen.add(id);
      }
    };
    check(m.commands, 'commands');
    check(m.settings, 'settings');
  })
  .meta({ description: "A package's manifest.json: everything the package adds, which cadflow reads without running its code", examples: [acmeManifest] });
export type Manifest = z.infer<typeof manifest>;

export const packageState = z.enum(['off', 'on', 'failed', 'invalid']);

export const packageInfo = z.object({
  id: z.string().describe("The manifest's id, or packages/<folder> when no id can be read from it or another folder has the same id"),
  name: z.string(),
  version: z.string(),
  developer: z.string(),
  description: z.string(),
  folder: z.string().describe('The folder, inside the user folder'),
  on: z.boolean().describe('Whether the person turned it on, in packages.json'),
  state: packageState.describe('on, off, failed (on, but its code stopped with an error) or invalid (its manifest cannot be used)'),
  problem: z.string().optional().describe('Why it failed or cannot be used, with the file and line'),
  commands: z.array(z.object({ id: z.string(), title: z.string(), places: z.array(place), keys: z.array(z.string()) })),
  settings: z.array(z.object({ id: z.string(), title: z.string() })),
  reaches: z.array(z.string()).describe('What its code can reach, in plain words'),
});
export type PackageInfo = z.infer<typeof packageInfo>;

const packageNotFound = { 'package-not-found': 'No package in the user folder has that id.' };
const notSaved = { 'not-saved': 'packages.json could not be written.' };

export const packagesList = defineOperation({
  name: 'packages.list',
  description: "List the packages in the user folder's packages folder, with what each adds and whether it is on. The ones that are on come first, in the order they run.",
  access: 'read',
  args: z.object({}),
  result: z.object({ packages: z.array(packageInfo), problems: z.array(problem) }),
  errors: {},
});

export const packagesTurnOn = defineOperation({
  name: 'packages.turnOn',
  description: 'Turn a package on: its code runs in every Onshape tab and its commands, keys and settings appear. Saved to packages.json.',
  access: 'full',
  args: z.object({ id: z.string() }),
  result: z.object({ package: packageInfo }),
  errors: { ...packageNotFound, ...notSaved, invalid: 'The package cannot be used: its manifest has a mistake.' },
});

export const packagesTurnOff = defineOperation({
  name: 'packages.turnOff',
  description:
    'Turn a package off: its commands, keys and settings go at once, and every tab its code ran in loads again, which is the only way to stop that code. Saved to packages.json.',
  access: 'act',
  args: z.object({ id: z.string() }),
  result: z.object({ package: packageInfo }),
  errors: { ...packageNotFound, ...notSaved },
});

export const packagesMove = defineOperation({
  name: 'packages.move',
  description:
    'Move a package that is on to another place in the order packages run in, counted from 0. When packages handle the same event, the one earlier in the order runs first. Saved to packages.json, and it applies at once, with no restart.',
  access: 'act',
  args: z.object({ id: z.string(), index: z.number().int().min(0).describe('Its new place. Past the end means last') }),
  result: z.object({ packages: z.array(packageInfo) }),
  errors: { ...packageNotFound, ...notSaved, 'not-on': 'The package is off: only packages that are on have a place in the order.' },
});

export const packagesReload = defineOperation({
  name: 'packages.reload',
  description: 'Read a package again from its folder and restart its code in every tab, as after a rebuild.',
  access: 'full',
  args: z.object({ id: z.string() }),
  result: z.object({ package: packageInfo }),
  errors: packageNotFound,
});

export const toolkitCheck = z.object({
  piece: z.string().describe('What the toolkit looked for in Onshape\'s page, such as viewer'),
  ok: z.boolean(),
  message: z.string().optional(),
});

export const toolkitChecks = defineOperation({
  name: 'toolkit.checks',
  description:
    "What the toolkit found in a tab's Onshape page at its last self-test, and the place on screen. A piece that failed turns off only the functions that need it. Without an id, the tab on screen.",
  access: 'read',
  args: z.object({ id: z.number().int().positive().optional().describe("The tab's id, from tabs.list") }),
  result: z.object({
    place: z.enum(['none', 'onshape', 'partStudio', 'assembly']).describe('none: not an Onshape document'),
    tested: z.boolean().describe('Whether the self-test has run in this page yet'),
    checks: z.array(toolkitCheck),
  }),
  errors: { 'tab-not-found': 'No open tab has that id.', 'no-tab': 'No tab is open.' },
});
