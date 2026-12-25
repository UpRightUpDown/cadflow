import { z } from 'zod';
import { outsideEventNames } from './events.ts';
import { defineOperation } from './operation.ts';
import { pagePlace, problem, tabId, tabNotFound } from './operations.ts';
import { proposalKind } from './proposals.ts';
import { edgeRefsType, observationType } from './geometry.ts';
import { fieldName, problemWith, sameShape, valueType } from './value-type.ts';

// Packages: the manifest a package declares itself with, and the operations that
// list, turn on, turn off and reload them.

/** The first words of ids that belong to cadflow itself, so no package can take one of its names. */
export const reservedIds = [
  'address',
  'app',
  'bars',
  'cadflow',
  'commands',
  'keys',
  'layout',
  'logs',
  'outside',
  'packages',
  'page',
  'palette',
  'programs',
  'screen',
  'search',
  'settings',
  'shell',
  'tabs',
  'toolkit',
  'tour',
  'updates',
  'window',
];

/**
 * cadflow's events, by name: a before-event runs through its listeners as a chain
 * that can change or stop it; an after-event tells each listener.
 */
export const eventKinds = {
  'command.running': 'before',
  'command.finished': 'after',
  'tab.closing': 'after',
  'place.changed': 'after',
  'document.opened': 'after',
  'document.closed': 'after',
  'setting.changed': 'after',
  'package.changed': 'after',
  'selection.changed': 'after',
  'pointer.moved': 'after',
  'model.changing': 'before',
  'model.changed': 'after',
  'dialog.opened': 'after',
} as const;
export const packageId = z
  .string()
  .regex(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/, 'Use lowercase words joined by dots, such as acme.views')
  .max(60)
  .refine((id) => !reservedIds.includes(id.split('.')[0]!), 'That first word belongs to cadflow');

/**
 * Where a command works. `onshape` is any Onshape document; `partStudio`, `assembly`, `variableStudio`,
 * `featureStudio` and `drawing` are the tab of the document on screen. `app` is anywhere, even with no document open: such a
 * command runs in the package's host.
 */
export const place = z.enum(['app', 'onshape', 'partStudio', 'assembly', 'variableStudio', 'featureStudio', 'drawing']);
export type Place = z.infer<typeof place>;
/** Each place as the person reads it. */
export const placeNames: Record<Place, string> = {
  app: 'Anywhere',
  onshape: 'Onshape documents',
  partStudio: 'Part Studios',
  assembly: 'Assemblies',
  variableStudio: 'Variable Studios',
  featureStudio: 'Feature Studios',
  drawing: 'Drawings',
};

const ownId = z.string().regex(/^[a-z][a-z0-9-]*(\.[a-zA-Z][a-zA-Z0-9-]*)+$/, 'Use dotted words, such as acme.views.turn');
const objectType = valueType.refine((type) => type.type === 'object', 'Give an object type: { "type": "object", "properties": { ... } }');

// The descriptions and examples below are the manifest's reference: the docs make the manifest
// reference page and manifest.schema.json from them, and every field needs one.
// Keys a package suggests for a command, or for the command that opens one of its tabs.
const suggestedKeys = z
  .array(z.string().min(1).max(60).describe('Such as Alt+Shift+C, written as the Keys screen shows keys'))
  .max(4)
  .optional()
  .describe('Suggested keys. They apply only where the person has not chosen otherwise, and the person can change them');

