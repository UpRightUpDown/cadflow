// Starlight's colours, made from the app's own tokens in packages/ui/src/tokens.css, so the docs
// wear the app's palette and follow any change to it. Starlight is dark by default and switches
// with data-theme; the app switches with prefers-color-scheme, so both sets are read out here.

type Tokens = Record<string, string>;

/** A token, or a mix of two in oklab, as `[a, b, percent of a]`. Pairs are [light, dark] where the roles differ. */
type Source = string | [string, string, number];
// A hue's fill, its tinted background, and its text: the fill pulled toward the text colour, as accent-high is.
const hue = (name: string, fill: string, low: Source): Record<string, Source> => ({
  [`${name}-low`]: low,
  [name]: fill,
  [`${name}-high`]: [fill, 'foreground', 65],
});
const colors: Record<string, Source | [Source, Source]> = {
  'accent-low': 'accent',
  accent: 'primary',
  // Link and heading text: the accent pulled toward the text colour, darker in light and lighter in dark.
  'accent-high': ['primary', 'foreground', 65],
  'text-invert': 'primary-foreground',
  white: 'foreground',
  'gray-1': 'foreground',
  'gray-2': ['foreground', 'muted-foreground', 55],
  'gray-3': 'muted-foreground',
  'gray-4': ['muted-foreground', 'input', 50],
  'gray-5': 'input',
  'gray-6': 'muted',
  'gray-7': ['background', 'surface'],
  black: ['surface', 'background'],
  // Callouts, badges and cards: Starlight's hues, folded into the app's three. Tips and notes both take the accent.
  ...hue('blue', 'primary', 'accent'),
  ...hue('purple', 'primary', 'accent'),
  ...hue('green', 'primary', 'accent'),
  ...hue('orange', 'warning', ['warning', 'background', 14]),
  ...hue('red', 'destructive', ['destructive', 'background', 14]),
};

const read = (body: string): Tokens => Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));

export function readTokens(css: string): [light: Tokens, dark: Tokens] {
  const [light, dark] = css.replaceAll(/\/\*[\s\S]*?\*\//g, '').split(/@media \(prefers-color-scheme: dark\)/);
  return [read(light ?? ''), read(dark ?? '')];
}

const isPair = (source: Source | [Source, Source]): source is [Source, Source] => Array.isArray(source) && source.length === 2;

export function starlightPalette(tokensCss: string): string {
  const modes = readTokens(tokensCss);
  const value = (mode: 0 | 1, token: string) => {
    const found = modes[mode][token] ?? (mode === 1 ? modes[0][token] : undefined);
    if (found === undefined) throw new Error(`packages/ui/src/tokens.css has no --${token}, which the docs' palette reads.`);
    return found;
  };
  const resolve = (mode: 0 | 1, source: Source) =>
    typeof source === 'string' ? value(mode, source) : `color-mix(in oklab, ${value(mode, source[0])} ${source[2]}%, ${value(mode, source[1])})`;
  const declarations = (mode: 0 | 1) =>
    Object.entries(colors)
      .map(([name, source]) => `\t--sl-color-${name}: ${resolve(mode, isPair(source) ? source[mode] : source)};`)
      .join('\n');
  // The app's two corner sizes: small parts take --cf-radius, boxes take --cf-radius-lg.
  const radii = `\t--cf-radius: ${value(0, 'radius')};\n\t--cf-radius-lg: ${value(0, 'radius-lg')};`;
  return `:root {\n${declarations(1)}\n${radii}\n}\n\n:root[data-theme='light'] {\n${declarations(0)}\n}\n`;
}
