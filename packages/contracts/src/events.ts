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

/** The events a tab watches Onshape's page for, which it sends out only while a program reads them. */
export const watchedOutside = ['model.changed', 'selection.changed'] as const satisfies readonly OutsideEventName[];
export type WatchedOutside = (typeof watchedOutside)[number];

/** The events cadflow looks for only while someone hears them: a tab's, and the person going idle. */
export const heardOnDemand = [...watchedOutside, 'person.idle', 'person.active'] as const satisfies readonly OutsideEventName[];
export type HeardOnDemand = (typeof heardOnDemand)[number];

export const outsideEvent = z.object({
  seq: z.number().int(),
  time: z.string(),
  name: outsideEventName,
  tab: tabId.optional().describe('The tab it happened in, where there is one'),
  data: z.record(z.string(), z.json()),
});
export type OutsideEvent = z.infer<typeof outsideEvent>;

export const eventsRead = defineOperation({
  name: 'events.read',
  description:
    'Read what happened in cadflow since it started: tabs opened, closed, switched and navigated, commands finished, documents opened and closed, packages and settings changed, the place, the model and the selection changed, and the person going idle and coming back. Pass `next` back as `after` with `wait` to follow them. model.changed and selection.changed come only while a program reads them.',
  access: 'read',
  args: z.object({
    after: z.number().int().min(-1).optional().describe('Only events after this seq. Without it, the latest events'),
    names: z.array(outsideEventName).max(outsideEventNames.length).optional().describe('Only these events. Without it, every one'),
    limit: z.number().int().min(1).max(1000).default(200),
    wait: z.boolean().default(false).describe('If no event matches yet, wait for one, for up to 25 seconds'),
  }),
  result: z.object({
    events: z.array(outsideEvent),
    next: z.number().int().describe('Pass as `after` to read on from here'),
  }),
  errors: {},
});
