/** The address scheme the built shell's pages load from. Only the shell's own session serves it. */
export const shellScheme = 'cadflow-shell';

/** The built shell's page. The window loads it with nothing after the #, the overlay with #overlay. */
export const shellPage = `${shellScheme}://app/index.html`;