const manifestCommand = z
  .object({
    id: ownId.describe("The command's id: your package's id, a dot, then a name of its own, such as acme.count"),
    title: z.string().min(1).max(80).describe('What the palette and the Keys screen show, such as Count the features'),
    places: z
      .array(
        place.describe(
          'onshape is any Onshape document; partStudio, assembly, variableStudio, featureStudio and drawing are the kind of tab on screen; app is anywhere, even with no document open, and the command runs in your host code',
        ),
      )
      .min(1)
      .default(['onshape'])
      .describe('Where it works. cadflow offers it and runs its keys only there. app cannot be listed with another place'),
    keys: suggestedKeys,
    args: objectType
      .optional()
      .describe(
        "The arguments it takes, as an object type. cadflow fills in defaults, then refuses a run whose arguments do not fit, before any package's handler sees them and again after. Without it, it takes any object, unchecked",
      ),
    result: valueType
      .optional()
      .describe(
        'What it answers. cadflow refuses an answer that does not fit, from your code or from a package in its chain. Without it, the answer can be any JSON',
      ),
    defaults: z
      .record(fieldName, z.union([z.string(), z.number(), z.boolean()]))
      .optional()
      .describe(
        'A value for each field of `args` a caller may leave out, such as { "under": 2 }. Each names a string, number, integer or boolean field of `args` and fits it',
      ),
    picks: z
      .record(fieldName, z.literal('edges'))
      .optional()
      .describe(
        'Fields of `args` that a key or the palette may leave out, for the command\'s code to read the selection, such as { "edges": "edges" }. Each is an optional list of { id, path }, beside an optional `observation` field. An outside program must give the edges and the observation they were read against: cadflow opens no picker for it',
      ),
  })
  .strict()
  .refine((c) => !c.places.includes('app') || c.places.length === 1, {
    message: 'app runs in the host, so it cannot share a command with a place in a tab',
    path: ['places'],
  })
  .superRefine((c, context) => {
    // A key gives no arguments, so a command that must be given some has none.
    const given = (name: string) => c.defaults !== undefined && Object.hasOwn(c.defaults, name);
    const needed = (c.args?.required ?? []).filter((name) => !given(name));
    if (c.keys && c.keys.length > 0 && needed.length > 0)
      context.addIssue({
        code: 'custom',
        path: ['keys'],
        message: `A key gives no arguments, and ${c.id} needs ${needed.join(', ')}. Give each a default, or suggest no keys`,
      });
    const argOf = (name: string) => (c.args?.properties && Object.hasOwn(c.args.properties, name) ? c.args.properties[name] : undefined);
    for (const name of Object.keys(c.picks ?? {})) {
      const at = ['picks', name];
      if (!argOf(name)) context.addIssue({ code: 'custom', path: at, message: `${name} is not a field of args` });
      else if (c.args?.required?.includes(name))
        context.addIssue({ code: 'custom', path: at, message: `A key or the palette leaves ${name} out to pick the selection, so it cannot be required` });
      else if (!sameShape(argOf(name)!, edgeRefsType))
        context.addIssue({ code: 'custom', path: at, message: 'A pick of edges is a list of { id, path }, so a caller names edges and cadflow measures them' });
    }
    if (c.picks && Object.keys(c.picks).length > 0) {
      const seen = argOf('observation');
      if (!seen || c.args?.required?.includes('observation') || !sameShape(seen, observationType))
        context.addIssue({
          code: 'custom',
          path: ['args', 'properties', 'observation'],
          message: 'A command that picks takes the observation its edges were read against, as an optional observation field',
        });
      if (c.places.includes('app'))
        context.addIssue({ code: 'custom', path: ['picks'], message: 'The selection is in a tab, so a command in the app place picks nothing' });
    }
    for (const [name, value] of Object.entries(c.defaults ?? {})) {
      const field = c.args?.properties && Object.hasOwn(c.args.properties, name) ? c.args.properties[name] : undefined;
      if (!field) context.addIssue({ code: 'custom', path: ['defaults', name], message: `${name} is not a field of args` });
      else if (!['string', 'number', 'integer', 'boolean'].includes(field.type))
        context.addIssue({
          code: 'custom',
          path: ['defaults', name],
          message: `${name} is of type ${field.type}: only a string, number, integer or boolean field takes a default`,
        });
      else {
        const wrong = problemWith(field, value);
        if (wrong)
          context.addIssue({ code: 'custom', path: ['defaults', name], message: `The default does not fit ${name}: ${wrong.replace(/^the value: /, '')}` });
      }
    }
  })
  .meta({
    description: 'A command your code handles with cadflow.commands.handle: your page code, or your host code for a command in the app place',
    examples: [
      {
        id: 'acme.short',
        title: 'Find short edges',
        places: ['partStudio'],
        args: {
          type: 'object',
          properties: { under: { type: 'number', minimum: 0, description: 'The length an edge is shorter than, in millimeters' } },
          required: ['under'],
        },
        result: { type: 'array', items: { type: 'string' } },
        defaults: { under: 2 },
      },
    ],
  });

const corner = z.enum(['top-left', 'top-right', 'bottom-left', 'bottom-right']);

const manifestPanel = z
  .object({
    id: ownId.describe("The panel's id: your package's id, a dot, then a name of its own, such as acme.panel. Its commands are this id with .show and .close"),
    title: z.string().min(1).max(60).describe('The title cadflow draws on the panel, and names its commands with: Show Acme and Close Acme'),
    place: z.enum(['side', 'float']).describe('side is a column beside the document, where panels stack; float is over a corner of the 3D view'),
    corner: corner.optional().describe('For a float panel: the corner of the 3D view it sits in. bottom-right unless you name one'),
    keys: z
      .array(z.string().min(1).max(60).describe('Such as Alt+Shift+M, written as the Keys screen shows keys'))
      .max(4)
      .optional()
      .describe('Suggested keys for the command that shows it. The person can change them'),
  })
  .strict()
  .refine((p) => p.place === 'float' || p.corner === undefined, { message: 'Only a float panel has a corner', path: ['corner'] })
  .meta({
    description:
      'A panel your page code draws with cadflow.screen.panel. cadflow adds a command to show it and one to close it, which the palette, keys and outside programs run',
    examples: [{ id: 'acme.panel', title: 'Acme', place: 'side' }],
  });

const settingCommon = {
  id: ownId.describe("The setting's id: your package's id, a dot, then a name of its own, such as acme.view"),
  title: z.string().min(1).max(80).describe('What the Settings screen shows, such as View to turn to'),
  description: z.string().max(300).default('').describe('One or two sentences under the title on the Settings screen'),
  section: z
    .string()
    .min(1)
    .max(60)
    .optional()
    .describe("A heading the Settings screen puts it under, inside your package's settings, such as Export. Settings with the same section sit together"),
  when: z
    .object({
      setting: ownId.describe('Another setting of your package, such as acme.export'),
      is: z.union([z.boolean(), z.string(), z.number()]).describe('The value it must have. For a setting that holds several values, one of them'),
    })
    .strict()
    .optional()
    .describe(
      'Show this setting only while another setting of your package has a value, such as a format shown only while exporting is on. Your code still reads its value either way',
    ),
};

const option = z
  .object({
    value: z.string().min(1).max(60).describe('What your code reads'),
    label: z.string().min(1).max(80).describe('What the person sees'),
  })
  .strict()
  .describe('One choice');
const options = z.array(option).min(1).max(50).describe('The choices, in the order shown');

/** The longest text in a list setting, the most texts the list holds, and the longest secret. */
export const settingLimits = { listText: 500, listTexts: 200, secret: 4000 } as const;

