// The names of the messages between the main process and cadflow's own pages. Kept apart from
// the schemas so the preload that runs in every tab stays small.
export const channels = {
  /** Shell to main, invoked: run an operation. Answers `{ result }` or `{ error: { code, message } }`. */
  call: 'cadflow:call',
  /** Main to shell: a new ShellState. */
  state: 'cadflow:state',
  /** Main to shell: a ShellEvent. */
  event: 'cadflow:event',
  /** Any page to main: whether the focus is in a text box now. */
  editable: 'cadflow:editable',
  /** Shell to main: the keys screen is recording keys, so they must not run commands. */
  recording: 'cadflow:recording',
  /** Shell to main: why a command failed that a screen ran and said it would show, but that screen went first. */
  unshown: 'cadflow:unshown',
  /** Shell to main: where the control the tour's step points at sits, so the overlay can point at it. */
  tourAnchor: 'cadflow:tour-anchor',
  /** Shell to main: draw or clear the drop target over the native pages. */
  preview: 'cadflow:preview',
  /** A tab to main: whether a package holds its keyboard and pointer now, so every key reaches the page, Esc among them. */
  holding: 'cadflow:holding',
  /** A tab to main: whether a step or one of Onshape's commands waits on Onshape in it now, so it stays awake out of sight. */
  awake: 'cadflow:awake',
  /** Between main and the page runtime in a tab, both ways: packages, commands and the toolkit's findings. */
  page: 'cadflow:page',
  /** A package's own tab to main, invoked: what its page asks of cadflow, as its package. */
  packageTab: 'cadflow:package-tab',
  /** A package's own tab to main, answered at once: one of its package's settings. */
  packageTabSetting: 'cadflow:package-tab-setting',
} as const;
