import { callErrors, hostCallErrors, packageCallErrors, type Manifest } from '@cadflow/contracts/package';
import { typeScriptOf, type ValueType } from '@cadflow/contracts/value-type';

// A package's docs and types, made from its manifest the way cadflow's are made from its own
// declarations, so a developer who calls a package reads and type-checks the same thing
// cadflow checks every call against.

const noFields: ValueType = { type: 'object' };
const comment = (text: string, indent: string) => `${indent}/** ${text.replaceAll('*/', '* /')} */`;
const quote = (id: string) => `'${id}'`;

/** The TypeScript a developer saves beside their page code, next to cadflow.d.ts. */
export function packageTypes(m: Manifest): string {
  const out = [
    `// The types of ${m.name} ${m.version}'s functions and events, which cadflow made from its manifest.`,
    '// Save this file beside your page code, next to cadflow.d.ts, and calls to it are checked.',
    '',
  ];
  if (m.functions.length > 0) {
    out.push('interface PackageFunctions {');
    for (const f of m.functions) {
      out.push(
        comment(f.description, '  '),
        `  ${quote(f.id)}: {`,
        `    args: ${typeScriptOf(f.args ?? noFields, '    ')};`,
        `    result: ${f.result ? typeScriptOf(f.result, '    ') : 'unknown'};`,
        '  };',
      );
    }
    out.push('}', '');
  }
  if (m.events.length > 0) {
    out.push('interface PackageEvents {');
    for (const e of m.events)
      out.push(comment(`${e.kind === 'before' ? 'Before' : 'After'}: ${e.description}`, '  '), `  ${quote(e.id)}: ${typeScriptOf(e.data ?? noFields, '  ')};`);
    out.push('}', '');
  }
  const before = m.events.filter((e) => e.kind === 'before');
  if (before.length > 0) out.push('interface PackageBeforeEvents {', ...before.map((e) => `  ${quote(e.id)}: true;`), '}', '');
  return out.join('\n');
}

const fence = (lang: string, code: string) => `\`\`\`${lang}\n${code}\n\`\`\``;

/** The reference of a package, in Markdown, for `packages.docs` and the developer's own docs. */
export function packageReference(m: Manifest): string {
  const out = [`# ${m.name}`, '', ...(m.description ? [m.description, ''] : []), `\`${m.id}\`, version ${m.version}, by ${m.developer}.`, ''];
  if (m.needs.length > 0) {
    out.push('## Needs', '', ...m.needs.map((n) => `- \`${n.id}\`${n.optional ? ', optional: it works without it' : ', required: it runs only with it'}`), '');
  }
  if (m.functions.length > 0) {
    out.push('## Functions', '', `Call them with \`cadflow.functions.call\`, with \`${m.id}\` in your manifest's \`needs\`.`, '');
    for (const f of m.functions) {
      const errors = [
        ...Object.entries(f.errors),
        ...Object.entries(callErrors),
        ...Object.entries(packageCallErrors),
        ...(f.host ? Object.entries(hostCallErrors) : []),
      ].map(([code, meaning]) => `- \`${code}\`: ${meaning}`);
      out.push(
        `### ${f.id}`,
        '',
        f.description,
        '',
        '**Takes:**',
        '',
        fence('ts', typeScriptOf(f.args ?? noFields)),
        '',
        '**Answers:**',
        '',
        f.result ? fence('ts', typeScriptOf(f.result)) : 'Any JSON: its manifest does not say.',
        '',
        '**Errors:** each with this `code`.',
        '',
        ...errors,
        '',
      );
    }
  }
  if (m.events.length > 0) {
    out.push('## Events', '', `Hear them with \`cadflow.events.on\`, with \`${m.id}\` in your manifest's \`needs\`.`, '');
    for (const e of m.events) {
      const chain = e.kind === 'before' ? ' Its handlers run as a chain that can change or stop what it is about.' : '';
      out.push(
        `### ${e.id}`,
        '',
        `${e.kind === 'before' ? 'Before' : 'After'}: ${e.description}${chain}`,
        '',
        '**Carries:**',
        '',
        fence('ts', typeScriptOf(e.data ?? noFields)),
        '',
      );
    }
  }
  if (m.commands.length > 0) {
    out.push('## Commands', '', '| Command | Title | Works in | Keys |', '|---|---|---|---|');
    for (const c of m.commands) out.push(`| \`${c.id}\` | ${c.title} | ${c.places.join(', ')} | ${(c.keys ?? []).join(', ')} |`);
    out.push('');
    // A typed command's checks, as commands.describe tells them; an untyped one takes any object.
    for (const c of m.commands.filter((each) => each.args || each.result)) {
      const defaults = Object.entries(c.defaults ?? {}).map(([name, value]) => `- \`${name}\`: \`${JSON.stringify(value)}\``);
      out.push(
        `### ${c.id}`,
        '',
        '**Takes:**',
        '',
        c.args ? fence('ts', typeScriptOf(c.args)) : 'Any object: its manifest does not say.',
        '',
        ...(defaults.length > 0 ? ['**Defaults:**', '', ...defaults, ''] : []),
        '**Answers:**',
        '',
        c.result ? fence('ts', typeScriptOf(c.result)) : 'Any JSON: its manifest does not say.',
        '',
      );
    }
  }
  if (m.settings.length > 0) {
    out.push('## Settings', '', '| Setting | Title | Type | Default |', '|---|---|---|---|');
    for (const s of m.settings) out.push(`| \`${s.id}\` | ${s.title} | ${s.type} | ${s.type === 'secret' ? '' : `\`${JSON.stringify(s.default)}\``} |`);
    out.push('');
  }
  return out.join('\n');
}