// What a value of each type may be, whatever the setting. settingValueOf narrows it to a setting's
// options or limits.
const valueOfType = {
  boolean: z.boolean(),
  choice: z.string(),
  choices: z.array(z.string().describe("An option's value")),
  text: z.string().max(2000),
  number: z.number(),
  // Any spelling: the runtime reads keys, and writes them short before it keeps or compares them.
  key: z.string(),
  color: z.string().regex(/^#[0-9a-f]{6}$/, 'Write a color as # and six hex digits in lowercase, such as #e0792f'),
  list: z.array(z.string().min(1).max(settingLimits.listText).describe('One text')).max(settingLimits.listTexts),
  folder: z.string().max(1000),
  secret: z.string().max(settingLimits.secret),
};

/**
 * The values a setting takes: those of its type, inside its options or between its min and max. A
 * manifest's default is checked with it, and so is every value the person or a program gives.
 */
export function settingValueOf(setting: ManifestSetting): z.ZodType<boolean | string | number | string[]> {
  switch (setting.type) {
    case 'choice':
      return valueOfType.choice.refine((value) => setting.options.some((o) => o.value === value), 'It must be one of the options');
    case 'choices':
      return valueOfType.choices.refine(
        (values) => values.every((value) => setting.options.some((o) => o.value === value)) && new Set(values).size === values.length,
        'Each must be one of the options, once',
      );
    case 'number':
      return valueOfType.number.refine((value) => value >= (setting.min ?? -Infinity) && value <= (setting.max ?? Infinity), 'It must be between min and max');
    default:
      return valueOfType[setting.type];
  }
}

// Checks the default of a setting whose values depend on its other fields. It takes a plain object,
// since the setting's own type is made from the schemas that call it.
function defaultFits(setting: { default: unknown }, context: z.RefinementCtx): void {
  const issues = settingValueOf(setting as ManifestSetting).safeParse(setting.default).error?.issues ?? [];
  for (const issue of issues) context.addIssue({ code: 'custom', path: ['default', ...issue.path], message: issue.message });
}

const manifestSetting = z
  .discriminatedUnion('type', [
    z
      .object({
        ...settingCommon,
        type: z.literal('boolean').describe('An on/off switch'),
        default: valueOfType.boolean.describe('On or off until the person changes it'),
      })
      .strict()
      .meta({
        description: 'An on/off setting. Your code reads true or false',
        examples: [{ id: 'acme.announce', title: 'Say what was counted', type: 'boolean', default: true }],
      }),
    z
      .object({
        ...settingCommon,
        type: z.literal('choice').describe('One of a list'),
        options,
        default: valueOfType.choice.describe('The value chosen until the person changes it. It must be one of the options'),
      })
      .strict()
      .superRefine(defaultFits)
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
      .object({
        ...settingCommon,
        type: z.literal('text').describe('A line of text'),
        default: valueOfType.text.describe('The text until the person changes it'),
      })
      .strict()
      .meta({
        description: 'A line of text. Your code reads the text',
        examples: [{ id: 'acme.prefix', title: 'Notice prefix', type: 'text', default: 'Acme' }],
      }),
    z
      .object({
        ...settingCommon,
        type: z.literal('number').describe('A number, with a unit if it has one'),
        default: valueOfType.number.describe('The number until the person changes it'),
        min: z.number().optional().describe('The least number the person can give'),
        max: z.number().optional().describe('The greatest number the person can give'),
        step: z.number().positive().optional().describe('How far the arrows on the Settings screen move it, such as 0.1. The person can still type any number'),
        unit: z.string().min(1).max(12).optional().describe('What the Settings screen shows after the number, such as mm. Your code reads the number alone'),
      })
      .strict()
      .refine((s) => s.min === undefined || s.max === undefined || s.min <= s.max, { message: 'max must not be less than min', path: ['max'] })
      .superRefine(defaultFits)
      .meta({
        description: 'A number. Your code reads the number',
        examples: [{ id: 'acme.clearance', title: 'Hole clearance', type: 'number', default: 0.2, min: 0, step: 0.05, unit: 'mm' }],
      }),
    z
      .object({
        ...settingCommon,
        type: z.literal('choices').describe('Any number of a list'),
        options,
        default: valueOfType.choices.describe('The values chosen until the person changes them. Each must be one of the options'),
      })
      .strict()
      .superRefine(defaultFits)
      .meta({
        description: "Several choices from a list. Your code reads the chosen options' values",
        examples: [
          {
            id: 'acme.standards',
            title: 'Standards to offer',
            type: 'choices',
            options: [
              { value: 'iso', label: 'ISO' },
              { value: 'din', label: 'DIN' },
            ],
            default: ['iso'],
          },
        ],
      }),
    z
      .object({
        ...settingCommon,
        type: z.literal('key').describe('Keys the person presses'),
        default: valueOfType.key
          .max(100)
          .describe('The keys until the person changes them, written as the Keys screen shows keys, such as Alt+Shift+I. Empty for none'),
      })
      .strict()
      .meta({
        description:
          "Keys the person records on the Settings screen, such as keys your own panel listens for. Your code reads them as the Keys screen writes them, or an empty text for none. cadflow runs nothing on them: a key that runs a command belongs in the command's keys",
        examples: [{ id: 'acme.insert', title: 'Quick-insert key', type: 'key', default: 'Alt+Shift+I' }],
      }),
    z
      .object({
        ...settingCommon,
        type: z.literal('color').describe('A color'),
        default: valueOfType.color.describe('The color until the person changes it, such as #e0792f'),
      })
      .strict()
      .meta({
        description: 'A color. Your code reads it as # and six hex digits in lowercase',
        examples: [{ id: 'acme.highlight', title: 'Highlight color', type: 'color', default: '#e0792f' }],
      }),
    z
      .object({
        ...settingCommon,
        type: z.literal('list').describe('A list of texts the person builds up'),
        default: valueOfType.list.describe('The list until the person changes it'),
      })
      .strict()
      .meta({
        description: 'A list of texts the person adds to and takes from. Your code reads the texts in order',
        examples: [{ id: 'acme.prefixes', title: 'Part prefixes', type: 'list', default: ['BP-'] }],
      }),
    z
      .object({
        ...settingCommon,
        type: z.literal('folder').describe('A folder the person chooses'),
        default: z.literal('').default('').describe('Always empty: no folder is chosen until the person chooses one'),
        write: z.boolean().default(false).describe('Whether your host code may also change files in the folder. Without it, it may only read them'),
      })
      .strict()
      .meta({
        description:
          'A folder the person chooses on the Settings screen. Your code reads its full path, or an empty text while none is chosen. Your host code may read the files in it, and change them with write',
        examples: [{ id: 'acme.parts', title: 'Parts folder', type: 'folder' }],
      }),
    z
      .object({ ...settingCommon, type: z.literal('secret').describe('A secret, such as an API key') })
      .strict()
      .meta({
        description:
          "A secret, such as an API key or a token, which the person types on the Settings screen or your host code sets with cadflow.secrets.set. cadflow keeps it in the system's key store, never in settings.json, and only your host code reads it, with cadflow.secrets.get. It belongs to this computer: it does not travel with the user folder",
        examples: [{ id: 'acme.key', title: 'Acme API key', type: 'secret' }],
      }),
  ])
  .describe('A setting the person can change on the Settings screen. Its type decides the rest of its fields');
export type ManifestSetting = z.infer<typeof manifestSetting>;

/** The types a setting can have. */
export const settingType = z.enum(manifestSetting.options.map((s) => s.shape.type.value));

// Whether a setting can ever have a value, or hold it among several, as a when condition asks.
// Whether a secret is kept is not something another setting can wait on.
const canHave = (setting: ManifestSetting, is: boolean | string | number): boolean =>
  setting.type !== 'secret' && settingValueOf(setting).safeParse(setting.type === 'choices' || setting.type === 'list' ? [is] : is).success;

/**
 * The errors cadflow itself gives a call to a function, whoever calls: package code, host code or
 * an outside program. A function's own errors cannot reuse these codes, nor those below.
 */
export const callErrors = {
  'package-off': 'The package is off, missing or broken, or has not started in the tab on screen.',
  'function-not-found': 'The package, or cadflow, offers no function with that id.',
  'invalid-args': "The arguments do not fit the function's manifest. The message names the field.",
  'no-handler': 'The package runs, but its code has not handed cadflow the function.',
  'not-available':
    "The tab on screen is not an Onshape document, the part of Onshape's page the function needs is off, or host code or a package's own tab called a toolkit function, which runs only in page code.",
  failed: 'The function failed, or answered something its manifest does not allow.',
};
/** The errors cadflow also gives a call from a package's code. */
export const packageCallErrors = {
  'not-needed': "The calling package's manifest does not list the package in `needs`.",
  off: 'The calling package was turned off or stopped while its code still ran.',
};
/** The errors cadflow also gives a call to a host function. */
export const hostCallErrors = {
  'host-stopped':
    "The package's host stopped before it answered: it stopped by itself, stopped answering, or used too much memory. The next call starts it again.",
  'host-off': "The package's host stopped twice, or its code failed as it started, so cadflow left it off until the package changes or is turned off and on.",
};
/** The errors cadflow also gives a call from an outside program, before the call reaches a tab or host. */
const outsideCallErrors = {
  'package-not-found': 'No package in the packages folder offers the function.',
  'not-allowed': "The person has not let outside programs call the package's functions.",
};
/**
 * Whether a call's answer carries one of cadflow's own codes, rather than the function's or the
 * toolkit's own. The outside codes never come back in an answer, so the toolkit may use them too.
 */
export const isCallError = (code: string) => [callErrors, packageCallErrors, hostCallErrors].some((errors) => Object.hasOwn(errors, code));
/** An error as a caller gets it back: its code and its message. */
export const callFailure = z.object({ code: z.string(), message: z.string() });
const errorCode = z
  .string()
  .regex(/^[a-z][a-z0-9-]*$/, 'Use lowercase words joined by -, such as no-part-studio')
  .max(40)
  .refine((code) => !isCallError(code) && !Object.hasOwn(outsideCallErrors, code), "That code is one of cadflow's own for a call");

const manifestFunction = z
  .object({
    id: ownId.describe("The function's id: your package's id, a dot, then a name of its own, such as acme.features"),
    description: z.string().min(1).max(300).describe('What it does and answers, for its docs and types'),
    args: objectType
      .optional()
      .describe('The arguments it takes, as an object type. cadflow refuses a call whose arguments do not fit. Without it, it takes no arguments'),
    result: valueType.optional().describe('What it answers. cadflow refuses an answer that does not fit. Without it, the answer can be any JSON'),
    errors: z
      .record(errorCode, z.string().min(1).max(300))
      .default({})
      .describe(
        'The errors your code can throw on purpose, as code and meaning. A caller gets an error with that code; an error whose code is not listed reaches the caller as failed',
      ),
    host: z.boolean().default(false).describe('Whether its code is in your host code. If false, it is in your page code and runs in the tab'),
  })
  .strict()
  .meta({
    description:
      'A function other packages can call with cadflow.functions.call. Your page code, or your host code for a host function, hands cadflow its code with cadflow.functions.handle',
    examples: [
      {
        id: 'acme.features',
        description: 'Answers how many features the Part Studio on screen has.',
        args: { type: 'object', properties: { failing: { type: 'boolean', description: 'Count only the features that failed' } } },
        result: { type: 'object', properties: { features: { type: 'integer' } }, required: ['features'] },
        errors: { 'wrong-place': 'The tab on screen is not a Part Studio.' },
      },
    ],
  });

const manifestEvent = z
  .object({
    id: ownId.describe("The event's id: your package's id, a dot, then a name of its own, such as acme.turned"),
    kind: z
      .enum(['before', 'after'])
      .describe('before: sent just before something your code does, and its handlers run as a chain that can change or stop it. after: sent once it happened'),
    description: z.string().min(1).max(300).describe('When it is sent, for its docs and types'),
    data: objectType.optional().describe('What it carries, as an object type. cadflow refuses an event that does not fit. Without it, it carries no fields'),
  })
  .strict()
  .meta({
    description: 'An event your page code sends with cadflow.events.emit, which other packages hear with cadflow.events.on',
    examples: [
      {
        id: 'acme.turned',
        kind: 'after',
        description: 'Acme turned the view.',
        data: { type: 'object', properties: { view: { type: 'string' } }, required: ['view'] },
      },
    ],
  });

// A host name such as api.acme.example: no scheme, port or path, which cadflow would otherwise
// have to read the same way the host's requests do. Onshape's own sites are the onshape ask, whose
// review line says page code acts as the person there.
const hostName = '[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*';
const ofOnshape = (host: string) => host === 'onshape.com' || host.endsWith('.onshape.com');
const site = z
  .string()
  .max(253)
  .regex(new RegExp(`^(\\*|${hostName})$`), 'Name a host in lowercase, such as api.acme.example, with no https://, port or path, or * for any site')
  .refine((host) => !ofOnshape(host), 'Ask for onshape instead of naming its sites');
const browserSite = z
  .string()
  .max(253)
  .regex(
    new RegExp(`^${hostName}$`),
    'Name each site the browser may open by its host in lowercase, such as login.acme.example, with no https://, port or path',
  )
  .refine((host) => !ofOnshape(host), "The person's browser does not open Onshape for you. cadflow.tabs.open opens a document in a cadflow tab");
// A program by its name alone, found the way the person's command line finds it.
const programName = z
  .string()
  .max(60)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/, 'Name a program by its name alone, such as git, with no folder');

