// A package signs the person in to a site through their own browser, in light and dark, with no
// Onshape sign-in. The review names the site. A stand-in site takes the sign-in as an OAuth server
// does and checks the PKCE verifier; a cadflow tab stands in for the browser, so the pages the person
// ends on can be seen. The package keeps the token as a secret and uses it. A sign-in the person
// declines says so, one left half done ends as another begins, a forged answer changes nothing, and
// turning the package off stops the listening.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesTurnOff } from '@cadflow/contracts/package';
import { packagesAgree, packagesInstall } from '@cadflow/contracts/package-install';
import { commandsRun, settingsList, shellShow } from '@cadflow/contracts/shell';
import { answerSignIn, browserStandIn } from '../src/browser.ts';
import { findPage, isOverlayPage } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { launchApp } from '../src/launcher.ts';
import { quietStart } from '../src/onshape-session.ts';
import { poll } from '../src/poll.ts';

const source = mkdtempSync(join(tmpdir(), 'cadflow-acme-orders-'));
writeFileSync(
  join(source, 'manifest.json'),
  JSON.stringify({
    id: 'acme.orders',
    name: 'Acme orders',
    version: '1.0.0',
    developer: 'Acme',
    description: 'Signs you in to Acme and shows your orders.',
    host: 'host.js',
    asks: { browser: ['127.0.0.1'], network: ['127.0.0.1'] },
    commands: [
      { id: 'acme.orders.connect', title: 'Connect Acme', places: ['app'] },
      { id: 'acme.orders.who', title: 'Say who is signed in to Acme', places: ['app'] },
      { id: 'acme.orders.elsewhere', title: 'Open a site it did not name', places: ['app'] },
    ],
    settings: [{ id: 'acme.orders.token', title: 'Acme token', type: 'secret' }],
  }),
);
writeFileSync(
  join(source, 'host.js'),
  `cadflow.commands.handle('acme.orders.connect', async ({ site }) => {
  try {
    const { code, codeVerifier, redirectUri } = await cadflow.browser.signIn(site + '/authorize?client_id=acme');
    const fields = { grant_type: 'authorization_code', client_id: 'acme', code, code_verifier: codeVerifier, redirect_uri: redirectUri };
    const body = Object.entries(fields).map(([name, value]) => name + '=' + encodeURIComponent(value)).join('&');
    const answer = await cadflow.net.fetch(site + '/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
    if (!answer.ok) return { refused: answer.status };
    await cadflow.secrets.set('acme.orders.token', JSON.parse(answer.text).access_token);
    return { connected: true };
  } catch (error) {
    return { code: error.code, message: error.message };
  }
});
cadflow.commands.handle('acme.orders.who', async ({ site }) => {
  const token = await cadflow.secrets.get('acme.orders.token');
  return (await cadflow.net.fetch(site + '/who', { headers: { authorization: 'Bearer ' + token } })).text;
});
cadflow.commands.handle('acme.orders.elsewhere', () => cadflow.browser.open('https://example.com/').catch((error) => error.code));
`,
);

// Acme's site: it takes a code once, from who can show the verifier of the challenge it was asked with.
let challenge = '';
const site = createServer((request, response) => {
  void (async () => {
    const url = new URL(request.url!, 'http://127.0.0.1');
    if (url.pathname === '/authorize') {
      challenge = url.searchParams.get('code_challenge')!;
      const back = new URL(url.searchParams.get('redirect_uri')!);
      const answer: Record<string, string> = url.searchParams.get('as') === 'declined' ? { error: 'access_denied' } : { code: 'acme-code' };
      back.search = new URLSearchParams({ ...answer, state: url.searchParams.get('state')! }).toString();
      return void response.writeHead(302, { location: back.href }).end();
    }
    if (url.pathname === '/token') {
      const given = new URLSearchParams(await text(request));
      const verified = createHash('sha256').update(given.get('code_verifier')!).digest('base64url') === challenge;
      const right = verified && given.get('code') === 'acme-code' && given.get('client_id') === 'acme';
      challenge = '';
      return void (right ? response.end(JSON.stringify({ access_token: 'acme-tok-31' })) : response.writeHead(400).end());
    }
    response.end(request.headers.authorization === 'Bearer acme-tok-31' ? 'Robin' : 'nobody');
  })();
});
await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
const at = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;

for (const theme of ['light', 'dark'] as const) {
  // What the person does with each page the package opens; the test sets it before each sign-in.
  let visit: (asked: URL) => unknown = () => {};
  const asked: URL[] = [];
  const browser = await browserStandIn((address) => {
    asked.push(address);
    return visit(address);
  });
  const app = await launchApp({ theme, test: { browser: browser.address }, files: { 'settings.json': quietStart } });
  const { client } = app;
  const connect = () => client.call(commandsRun, { id: 'acme.orders.connect', args: { site: at } }).then(({ result }) => result as Record<string, unknown>);
  const inTab = (as?: string) => async (address: URL) => {
    if (as) address.searchParams.set('as', as);
    await client.call(tabsOpen, { url: address.href });
  };
  try {
    await client.call(tabsOpen, { url: 'https://example.com/' });
    const review = (await client.call(packagesInstall, { from: source })).package;
    assert.ok(review.reaches.includes('Your own browser, to open pages at 127.0.0.1, such as to sign you in there.'), review.reaches.join('\n'));
    await client.call(shellShow, { screen: 'packages' });
    const overlay = await findPage(join(app.run, 'profile'), 'the overlay page', isOverlayPage);
    await poll('the review on screen', () => overlay.read<boolean>("document.body.innerText.includes('Your own browser')"));
    overlay.close();
    await app.windowShot('review');
    await client.call(shellShow, { screen: null });
    await client.call(packagesAgree, { id: 'acme.orders' });
    assert.equal((await client.call(commandsRun, { id: 'acme.orders.elsewhere' })).result, 'not-allowed');
    saw(`${theme}: the review names the browser and the site; a site it did not name is refused`);

    visit = inTab('declined');
    const declined = await connect();
    assert.equal(declined.code, 'declined', JSON.stringify(declined));
    await app.screenshot('declined');
    saw(`declined in the browser: ${String(declined.message)}`);

    // One left half done ends as another begins. A page that guesses at the port changes nothing.
    visit = () => {};
    const count = asked.length;
    const left = connect();
    const half = await poll('the sign-in page', async () => asked[count]);
    const forged = new URL(half.searchParams.get('redirect_uri')!);
    forged.search = '?code=forged&state=guess';
    assert.equal((await fetch(forged)).status, 400);
    visit = inTab();
    assert.deepEqual(await connect(), { connected: true });
    assert.equal((await left).code, 'canceled');
    await app.screenshot('signed-in');
    assert.equal((await client.call(commandsRun, { id: 'acme.orders.who', args: { site: at } })).result, 'Robin');
    const kept = (await client.call(settingsList, {})).settings.find((setting) => setting.id === 'acme.orders.token');
    assert.deepEqual([kept?.changed, kept?.value], [true, '']);
    saw('a forged answer got 400, the sign-in left half done was canceled, and the next one connected as Robin with the token kept as a secret');

    visit = () => {};
    const before = asked.length;
    const ending = connect().catch((error: unknown) => String(error));
    const open = await poll('the last sign-in page', async () => asked[before]);
    await client.call(packagesTurnOff, { id: 'acme.orders' });
    assert.match(String(await ending), /stopped/);
    await assert.rejects(answerSignIn(open, { code: 'late' }));
    saw('turned off, it listens no more');
  } finally {
    await app.quit();
    browser.close();
  }
}
site.close();
