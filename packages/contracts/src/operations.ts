import { z } from 'zod';
import { defineOperation } from './operation.ts';

const tabId = z.number().int().positive().describe("The tab's id, from tabs.list");

export const tab = z.object({
  id: tabId,
  url: z.string(),
  title: z.string(),
  active: z.boolean().describe('Whether this is the tab on screen'),
  loading: z.boolean(),
  canGoBack: z.boolean(),
  canGoForward: z.boolean(),
  favicon: z.string().optional().describe("The address of the page's icon"),
});
export type Tab = z.infer<typeof tab>;

const tabNotFound = { 'tab-not-found': 'No open tab has that id.' };

export const tabsList = defineOperation({
  name: 'tabs.list',
  description: 'List the open tabs, in order.',
  access: 'read',
  args: z.object({}),
  result: z.object({ tabs: z.array(tab) }),
  errors: {},
});

export const tabsOpen = defineOperation({
  name: 'tabs.open',
  description: 'Open a page in a new tab and show it.',
  access: 'act',
  args: z.object({ url: z.url({ protocol: /^https?$/ }).describe('An http or https address') }),
  result: z.object({ tab }),
  errors: {},
});

export const tabsSwitch = defineOperation({
  name: 'tabs.switch',
  description: 'Show a tab.',
  access: 'act',
  args: z.object({ id: tabId }),
  result: z.object({ tab }),
  errors: tabNotFound,
});

export const tabsClose = defineOperation({
  name: 'tabs.close',
  description: "Close a tab. A package in the tab listening for tab.closing can stop it, as to ask the person first.",
  access: 'act',
  args: z.object({ id: tabId }),
  result: z.object({ stoppedBy: z.string().optional().describe('The package that kept the tab open, if one did') }),
  errors: tabNotFound,
});

export const tabsScreenshot = defineOperation({
  name: 'tabs.screenshot',
  description: 'Take a picture of a tab as it is on screen. Without an id, the tab on screen.',
  access: 'read',
  args: z.object({ id: tabId.optional() }),
  result: z.object({
    png: z.string().describe('The picture as a PNG, in base64'),
    width: z.number().int(),
    height: z.number().int(),
  }),
  errors: { ...tabNotFound, 'no-tab': 'No tab is open.', 'not-on-screen': 'The tab is not on screen: switch to it, or show the window.' },
});

export const tabsMove = defineOperation({
  name: 'tabs.move',
  description: 'Move a tab to a place in the tab strip, counted from 0.',
  access: 'act',
  args: z.object({ id: tabId, index: z.number().int().min(0).describe('Past the end means last') }),
  result: z.object({ tabs: z.array(tab) }),
  errors: tabNotFound,
});

export const tabsReopen = defineOperation({
  name: 'tabs.reopen',
  description: 'Open the tab closed last again, at its address.',
  access: 'act',
  args: z.object({}),
  result: z.object({ tab }),
  errors: { 'nothing-closed': 'No tab has been closed since cadflow started.' },
});

export const tabsNavigate = defineOperation({
  name: 'tabs.navigate',
  description:
    'Go to what was typed in the address bar: an address, or words to search for. Without an id, the tab on screen.',
  access: 'act',
  args: z.object({ id: tabId.optional(), to: z.string().min(1).max(4000) }),
  result: z.object({ tab }),
  errors: { ...tabNotFound, 'no-tab': 'No tab is open.' },
});

export const problem = z.object({
  file: z.string().describe('The file in the user folder, such as settings.json or packages/acme.views/manifest.json'),
  line: z.number().int().positive().optional(),
  message: z.string(),
});
export type Problem = z.infer<typeof problem>;

export const logLine = z.object({
  seq: z.number().int().nonnegative().describe('Counts up from 0 each time cadflow starts'),
  time: z.string(),
  level: z.enum(['info', 'warn', 'error']),
  source: z.string().describe('What wrote the line: cadflow, control, or a package'),
  message: z.string(),
});
export type LogLine = z.infer<typeof logLine>;

export const logsRead = defineOperation({
  name: 'logs.read',
  description:
    "Read the log lines written since cadflow started. Earlier runs' logs stay in the user folder's logs folder.",
  access: 'read',
  args: z.object({
    after: z.number().int().min(-1).optional().describe('Only lines after this seq. Without it, the latest lines'),
    grep: z.string().max(200).optional().describe('Only lines containing this text, ignoring case'),
    limit: z.number().int().min(1).max(1000).default(200),
    wait: z.boolean().default(false).describe('If no line matches yet, wait for one, for up to 25 seconds'),
  }),
  result: z.object({
    lines: z.array(logLine),
    next: z.number().int().describe('Pass as `after` to read on from here'),
  }),
  errors: {},
});

export const appQuit = defineOperation({
  name: 'app.quit',
  description: "Close cadflow by its windows, the way a person would. Answers before it closes.",
  access: 'act',
  args: z.object({}),
  result: z.object({}),
  errors: {},
});

/** The files of the developer docs that ship inside each build. */
export const docsFiles = ['llms.txt', 'cadflow.d.ts', 'manifest.schema.json'] as const;

export const docsRead = defineOperation({
  name: 'docs.read',
  description:
    "Read the developer docs of the cadflow that answers, so they match it exactly. llms.txt holds every guide and the whole api reference; cadflow.d.ts holds the api's types for a package's code; manifest.schema.json is the JSON Schema of a package's manifest.json.",
  access: 'read',
  args: z.object({ file: z.enum(docsFiles).default('llms.txt').describe('Which file to read') }),
  result: z.object({
    version: z.string().describe("The running cadflow's version"),
    file: z.enum(docsFiles),
    text: z.string(),
  }),
  errors: {},
});

const point = { x: z.number().describe('Across the page, in CSS pixels from its left edge'), y: z.number().describe('Down the page, in CSS pixels from its top edge') };
const inputEvent = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('key'),
    key: z.string().min(1).max(30).describe("A key as Electron names it, such as Escape, Enter, A or F2"),
    modifiers: z.array(z.enum(['shift', 'control', 'alt', 'meta'])).max(4).optional(),
  }),
  z.object({ type: z.literal('move'), ...point }),
  z.object({ type: z.literal('click'), ...point, button: z.enum(['left', 'right', 'middle']).optional().describe('Without it, left') }),
]);

export const tabsInput = defineOperation({
  name: 'tabs.input',
  description:
    "Send key presses, pointer moves and clicks to the tab on screen, in order, as the person's keyboard and mouse would, through Electron's input path. For trying a package's interface from a scenario or an agent.",
  access: 'full',
  args: z.object({ events: z.array(inputEvent).min(1).max(100) }),
  result: z.object({}),
  errors: { 'no-tab': 'No tab is open.', 'not-on-screen': 'The tab is not on screen: switch to it, or show the window.' },
});