const manifestAsks = z
  .object({
    browser: z
      .array(browserSite.describe('A host name, such as login.acme.example, or 127.0.0.1 for a program on this computer'))
      .max(20)
      .default([])
      .describe(
        "The sites your host code may open in the person's own browser, such as to sign them in, over HTTPS, or HTTP on this computer. Each is exactly that host",
      ),
    data: z
      .boolean()
      .default(false)
      .describe('A folder of your own in the user folder, data/<your id>, where your host code reads and writes files. It stays when your package updates'),
    network: z
      .array(site.describe('A host name, such as api.acme.example, or * for any site'))
      .max(20)
      .default([])
      .describe(
        'The sites your code may reach. Host code sends requests to each over HTTP or HTTPS; page code fetches, opens WebSockets, shows pictures and loads what its styles name from each over HTTPS. Each is exactly that host; * is any site, Onshape included',
      ),
    onshape: z
      .boolean()
      .default(false)
      .describe("Whether your page code may send its own requests to Onshape's site, as the person, in every document they can open"),
    programs: z
      .array(programName.describe('A program, such as git'))
      .max(20)
      .default([])
      .describe("The programs on the person's computer your host code may run, by name, such as git"),
    workspaces: z
      .boolean()
      .default(false)
      .describe(
        "Whether your page code may delete workspaces of the person's documents with cadflow.document.deleteWorkspace, which Onshape's undo cannot bring back. Main and workspaces open in cadflow are never deleted",
      ),
  })
  .strict()
  .meta({
    description:
      'What your code may reach beyond its own memory and the page it runs in. It gets nothing it does not ask for, and the person sees each before turning your package on',
    examples: [{ data: true, network: ['api.acme.example'], programs: ['git'] }],
  });

