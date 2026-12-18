import { defineRouteMiddleware, type StarlightRouteData } from '@astrojs/starlight/route-data';
import { sectionOf } from './sections.ts';

type Entries = StarlightRouteData['sidebar'];
const markTypes = (entries: Entries): Entries =>
  entries.map((entry) =>
    entry.type === 'group'
      ? { ...entry, entries: markTypes(entry.entries) }
      : entry.href.endsWith('/packages/reference/types/')
        ? { ...entry, isCurrent: true }
        : entry,
  );

// A page shows only its own section's sidebar, and its previous and next links stay inside it.
// A page in no section, such as the glossary, lists every section closed, then itself.
export const onRequest = defineRouteMiddleware((context) => {
  const route = context.locals.starlightRoute;
  const section = sectionOf(route.id);
  if (!section) {
    const here = (entry: (typeof route.sidebar)[number]) => entry.type === 'link' && entry.isCurrent;
    const self = route.sidebar.flatMap((entry) => (entry.type === 'group' ? entry.entries : [entry])).find(here);
    route.sidebar = [
      ...route.sidebar.flatMap((entry) =>
        entry.type === 'group' ? [{ ...entry, collapsed: true, entries: entry.entries.filter((inner) => !here(inner)) }] : [],
      ),
      ...(self ? [self] : []),
    ];
    route.pagination = { prev: undefined, next: undefined };
    return;
  }
  const group = route.sidebar.find((entry) => entry.type === 'group' && entry.label === section.label);
  if (group?.type === 'group') route.sidebar = group.entries;
  // A type's page is in no sidebar, so the sidebar marks the list of types instead.
  if (route.id.startsWith('packages/types/')) route.sidebar = markTypes(route.sidebar);
  const inside = (href: string | undefined) =>
    href !== undefined &&
    sectionOf(
      href
        .replace(context.url.origin, '')
        .replace(import.meta.env.BASE_URL, '')
        .replace(/^\/|\/$/g, ''),
    ) === section;
  if (!inside(route.pagination.prev?.href)) route.pagination.prev = undefined;
  if (!inside(route.pagination.next?.href)) route.pagination.next = undefined;
});
