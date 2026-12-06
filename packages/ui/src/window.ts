// The window's own background, painted before the shell loads so there is no white flash in dark
// mode. Keep in step with --background in tokens.css.
export const windowBackground = { light: '#f7f8fa', dark: '#1a1c1f' } as const;

// The height of the shell's one row at the top of the window (PRD B6). Tabs fill the space below it.
export const shellRowHeight = 36;