const manifestNeed = z
  .object({
    id: packageId.describe("The package's id, such as acme"),
    optional: z
      .boolean()
      .default(false)
      .describe('Whether your package also works without it. A required package is turned on first, and your package does not run without it'),
    commands: z
      .array(ownId.describe("A command's id, such as acme.edges.short"))
      .max(50)
      .optional()
      .describe(
        'The commands of this package your code runs with cadflow.commands.run, by id. The person sees each before turning your package on, and a release that runs more waits for them to agree',
      ),
  })
  .strict()
  .superRefine((need, context) => {
    for (const [index, command] of (need.commands ?? []).entries()) {
      if (!command.startsWith(`${need.id}.`))
        context.addIssue({ code: 'custom', path: ['commands', index], message: `${command} is not a command of ${need.id}. Start it with ${need.id}.` });
      if (need.commands!.indexOf(command) !== index) context.addIssue({ code: 'custom', path: ['commands', index], message: `${command} is listed twice` });
    }
  })
  .meta({
    description: 'A package whose functions your code calls, whose events it hears or whose commands it runs',
    examples: [{ id: 'acme' }, { id: 'globex', optional: true }, { id: 'acme.edges', commands: ['acme.edges.short'] }],
  });

const manifestTab = z
  .object({
    // Room for .close, within the 200 characters a tab's call may name.
    id: ownId
      .max(194)
      .describe(
        "The tab's id: your package's id, a dot, then a name of its own, such as acme.parts. cadflow gives it a command to show it and one to close it, such as acme.parts.show and acme.parts.close",
      ),
    title: z.string().min(1).max(80).describe('Its name in the palette, as in Show Parts browser and Close Parts browser. The tab shows the title of its page'),
    page: z
      .string()
      .regex(/^(?!.*\.\.)(?!.*\/\.?\/)[\w-][\w./-]*\.html$/, 'Name an .html file inside the package folder, such as tabs/parts.html')
      .describe('The page the tab shows: an HTML file in the package folder. It and the files it loads come only from the package folder'),
    keys: suggestedKeys.describe(
      'Suggested keys for its show command. They apply only where the person has not chosen otherwise, and the person can change them',
    ),
  })
  .strict()
  .meta({
    description: 'A tab of your own: a page from your package folder, apart from Onshape, that opens beside the Onshape tabs',
    examples: [{ id: 'acme.parts', title: 'Parts browser', page: 'tabs/parts.html' }],
  });

/** The ids of the commands that show and close a panel, or a package's own tab. */
export const panelCommands = (panel: string) => [`${panel}.show`, `${panel}.close`] as const;

