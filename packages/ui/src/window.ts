// The window's own colours: painted before the shell loads, so there is no white flash in dark
// mode, and given to the system's window buttons. Keep in step with --chrome and --foreground in tokens.css.
export const windowBackground = { light: '#e3e6ea', dark: '#111214' } as const;
export const windowForeground = { light: '#1b1f24', dark: '#e8eaed' } as const;

// The shell's two rows at the top of the window: the tab strip, which is also the title bar, and
// the toolbar with the address bar. Tabs fill the space below them.
export const tabRowHeight = 36;
export const toolbarHeight = 40;
export const shellHeight = tabRowHeight + toolbarHeight;

// The first-run tour's row, under the toolbar while the tour runs. The page moves down to make room.
export const tourRowHeight = 36;
