// A package's interface sits in shadow roots inside Onshape's page, where `:root` and the system's
// color scheme mean nothing: the host element says which of Onshape's themes to follow.

/**
 * cadflow's tokens for a shadow root, from tokens.css as written: the light set on the host, and
 * the dark set when the host's `data-theme` says Onshape is dark.
 */
export function shadowTokens(tokens: string): string {
  const light = /:root\s*\{([^}]*)\}/.exec(tokens)?.[1];
  const dark = /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([^}]*)\}/.exec(tokens)?.[1];
  if (light === undefined || dark === undefined) throw new Error('tokens.css no longer has a light :root block followed by a dark one.');
  return `:host{${light.replace(/color-scheme:[^;]*;/, '')}color-scheme:light}\n:host([data-theme="dark"]){${dark}color-scheme:dark}`;
}

/**
 * Tailwind registers some custom properties with `@property`, and a shadow root ignores those
 * rules, so their initial values go on every element instead. Without them a pressed button would
 * not scale and a focus ring would not draw. They go in Tailwind's own first layer: outside every
 * layer they would win over the classes that set them, and a switch's knob would never move.
 */
export function propertyDefaults(css: string): string {
  const values = [...css.matchAll(/@property\s+(--[\w-]+)\s*\{([^}]*)\}/g)].flatMap(([, name, body]) => {
    const initial = /initial-value:\s*([^;]+)/.exec(body ?? '')?.[1]?.trim();
    return initial === undefined ? [] : [`${name}:${initial}`];
  });
  return values.length === 0 ? '' : `@layer properties{:host,*,::before,::after,::backdrop{${values.join(';')}}}`;
}
