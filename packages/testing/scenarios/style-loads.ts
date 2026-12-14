// A package's styles load only from the sites its manifest asks for, on the scratch document. A
// style goes in Onshape's page, whose own policy lets it load from any site, so cadflow checks it.
// Acme supplier asks for no site: an inline style on an element of the page, a style attribute, a
// rule in a stylesheet, its stylesheet through screen.css and a React component's style each name a
// picture on example.com, each is refused, and the page loads nothing from there. A <style> or
// <link> element it adds, or a <style> it sets as HTML, stays under its world's own policy and
// loads nothing either. Each has a
// control that loads the same picture, which shows the scenario sees a load when one happens: Acme
// catalogue, which asks for example.com, for a style; Onshape's own world for an element.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { findPage } from '../src/devtools.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({ packages: ['acme.supplier', 'acme.catalogue'], files: { 'packages.json': '{ "on": ["acme.supplier", "acme.catalogue"] }\n' } });
const { client, document } = app;
// An address no run has asked for, so the page has no copy of it.
const address = (what: string, kind = 'png') => `https://example.com/cadflow-${Date.now()}-${what}.${kind}`;
// Code that runs `write` beside a small box in the page, then answers how it was refused, if it
// was, and whether the page loaded `url`. The page's resource timing lists every load.
const trying = (url: string, write: string) => `
  const address = ${JSON.stringify(url)};
  const box = document.createElement('div');
  box.id = 'cadflow-style-box';
  box.style.position = 'fixed';
  box.style.left = '0';
  box.style.top = '0';
  box.style.width = '4px';
  box.style.height = '4px';
  document.body.append(box);
  let refused = null;
  try { ${write} } catch (error) { refused = error.code + ': ' + error.message; }
  await new Promise((done) => setTimeout(done, 2000));
  box.remove();
  return { refused, loaded: performance.getEntriesByType('resource').some((entry) => entry.name === address) };`;
type Tried = { refused: string | null; loaded: boolean };
const tryStyle = (id: string, url: string, write: string) => app.evaluate(id, trying(url, write)) as Promise<Tried>;
const refusedAt = (tried: Tried, what: string) => {
  assert.equal(tried.loaded, false, `${what} loaded from example.com`);
  assert.match(tried.refused ?? '', /^not-allowed: This style loads https:\/\/example\.com\/.*, and your manifest's asks\.network does not name example\.com\.$/);
  console.log(`  ${what}: ${tried.refused}`);
};
const styleElement = "const style = document.createElement('style'); style.textContent = `#cadflow-style-box { background-image: url(${address}) }`; document.head.append(style);";
const htmlStyle = "const holder = document.createElement('div'); holder.innerHTML = `<style>#cadflow-style-box { background-image: url(${address}) }</style>`; document.body.append(holder);";
const linkElement = "const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = address; document.head.append(link);";

try {
  const opened = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'toolkit: The self-test found everything', opened);
  // Onshape's own world, as a control for what the page loads without cadflow in the way.
  const page = await findPage(join(app.run, 'profile'), 'the Part Studio', (url) => url.startsWith(document));
  const inOnshape = (url: string, write: string) => page.read<Tried>(`(async () => {${trying(url, write)}})()`);

  const inline = 'box.style.backgroundImage = `url(${address})`;';
  assert.deepEqual(await tryStyle('acme.catalogue', address('allowed'), inline), { refused: null, loaded: true }, 'a package that asks for example.com loads a picture from there through a style');
  console.log('  Acme catalogue, which asks for example.com, loaded its picture through an inline style');

  refusedAt(await tryStyle('acme.supplier', address('inline'), inline), 'an inline style');
  refusedAt(await tryStyle('acme.supplier', address('attribute'), "box.setAttribute('style', `width: 4px; height: 4px; background-image: url(${address})`);"), 'a style attribute');
  refusedAt(
    await tryStyle('acme.supplier', address('rule'), 'const sheet = new CSSStyleSheet(); document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]; sheet.insertRule(`#cadflow-style-box { background-image: url(${address}) }`);'),
    'a rule in a stylesheet',
  );
  refusedAt(await tryStyle('acme.supplier', address('sheet'), 'cadflow.screen.css(`#cadflow-style-box { background-image: url(${address}) }`);'), 'screen.css');

  // Elements: the same element loads from Onshape's world, and nothing from the package's.
  assert.deepEqual(await inOnshape(address('style-control'), styleElement), { refused: null, loaded: true }, "a <style> element in Onshape's world loads its picture");
  assert.deepEqual(await tryStyle('acme.supplier', address('style'), styleElement), { refused: null, loaded: false }, "a <style> element from the package's world loaded");
  assert.deepEqual(await inOnshape(address('html-style-control'), htmlStyle), { refused: null, loaded: true }, "a <style> element set as HTML in Onshape's world loads its picture");
  assert.deepEqual(await tryStyle('acme.supplier', address('html-style'), htmlStyle), { refused: null, loaded: false }, "a <style> element set as HTML from the package's world loaded");
  assert.deepEqual(await inOnshape(address('link-control', 'css'), linkElement), { refused: null, loaded: true }, "a <link> stylesheet in Onshape's world loads");
  assert.deepEqual(await tryStyle('acme.supplier', address('link', 'css'), linkElement), { refused: null, loaded: false }, "a <link> stylesheet from the package's world loaded");
  console.log("  a <style> element, added or set as HTML, and a <link> element load from Onshape's world, and nothing from the package's");

  // React draws after show answers, so the component's failure comes back as the interface turning off.
  const mark = await logMark(client);
  const component = await tryStyle(
    'acme.supplier',
    address('component'),
    "const { React } = cadflow.screen; cadflow.screen.show({ place: 'pointer' }, React.createElement('div', { style: { width: 4, height: 4, backgroundImage: `url(${address})` } }));",
  );
  assert.equal(component.loaded, false);
  console.log(`  a React component's style: ${await logLine(client, 'This style loads https://example.com/', mark)}`);
  assert.match(String(await app.evaluate('acme.supplier', "try { cadflow.screen.css(''); return null; } catch (error) { return error.code; }")), /screen-off/);
  page.close();
  console.log('style-loads: passed');
} finally {
  await app.quit();
}
