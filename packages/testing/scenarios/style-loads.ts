// A package's styles load only from the sites its manifest asks for, on the scratch document. A
// style goes in Onshape's page, whose own policy lets it load from any site, so cadflow checks it.
// Acme supplier asks for no site: an inline style on an element of the page, its stylesheet through
// screen.css and a React component's style each name a picture on example.com, each is refused, and
// the page loads nothing from there. Acme catalogue asks for example.com, and the same inline style
// loads its picture, which shows the scenario sees a load when one happens.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({ packages: ['acme.supplier', 'acme.catalogue'], files: { 'packages.json': '{ "on": ["acme.supplier", "acme.catalogue"] }\n' } });
const { client, document } = app;
// A picture no run has asked for, so the page has no copy of it.
const picture = (what: string) => `https://example.com/cadflow-${Date.now()}-${what}.png`;
// Runs `write` in a package's world beside a small box in the page, then answers how it was refused,
// if it was, and whether the page loaded `address`. The page's resource timing lists every load.
const tryStyle = (id: string, address: string, write: string) =>
  app.evaluate(
    id,
    `
  const address = ${JSON.stringify(address)};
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
  return { refused, loaded: performance.getEntriesByType('resource').some((entry) => entry.name === address) };`,
  ) as Promise<{ refused: string | null; loaded: boolean }>;

try {
  const opened = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'toolkit: The self-test found everything', opened);

  const allowed = picture('allowed');
  const control = await tryStyle('acme.catalogue', allowed, 'box.style.backgroundImage = `url(${address})`;');
  assert.deepEqual(control, { refused: null, loaded: true }, 'a package that asks for example.com loads a picture from there through a style');
  console.log('  Acme catalogue, which asks for example.com, loaded its picture through an inline style');

  const inline = await tryStyle('acme.supplier', picture('inline'), 'box.style.backgroundImage = `url(${address})`;');
  assert.equal(inline.loaded, false);
  assert.match(inline.refused ?? '', /^not-allowed: This style loads https:\/\/example\.com\/.*, and your manifest's asks\.network does not name example\.com\.$/);
  console.log(`  an inline style: ${inline.refused}`);

  const sheet = await tryStyle('acme.supplier', picture('sheet'), 'cadflow.screen.css(`#cadflow-style-box { background-image: url(${address}) }`);');
  assert.equal(sheet.loaded, false);
  assert.match(sheet.refused ?? '', /^not-allowed: This style loads https:\/\/example\.com\//);
  console.log(`  screen.css: ${sheet.refused}`);

  // React draws after show answers, so the component's failure comes back as the interface turning off.
  const mark = await logMark(client);
  const component = await tryStyle(
    'acme.supplier',
    picture('component'),
    "const { React } = cadflow.screen; cadflow.screen.show({ place: 'pointer' }, React.createElement('div', { style: { width: 4, height: 4, backgroundImage: `url(${address})` } }));",
  );
  assert.equal(component.loaded, false);
  console.log(`  a React component's style: ${await logLine(client, 'This style loads https://example.com/', mark)}`);
  assert.match(String(await app.evaluate('acme.supplier', "try { cadflow.screen.css(''); return null; } catch (error) { return error.code; }")), /screen-off/);
  console.log('style-loads: passed');
} finally {
  await app.quit();
}
