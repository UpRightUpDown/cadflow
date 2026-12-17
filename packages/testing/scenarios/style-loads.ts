// A package's styles load only from the sites its manifest asks for, on the scratch document. A
// style goes in Onshape's page, whose own policy lets it load from any site, so cadflow checks it.
// Acme supplier asks for no site: an inline style on an element of the page, a style attribute, a
// rule in a stylesheet, its stylesheet through screen.css and a React component's style each name a
// picture on example.com, each is refused, and the page loads nothing from there. A <style> or
// <link> element it adds, or a <style> it sets as HTML, stays under its world's own policy and
// loads nothing either. Each has a
// control that loads the same picture, which shows the scenario sees a load when one happens: Acme
// catalog, which asks for example.com, for a style; Onshape's own world for an element.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { findPage } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { poll } from '../src/poll.ts';

const app = await launchOnshape({ packages: ['acme.supplier', 'acme.catalog'], files: { 'packages.json': '{ "on": ["acme.supplier", "acme.catalog"] }\n' } });
const { client, document } = app;
// An address no run has asked for, so the page has no copy of it.
const address = (what: string, kind = 'png') => `https://example.com/cadflow-${Date.now()}-${what}.${kind}`;
// Code that runs `write` beside a small box in the page and answers, once there is an answer, how it
// was refused, if it was, and whether the page loaded `url`. The answer comes when cadflow refuses
// the write, with the style never applied; when the page's resource timing lists the load; or when
// the world's policy refuses the element, which `write` notes in `tried.blocked`: a <style> it
// refuses has no sheet, and a <link> it refuses fails.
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
  const tried = { refused: null, blocked: false };
  globalThis.cadflowStyleTry = tried;
  try { ${write} } catch (error) { tried.refused = error.code + ': ' + error.message; }
  if (tried.refused !== null && getComputedStyle(box).backgroundImage !== 'none') tried.refused += ' (and the style applied)';
  return null;`;
// `now`: answer as things stand, once something else has said the write was refused.
const answered = (url: string, now = false) => `
  const tried = globalThis.cadflowStyleTry;
  const loaded = performance.getEntriesByType('resource').some((entry) => entry.name === ${JSON.stringify(url)});
  if (!${now} && !loaded && !tried.blocked && tried.refused === null) return null;
  document.getElementById('cadflow-style-box')?.remove();
  return { refused: tried.refused, loaded };`;
type Tried = { refused: string | null; loaded: boolean };
const tryStyle = async (id: string, url: string, write: string) => {
  await app.evaluate(id, trying(url, write));
  return poll(`an answer to the style that loads ${url}`, () => app.evaluate(id, answered(url)) as Promise<Tried | null>, 10_000);
};
const refusedAt = (tried: Tried, what: string) => {
  assert.equal(tried.loaded, false, `${what} loaded from example.com`);
  assert.match(tried.refused ?? '', /^not-allowed: This style loads https:\/\/example\.com\/.*, and your manifest's asks\.network does not name example\.com\.$/);
  saw(`${what}: ${tried.refused}`);
};
const styleElement = "const style = document.createElement('style'); style.textContent = `#cadflow-style-box { background-image: url(${address}) }`; document.head.append(style); tried.blocked = style.sheet === null;";
const htmlStyle = "const holder = document.createElement('div'); holder.innerHTML = `<style>#cadflow-style-box { background-image: url(${address}) }</style>`; document.body.append(holder); tried.blocked = holder.firstChild.sheet === null;";
// A <link> fails whether its world's policy refused it or the request failed; resource timing lists
// a request that was sent even when it failed, so `loaded: false` means none left the page.
const linkElement = "const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = address; link.onerror = () => { tried.blocked = true; }; document.head.append(link);";

try {
  const opened = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'toolkit: The self-test found everything', opened);
  // Onshape's own world, as a control for what the page loads without cadflow in the way.
  const page = await findPage(join(app.run, 'profile'), 'the Part Studio', (url) => url.startsWith(document));
  const inOnshape = async (url: string, write: string) => {
    await page.read(`(async () => {${trying(url, write)}})()`);
    return poll(`an answer to the style that loads ${url} in Onshape's world`, () => page.read<Tried | null>(`(() => {${answered(url)}})()`), 10_000);
  };

  const inline = 'box.style.backgroundImage = `url(${address})`;';
  assert.deepEqual(await tryStyle('acme.catalog', address('allowed'), inline), { refused: null, loaded: true }, 'a package that asks for example.com loads a picture from there through a style');
  saw('Acme catalog, which asks for example.com, loaded its picture through an inline style');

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
  saw("a <style> element, added or set as HTML, and a <link> element load from Onshape's world, and nothing from the package's");

  // React draws after show answers, so the component's failure comes back as the interface turning
  // off, before its style is ever applied: that log line is the proof, and no load is listed.
  const mark = await logMark(client);
  const componentAt = address('component');
  await app.evaluate(
    'acme.supplier',
    trying(componentAt, "const { React } = cadflow.screen; cadflow.screen.show({ place: 'pointer' }, React.createElement('div', { style: { width: 4, height: 4, backgroundImage: `url(${address})` } }));"),
  );
  const turnedOff = await logLine(client, 'This style loads https://example.com/', mark);
  assert.equal(((await app.evaluate('acme.supplier', answered(componentAt, true))) as Tried).loaded, false);
  saw(`a React component's style: ${turnedOff}`);
  assert.match(String(await app.evaluate('acme.supplier', "try { cadflow.screen.css(''); return null; } catch (error) { return error.code; }")), /screen-off/);
  page.close();
  console.log('style-loads: passed');
} finally {
  await app.quit();
}
