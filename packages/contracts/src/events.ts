import { z } from 'zod';
import { defineOperation } from './operation.ts';
import { tabId } from './operations.ts';

/**
 * The events outside control can read. Most are cadflow's own events, seen after they happen;
 * the tab events are outside control's only, since packages live in a tab.
 */
export const outsideEventNames = [
  'tab.opened',
  'tab.closed',
  'tab.switched',
  'tab.navigated',
  'command.finished',
  'document.opened',
  'document.closed',
  'package.changed',
  'setting.changed',
  'person.idle',
  'person.active',
  'place.changed',
  'model.changed',
  'selection.changed',
] as const;
export const outsideEventName = z.enum(outsideEventNames);
export type OutsideEventName = z.infer<typeof outsideEventName>;

/** An event a package declares, by its id, such as acme.views.turned. */
export const packageEventName = z.string().max(100).regex(/^[a-z][a-z0-9-]*(\.[a-zA-Z][a-zA-Z0-9-]*)+$/, "Name cadflow's event, or a package's by its id, such as acme.views.turned");
const readableName = z.union([outsideEventName, packageEventName]);

/** The events a tab watches Onshape's page for, which it sends out only while a program reads them. */
export const watchedOutside = ['model.changed', 'selection.changed'] as const satisfies readonly OutsideEventName[];
export type WatchedOutside = (typeof watchedOutside)[number];

/** The events cadflow looks for only while someone hears them: a tab's, and the person going idle. */
export const heardOnDemand = [...watchedOutside, 'person.idle', 'person.active'] as const satisfies readonly OutsideEventName[];
export type HeardOnDemand = (typeof heardOnDemand)[number];

export const outsideEvent = z.object({
  seq: z.number().int(),
  time: z.string(),
  name: readableName.describe("cadflow's event, or a package's by its id"),
  tab: tabId.optional().describe('The tab it happened in, where there is one'),
  data: z.record(z.string(), z.json()),
});
export type OutsideEvent = z.infer<typeof outsideEvent>;

export const eventsRead = defineOperation({
  name: 'events.read',
  description:
    'Read what happened in cadflow since it started: tabs opened, closed, switched and navigated, commands finished, documents opened and closed, packages and settings changed, the place, the model and the selection changed, and the person going idle and coming back. Also the events that packages declare, by their ids such as acme.views.turned, from the packages the person lets outside programs call: an after-event once it is sent, a before-event once its handlers let it go ahead, with what they changed. Pass `next` back as `after` with `wait` to follow them. model.changed, selection.changed and packages\' events come only while a program reads them.',
  access: 'read',
  args: z.object({
    after: z.number().int().min(-1).optional().describe('Only events after this seq. Without it, the latest events'),
    names: z.array(readableName).max(200).optional().describe("Only these events, cadflow's or packages'. Without it, every one"),
    limit: z.number().int().min(1).max(1000).default(200),
    wait: z.boolean().default(false).describe('If no event matches yet, wait for one, for up to 25 seconds'),
  }),
  result: z.object({
    events: z.array(outsideEvent),
    next: z.number().int().describe('Pass as `after` to read on from here'),
  }),
  errors: {},
});