// A name or version goes into comments in the generated types, where a line break would end the comment.
const oneLine = /^[^\n\r\u2028\u2029]*$/;

/**
 * A package's `manifest.json`: everything it adds, readable without running its code.
 * Every id it declares starts with its own id.
 */
export const manifest = z
  .object({
    $schema: z.string().optional().describe("Where your editor finds this file's schema, such as ./manifest.schema.json. cadflow ignores it"),
    id: packageId.describe("The package's id: lowercase words joined by dots, such as acme. Every id the manifest declares starts with it and a dot"),
    name: z.string().min(1).max(60).regex(oneLine, 'Keep it on one line').describe('The name the person sees, such as Acme'),
    version: z.string().min(1).max(40).regex(oneLine, 'Keep it on one line').describe('Such as 1.0.0'),
    developer: z.string().min(1).max(60).regex(oneLine, 'Keep it on one line').describe('Who made it, as the Packages screen shows'),
    description: z.string().max(300).default('').describe('What it does, in a sentence or two, for the Packages screen'),
    page: z
      .string()
      .regex(/^(?!.*\.\.)[\w./-]+\.js$/, 'Name a .js file inside the package folder, such as page.js')
      .optional()
      .describe('The page code: a JavaScript file in the package folder that runs in each Onshape document tab while the package is on'),
    host: z
      .string()
      .regex(/^(?!.*\.\.)[\w./-]+\.js$/, 'Name a .js file inside the package folder, such as host.js')
      .optional()
      .describe(
        "The host code: a JavaScript file in the package folder that runs in your package's host, a process of its own, from when something first needs it until it has been idle a while",
      ),
    asks: manifestAsks
      .optional()
      .describe(
        "What your code may reach: its own data folder, sites on the network, the person's own browser, Onshape as the person, programs, and deleting workspaces",
      ),
    commands: z.array(manifestCommand).max(200).default([]).describe('The commands it adds'),
    panels: z.array(manifestPanel).max(20).default([]).describe('The panels its page code draws beside the document or over the 3D view'),
    settings: z.array(manifestSetting).max(200).default([]).describe('The settings it adds, in the order the Settings screen shows them'),
    functions: z.array(manifestFunction).max(200).default([]).describe('The functions it offers other packages'),
    events: z.array(manifestEvent).max(200).default([]).describe('The events it sends, which other packages can hear'),
    needs: z.array(manifestNeed).max(50).default([]).describe('The packages it calls or hears, each required or optional'),
    tabs: z.array(manifestTab).max(20).default([]).describe('The tabs of its own it can open, each with a command that opens it'),
    proposes: z
      .array(proposalKind.describe("fillet: round edges of a Part Studio's parts"))
      .max(10)
      .default([])
      .describe(
        'The kinds of change to the model your page code can propose with cadflow.propose. A proposal changes nothing: the person, or a program, sees it and applies it in Onshape',
      ),
  })
  .strict()
  .superRefine((m, context) => {
    const check = (list: { id: string }[], field: 'commands' | 'panels' | 'settings' | 'functions' | 'events' | 'tabs') => {
      const seen = new Set<string>();
      for (const [index, { id }] of list.entries()) {
        if (!id.startsWith(`${m.id}.`)) context.addIssue({ code: 'custom', path: [field, index, 'id'], message: `Start it with the package's id: ${m.id}.` });
        if (seen.has(id)) context.addIssue({ code: 'custom', path: [field, index, 'id'], message: `${id} is declared twice` });
        seen.add(id);
      }
    };
    check(m.commands, 'commands');
    check(m.panels, 'panels');
    const commandIds = new Set(m.commands.map((c) => c.id));
    for (const [index, { id }] of m.panels.entries()) {
      for (const made of panelCommands(id)) {
        if (commandIds.has(made))
          context.addIssue({
            code: 'custom',
            path: ['panels', index, 'id'],
            message: `${made} is already one of your commands, and the panel makes a command with that id`,
          });
      }
    }
    if (m.panels.length > 0 && !m.page) context.addIssue({ code: 'custom', path: ['panels'], message: 'Page code draws a panel. Add page' });
    check(m.settings, 'settings');
    check(m.functions, 'functions');
    check(m.events, 'events');
    check(m.tabs, 'tabs');
    // A tab gets a show and a close command as a panel does, so its ids keep clear of both.
    const panelMade = new Set(m.panels.flatMap((p) => panelCommands(p.id)));
    for (const [index, { id }] of m.tabs.entries()) {
      for (const made of panelCommands(id)) {
        if (commandIds.has(made) || panelMade.has(made))
          context.addIssue({
            code: 'custom',
            path: ['tabs', index, 'id'],
            message: `${made} is already one of your commands, and the tab makes a command with that id`,
          });
      }
    }
    const ids = new Set(m.settings.map((s) => s.id));
    for (const [index, { id, when }] of m.settings.entries()) {
      if (when === undefined) continue;
      if (when.setting === id) context.addIssue({ code: 'custom', path: ['settings', index, 'when', 'setting'], message: 'A setting cannot wait on itself' });
      else if (!ids.has(when.setting))
        context.addIssue({ code: 'custom', path: ['settings', index, 'when', 'setting'], message: `${when.setting} is not a setting of this package` });
      else if (
        !canHave(
          m.settings.find((s) => s.id === when.setting)!,
          when.is,
        )
      ) {
        context.addIssue({
          code: 'custom',
          path: ['settings', index, 'when', 'is'],
          message: `${when.setting} never has the value ${JSON.stringify(when.is)}`,
        });
      }
    }
    // Only host code can use data and programs, run a host function or a command in the app place.
    if (!m.host) {
      if (m.asks && (m.asks.data || m.asks.programs.length > 0 || m.asks.browser.length > 0))
        context.addIssue({ code: 'custom', path: ['asks'], message: 'Only host code can use data, programs and browser. Add host' });
      for (const [index, c] of m.commands.entries())
        if (c.places.includes('app'))
          context.addIssue({ code: 'custom', path: ['commands', index, 'places'], message: 'A command in the app place runs in host code. Add host' });
      for (const [index, f] of m.functions.entries())
        if (f.host) context.addIssue({ code: 'custom', path: ['functions', index, 'host'], message: 'A host function runs in host code. Add host' });
    }
    if (!m.page && m.proposes.length > 0) context.addIssue({ code: 'custom', path: ['proposes'], message: 'Page code proposes changes. Add page' });
    if (new Set(m.proposes).size !== m.proposes.length) context.addIssue({ code: 'custom', path: ['proposes'], message: 'List each kind once' });
    if (!m.page && m.asks?.onshape)
      context.addIssue({ code: 'custom', path: ['asks', 'onshape'], message: 'Only page code reaches Onshape as the person. Add page' });
    if (!m.page && m.asks?.workspaces)
      context.addIssue({ code: 'custom', path: ['asks', 'workspaces'], message: 'Only page code deletes workspaces. Add page' });
    for (const [index, { id }] of m.events.entries()) {
      if (Object.hasOwn(eventKinds, id) || (outsideEventNames as readonly string[]).includes(id))
        context.addIssue({ code: 'custom', path: ['events', index, 'id'], message: `${id} is one of cadflow's events` });
    }
    const needed = new Set<string>();
    for (const [index, { id }] of m.needs.entries()) {
      if (id === m.id) context.addIssue({ code: 'custom', path: ['needs', index, 'id'], message: 'A package does not need itself' });
      if (needed.has(id)) context.addIssue({ code: 'custom', path: ['needs', index, 'id'], message: `${id} is listed twice` });
      needed.add(id);
    }
  })
  .meta({ description: "A package's manifest.json: everything the package adds, which cadflow reads without running its code" });
