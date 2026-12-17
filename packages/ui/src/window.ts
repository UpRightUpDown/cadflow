// The window's own colors: painted before the shell loads, so there is no white flash in dark
// mode, and given to the system's window buttons. Keep in step with --chrome, --toolbar and --foreground in tokens.css.
export const windowBackground = { light: '#e3e6ea', dark: '#111214' } as const;
export const windowForeground = { light: '#1b1f24', dark: '#e8eaed' } as const;
// A view the window shows through, such as the overlay over the tabs.
export const transparent = '#00000000';
export const toolbarBackground = { light: '#f7f8fa', dark: '#1c1e21' } as const;

// The native buttons keep their row even with the toolbar hidden on Windows and Linux.
export const tabRowHeight = 36;
export const shellHeight = 40;
// The bar under them while a change an outside program asked for waits for the person. It shows
// even with the rows hidden: a change must never wait where the person cannot see it.
export const approvalHeight = 40;

export function pageTop(platform: string, hidden: boolean, asking: boolean): number {
  const bar = hidden ? (platform === 'darwin' ? 0 : tabRowHeight) : shellHeight;
  return bar + (asking ? approvalHeight : 0);
}
