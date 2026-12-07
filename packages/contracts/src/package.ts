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

const manifestCommand = z
  .object({
    id: ownId,
    title: z.string().min(1).max(80),
    places: z.array(place).min(1).default(['onshape']),
    keys: z.array(z.string().min(1).max(60)).max(4).optional().describe('Suggested keys. The person can change them'),
  })
  .strict();

const settingCommon = {
  id: ownId,
  title: z.string().min(1).max(80),
  description: z.string().max(300).default(''),
};

const manifestSetting = z.discriminatedUnion('type', [
  z.object({ ...settingCommon, type: z.literal('boolean'), default: z.boolean() }).strict(),
  z
    .object({
      ...settingCommon,
      type: z.literal('choice'),
      options: z.array(z.object({ value: z.string().min(1).max(60), label: z.string().min(1).max(80) }).strict()).min(1).max(50),
      default: z.string(),
    })
    .strict()
    .refine((s) => s.options.some((o) => o.value === s.default), { message: 'The default must be one of the options', path: ['default'] }),
  z.object({ ...settingCommon, type: z.literal('text'), default: z.string().max(2000) }).strict(),
]);

/**
 * A package's `manifest.json`: everything it adds, readable without running its code (PRD P2).
 * Every id it declares starts with its own id (P4).
 */
export const manifest = z
  .object({
    id: packageId,
    name: z.string().min(1).max(60),
    version: z.string().min(1).max(40),
    developer: z.string().min(1).max(60),
    description: z.string().max(300).default(''),
    page: z
      .string()
      .regex(/^(?!.*\.\.)[\w./-]+\.js$/, 'Name a .js file inside the package folder, such as page.js')
      .optional()
      .describe('The page code: a script that runs in each Onshape tab while the package is on'),
    commands: z.array(manifestCommand).max(200).default([]),
    settings: z.array(manifestSetting).max(200).default([]),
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
  });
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
  description: "List the packages in the user folder's packages folder, with what each adds and whether it is on.",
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