export type Manifest = z.infer<typeof manifest>;

const packageSource = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('github'), repo: z.string().describe('Such as acme/notes'), tag: z.string().describe("The installed release's tag") }),
    z.object({ type: z.literal('folder'), path: z.string().describe('The folder it loads from, in place') }),
    z.object({ type: z.literal('copied') }),
  ])
  .describe(
    'Where it came from: a GitHub release, which updates itself; a folder the person picked, loaded in place and never updated; or a folder copied into the packages folder by hand, never updated',
  );
export type PackageSource = z.infer<typeof packageSource>;

export const packageState = z.enum(['off', 'on', 'failed', 'waiting', 'invalid']);

export const packageInfo = z.object({
  id: z.string().describe("The manifest's id, or packages/<folder> when no id can be read from it or another folder has the same id"),
  name: z.string(),
  version: z.string(),
  developer: z.string(),
  description: z.string(),
  folder: z.string().describe('The folder, inside the user folder'),
  on: z.boolean().describe('Whether the person turned it on, in packages.json'),
  state: packageState.describe(
    'on, off, failed (on, but its code stopped with an error), waiting (on, but a package it requires is off, missing or broken) or invalid (its manifest cannot be used)',
  ),
  problem: z.string().optional().describe('Why it failed or cannot be used, with the file and line'),
  commands: z.array(z.object({ id: z.string(), title: z.string(), places: z.array(place), keys: z.array(z.string()) })),
  settings: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      secret: z.boolean().describe("A secret, which cadflow keeps in the system's key store and removing the package clears"),
    }),
  ),
  functions: z.array(z.object({ id: z.string(), description: z.string() })).describe('The functions it offers other packages'),
  events: z.array(z.object({ id: z.string(), kind: z.enum(['before', 'after']) })).describe('The events it sends'),
  needs: z.array(z.object({ id: z.string(), optional: z.boolean() })).describe('The packages it calls or hears'),
  proposes: z.array(proposalKind).optional().describe('The kinds of change to the model it can propose, when it proposes any'),
  outside: z.boolean().describe('Whether the person lets outside programs call its functions and hear its events, in packages.json'),
  reaches: z.array(z.string()).describe('What it asks for: what its code can reach, in plain words'),
  host: z
    .object({
      state: z
        .enum(['stopped', 'starting', 'running', 'off'])
        .describe('off: it stopped twice, or its code failed as it started, so cadflow left it off until the package changes or is turned off and on'),
      pid: z.number().int().optional().describe("Its process's id, while it runs"),
      problem: z.string().optional().describe('Why it is off'),
    })
    .optional()
    .describe(
      'For a package with host code that runs: what its host is doing. A host starts when something first needs it and stops when it has been idle a while',
    ),
  source: packageSource,
  review: z.string().optional().describe('For a package waiting to be installed: names exactly what was shown. Pass it to packages.agree'),
  update: z
    .object({
      version: z.string(),
      tag: z.string().describe("The release's tag on GitHub"),
      review: z.string().describe('Names exactly this release. Pass it to packages.agree'),
      reaches: z.array(z.string()).describe('What it asks for that the installed version does not'),
    })
    .optional()
    .describe('A newer release that waits for the person to agree, because it asks for more than the installed version'),
  refused: z
    .string()
    .optional()
    .describe(
      "Why the last update check refused its update: the repository at its address is no longer the one it was installed from, by GitHub's repository id. The installed version keeps working",
    ),
});
export type PackageInfo = z.infer<typeof packageInfo>;

export const packageNotFound = { 'package-not-found': 'No package in the user folder has that id.' };
const notSaved = { 'not-saved': 'packages.json could not be written.' };

export const packagesList = defineOperation({
  name: 'packages.list',
  description:
    "List the packages in the user folder's packages folder, with what each adds and whether it is on. The ones that are on come first, in the order they run.",
  access: 'read',
  args: z.object({}),
  result: z.object({
    packages: z.array(packageInfo),
    installs: z.array(packageInfo).describe('Packages got ready by packages.install that wait for the person to review and agree'),
    problems: z.array(problem),
  }),
  errors: {},
});

