import { z } from 'zod';
import { layout } from './layout.ts';
import { defineOperation } from './operation.ts';

export const tabId = z.number().int().positive().describe("The tab's id, from tabs.list");

export const tab = z.object({
  id: tabId,
  url: z.string(),
  title: z.string(),
  active: z.boolean().describe('Whether this is the active tab in the focused pane'),
  loading: z.boolean(),
  canGoBack: z.boolean(),
  canGoForward: z.boolean(),
  favicon: z.string().optional().describe("The address of the page's icon"),
  window: z.literal(true).optional().describe("Set when a package's own tab is in a window of its own"),
});
export type Tab = z.infer<typeof tab>;

/** Where a page is: `none` for a page that is not an Onshape document. */
export const pagePlace = z.enum(['none', 'onshape', 'partStudio', 'assembly', 'variableStudio', 'drawing']);

/** A picture, as tabs.screenshot and window.screenshot answer it. */
export const screenshot = z.object({
  png: z.string().describe('The picture as a PNG, in base64'),
  width: z.number().int(),
  height: z.number().int(),
});

export const tabNotFound = { 'tab-not-found': 'No open tab has that id.' };
const noTab = { 'no-tab': 'No tab is open.' };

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
  description: 'Open a page in a new tab and show it. Answers once the page has loaded and, for an Onshape document, Onshape has opened it and the page said where it is, or once the page failed to load. It sets no time limit of its own, so it waits as long as Onshape shows no tab of the document.',
  access: 'act',
  args: z.object({ url: z.url({ protocol: /^https?$/ }).describe('An HTTP or HTTPS address') }),
  result: z.object({
    tab,
    place: pagePlace.optional().describe('Where the page is: none for a page that is no Onshape document, and onshape for a document tab that is no Part Studio, Assembly, Variable Studio or Drawing. Missing when the load failed or was cut short, as by a redirect, or the tab closed or stopped working before the page said'),
  }),
  errors: { 'tab-not-found': 'The tab closed while its page was loading.' },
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
  description: "Close a tab. A package in the tab listening for tab.closing can stop it, such as to ask the person first.",
  access: 'act',
  args: z.object({ id: tabId }),
  result: z.object({ stoppedBy: z.string().optional().describe('The package that kept the tab open, if one did') }),
  errors: tabNotFound,
});

export const tabsScreenshot = defineOperation({
  name: 'tabs.screenshot',
  description: 'Take a picture of a visible tab. Without an id, use the active tab.',
  access: 'read',
  args: z.object({ id: tabId.optional() }),
  result: screenshot,
  errors: { ...tabNotFound, ...noTab, 'not-on-screen': 'The tab is not on screen: switch to it, or show the window.' },
});

export const tabsMove = defineOperation({
  name: 'tabs.move',
  description: 'Move a tab to a position in tabs.list, counted from 0 across all spaces and panes. Tabs in their own windows come last and cannot move until they return to the main window.',
  access: 'act',
  args: z.object({ id: tabId, index: z.number().int().min(0).describe('Past the end means last') }),
  result: z.object({ tabs: z.array(tab) }),
  errors: { ...tabNotFound, 'not-available': 'That tab is in a window of its own: move it back to the main window first.' },
});

export const tabsReopen = defineOperation({
  name: 'tabs.reopen',
  description: 'Open the tab closed last again, at its address.',
  access: 'act',
  args: z.object({}),
  result: z.object({ tab }),
  errors: { 'nothing-closed': 'No tab has been closed since cadflow started.', canceled: "A package's command.running handler stopped it." },
});

export const tabsNavigate = defineOperation({
  name: 'tabs.navigate',
  description:
    'Go to what was typed in the address bar: an address, or words to search for. Without an id, use the active tab.',
  access: 'act',
  args: z.object({ id: tabId.optional(), to: z.string().min(1).max(4000) }),
  result: z.object({ tab }),
  errors: { ...tabNotFound, ...noTab },
});

export const layoutGet = defineOperation({
  name: 'layout.get',
  description:
    "Read how the tabs are laid out: the spaces, each space's panes and the splits between them, the pane in front and whether the sidebar shows. To change the layout, run a layout command with commands.run, such as layout.splitRight, which answers the layout after it.",
  access: 'read',
  args: z.object({}),
  result: z.object({ layout }),
  errors: {},
});

export const problem = z.object({
  file: z.string().describe('The file in the user folder, such as settings.json or packages/acme.views/manifest.json'),
  line: z.number().int().positive().optional(),
  message: z.string(),
  package: z.string().optional().describe('The package it is about; absent for a mistake in one of cadflow\'s own files, such as packages.json'),
});
export type Problem = z.infer<typeof problem>;

/** A problem as one line of text, such as "keys.json, line 3: There is no command named tabs.nwe." */
export const problemText = (p: Problem) => `${p.file}${p.line ? `, line ${p.line}` : ''}: ${p.message}`;

const logLine = z.object({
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
  description: "Close cadflow as closing its window does. It runs the app.quit command, which a package's command.running handler can stop. Answers before cadflow closes.",
  access: 'act',
  args: z.object({}),
  result: z.object({ stoppedBy: z.string().optional().describe('The package that kept cadflow open, if one did') }),
  errors: {},
});

export const docsRead = defineOperation({
  name: 'docs.read',
  description:
    "Read the developer docs of the cadflow that answers, so they match it exactly. llms.txt says where each part of the docs is and links to the rest by path, such as reference/view.md or guides/first-package.md; cadflow.d.ts holds the API's types for a package's code; manifest.schema.json is the JSON Schema of a package's manifest.json.",
  access: 'read',
  args: z.object({ file: z.string().default('llms.txt').describe('Which file to read: llms.txt, a path it links to, cadflow.d.ts or manifest.schema.json') }),
  result: z.object({
    version: z.string().describe("The running cadflow's version"),
    file: z.string(),
    text: z.string(),
  }),
  errors: { 'no-file': 'The docs have no file at that path. llms.txt links to every file they have.' },
});
