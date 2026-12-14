// Checks the built docs site: every link and asset on it leads to a file the site has, and every
// #anchor to an id on that page. Run `npm run docs:build` first; `npm run check:site` does both.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { base, site } from '../apps/docs/src/site.ts';

const ids = new Map<string, Set<string>>();
function idsOf(file: string): Set<string> {
  let found = ids.get(file);
  if (!found) ids.set(file, (found = new Set([...readFileSync(file, 'utf8').matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!))));
  return found;
}

/** The file a path on the site is served from, if the site has it. */
function served(dist: string, path: string): string | undefined {
  const file = join(dist, decodeURIComponent(path));
  if (path.endsWith('/')) return existsSync(join(file, 'index.html')) ? join(file, 'index.html') : undefined;
  return existsSync(file) && statSync(file).isFile() ? file : undefined;
}

/** Each link on the site that leads nowhere, as `page: link`. */
export function brokenLinks(dist: string, sitePath: string, siteUrl = ''): string[] {
  ids.clear();
  const pages = readdirSync(dist, { recursive: true, encoding: 'utf8' })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => file.endsWith('.html'))
    .toSorted();
  const broken: string[] = [];
  for (const page of pages) {
    const pageUrl = `${sitePath}/${page.replace(/(^|\/)index\.html$/, '$1')}`;
    // The canonical link and og:url name the page itself, and the 404 page's name an address nothing serves.
    const html = readFileSync(join(dist, page), 'utf8').replaceAll(/<link rel="canonical"[^>]*>|<meta property="og:url"[^>]*>/g, '');
    // A meta tag's content counts only when it is an address, such as og:image's.
    for (const [, attribute = '', link = ''] of html.matchAll(/\s(href|src|content)="([^"]*)"/g)) {
      if (attribute === 'content' && !/^https?:/.test(link)) continue;
      const onSite = siteUrl && link.startsWith(`${siteUrl}${sitePath}/`) ? link.slice(siteUrl.length) : link;
      if (/^([a-z]+:|\/\/)/i.test(onSite)) continue;
      const [target = '', hash] = onSite.split('?')[0]!.split('#');
      const path = target === '' ? pageUrl : posix.resolve(posix.dirname(`${pageUrl}x`), target) + (target.endsWith('/') ? '/' : '');
      const file = path.startsWith(`${sitePath}/`) ? served(dist, path.slice(sitePath.length)) : undefined;
      if (!file || (hash && !idsOf(file).has(decodeURIComponent(hash)))) broken.push(`${page}: ${link}`);
    }
  }
  return broken;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dist = fileURLToPath(new URL('../apps/docs/dist', import.meta.url));
  if (!existsSync(dist)) {
    console.error('No built site in apps/docs/dist. Run `npm run docs:build` first.');
    process.exit(1);
  }
  const broken = brokenLinks(dist, base, site);
  for (const line of broken) console.error(`Broken link on ${line}`);
  console.log(broken.length === 0 ? 'site: every link leads somewhere.' : `site: ${broken.length} broken links.`);
  process.exit(broken.length === 0 ? 0 : 1);
}
