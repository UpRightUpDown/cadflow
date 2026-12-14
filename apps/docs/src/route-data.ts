import { defineRouteMiddleware } from '@astrojs/starlight/route-data';
import { sectionOf } from './sections.ts';

// A page shows only its own section's sidebar, and its previous and next links stay inside it.
export const onRequest = defineRouteMiddleware((context) => {
  const route = context.locals.starlightRoute;
  const section = sectionOf(route.id);
  if (!section) return;
  const group = route.sidebar.find((entry) => entry.type === 'group' && entry.label === section.label);
  if (group?.type === 'group') route.sidebar = group.entries;
  const inside = (href: string | undefined) => href !== undefined && sectionOf(href.replace(context.url.origin, '').replace(import.meta.env.BASE_URL, '').replace(/^\/|\/$/g, '')) === section;
  if (!inside(route.pagination.prev?.href)) route.pagination.prev = undefined;
  if (!inside(route.pagination.next?.href)) route.pagination.next = undefined;
});