export const packagesTurnOn = defineOperation({
  name: 'packages.turnOn',
  description:
    'Turn a package on: its code runs in every Onshape tab and its commands, bindings and settings appear. Saved to packages.json. It runs the command of the same name.',
  access: 'full',
  args: z.object({ id: z.string() }),
  result: z.object({ package: packageInfo }),
  errors: {
    ...packageNotFound,
    ...notSaved,
    invalid: 'The package cannot be used: its manifest has a mistake.',
    needs: 'A package it requires is missing or cannot be used. The message names it.',
  },
});

export const packagesTurnOff = defineOperation({
  name: 'packages.turnOff',
  description:
    'Turn a package off: its commands, bindings and settings go at once, and its code stops in every tab, which stays as it is. Saved to packages.json. It runs the command of the same name.',
  access: 'act',
  args: z.object({ id: z.string() }),
  result: z.object({ package: packageInfo }),
  errors: { ...packageNotFound, ...notSaved },
});

export const packagesMove = defineOperation({
  name: 'packages.move',
  description:
    'Move a package that is on to another place in the order packages run in, counted from 0. When packages handle the same event, the one earlier in the order runs first. Saved to packages.json, and it applies at once, with no restart. It runs the command of the same name.',
  access: 'act',
  args: z.object({ id: z.string(), index: z.number().int().min(0).describe('Its new place. Past the end means last') }),
  result: z.object({ packages: z.array(packageInfo) }),
  errors: { ...packageNotFound, ...notSaved, 'not-on': 'The package is off: only packages that are on have a place in the order.' },
});

export const packagesReload = defineOperation({
  name: 'packages.reload',
  description: 'Read a package again from its folder and restart its code in every tab, as after a rebuild. It runs the command of the same name.',
  access: 'full',
  args: z.object({ id: z.string() }),
  result: z.object({ package: packageInfo }),
  errors: packageNotFound,
});

export const packagesAllowOutside = defineOperation({
  name: 'packages.allowOutside',
  description:
    "Let outside programs call a package's functions and hear its events, or stop them. Only the person can allow it, from the Packages screen or by editing packages.json; an outside program can stop it but not allow it. Saved to packages.json.",
  access: 'full',
  args: z.object({ id: z.string(), allowed: z.boolean() }),
  result: z.object({ package: packageInfo }),
  errors: { ...packageNotFound, ...notSaved, 'not-allowed': 'An outside program asked to allow it. Only the person can.' },
});

export const packagesDocs = defineOperation({
  name: 'packages.docs',
  description:
    "A package's reference, made from its manifest: its functions, events, commands and settings in Markdown, and the TypeScript types of its functions and events. Save the types beside your page code, next to cadflow.d.ts, and calls to its functions are checked.",
  access: 'read',
  args: z.object({ id: z.string() }),
  result: z.object({
    markdown: z.string().describe('The reference, in Markdown'),
    types: z
      .string()
      .describe(
        "The types, as a .d.ts file named after the package, such as acme.d.ts. It adds the package's functions to FunctionMap and its events to EventMap",
      ),
  }),
  errors: { ...packageNotFound, invalid: 'The package cannot be used: its manifest has a mistake.' },
});

export const functionsCall = defineOperation({
  name: 'functions.call',
  description:
    "Call a package's function, as another package would, or a toolkit function by its name in cadflow.d.ts, such as cadflow.document.info, and answer what it gave back. A page function or a toolkit function runs in the tab you name, on screen or not, or else in the tab on screen, once that tab has loaded, and a page function once its package has started there. A host function runs in the package's host and needs no tab. packages.docs gives each package function's arguments, answer and errors. The person must first allow outside programs to call a package's functions, on the Packages screen. Toolkit functions need no allowing.",
  access: 'act',
  args: z.object({
    id: z.string().describe("The function's id, such as acme.features"),
    args: z.record(z.string(), z.json()).optional().describe('Its arguments, which must fit its manifest'),
    tab: tabId.optional().describe('The tab to run in, from tabs.list, on screen or not. Without it, the tab on screen'),
  }),
  result: z.object({
    result: z.json().optional().describe('What it answered, if it answered anything'),
    error: callFailure
      .optional()
      .describe(
        "The function's own error, with one of the codes its manifest lists or the toolkit's own, if it threw one, or canceled if the person ran Stop what is running before it answered",
      ),
  }),
  errors: {
    ...outsideCallErrors,
    ...callErrors,
    ...hostCallErrors,
    ...tabNotFound,
    'not-on-screen': 'You named no tab, and another came on screen before the call could run.',
    // An outside program can name a tab and calls no host code, so its not-available reads its own way.
    'not-available':
      "No tab is open, the page of the tab you named failed to load, the tab is not an Onshape document, or the part of Onshape's page the function needs is off.",
  },
});

export const toolkitCheck = z.object({
  piece: z.string().max(100).describe("What the toolkit looked for in Onshape's page, such as viewer"),
  ok: z.boolean(),
  message: z.string().max(1000).optional(),
});

export const toolkitChecks = defineOperation({
  name: 'toolkit.checks',
  description:
    "What the toolkit found in a tab's Onshape page at its last self-test, and the place on screen. A piece that failed turns off only the functions that need it. Without an id, the tab on screen.",
  access: 'read',
  args: z.object({ id: tabId.optional() }),
  result: z.object({
    place: pagePlace.describe('none: not an Onshape document'),
    tested: z.boolean().describe('Whether the self-test has run in this page yet'),
    checks: z.array(toolkitCheck),
  }),
  errors: { ...tabNotFound, 'not-available': 'No tab is open, or the tab has no page yet: switch to it first.' },
});
