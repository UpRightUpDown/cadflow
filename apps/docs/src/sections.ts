// The site's three sections. Each is a tab in the header and a group in the sidebar, and a page
// shows only its own section's sidebar. `base` is the folder under docs/ that holds the section.
export const sections = [
  { label: 'Use cadflow', base: 'use' },
  { label: 'Write a package', base: 'packages' },
  { label: 'Contribute', base: 'contribute' },
] as const;

/** The section a page id such as `packages/guides/first-package` is in, if any. */
export const sectionOf = (id: string) => sections.find((section) => id === section.base || id.startsWith(`${section.base}/`));
