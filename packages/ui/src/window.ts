// The window's own colours: painted before the shell loads, so there is no white flash in dark
// mode, and given to the system's window buttons. Keep in step with --chrome and --foreground in tokens.css.
export const windowBackground = { light: '#e3e6ea', dark: '#111214' } as const;
export const windowForeground = { light: '#1b1f24', dark: '#e8eaed' } as const;
// A view the window shows through, such as the overlay over the tabs.
export const transparent = '#00000000';

// The shell's two rows at the top of the window: the tab strip, which is also the title bar, and
// the toolbar with the address bar. Tabs fill the space below them.
export const tabRowHeight = 36;
const toolbarHeight = 40;
export const shellHeight = tabRowHeight + toolbarHeight;
// The bar under them while a change an outside program asked for waits for the person. It shows
// even with the rows hidden: a change must never wait where the person cannot see it.
export const approvalHeight = 40;
