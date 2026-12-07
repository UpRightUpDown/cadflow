// A hand edit to settings.json applies within a second. A file with a mistake leaves cadflow
// running, uses what it can, and names the file and line.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { logsRead, tabsOpen } from '@cadflow/contracts/operations';
import { settingsList, settingsReset, settingsSet, shellShow } from '@cadflow/contracts/shell';
import { launchApp, type LaunchedApp } from '../src/launcher.ts';

// Waits for a log line containing `text`, written after the line numbered `after`.
async function logLine(app: LaunchedApp, text: string, after: number): Promise<string> {
  for (;;) {
    const { lines, next } = await app.client.call(logsRead, { after, grep: text, wait: true });
    if (lines[0]) return lines[0].message;
    after = next;
  }
}

const app = await launchApp();
try {
  await app.client.call(tabsOpen, { url: 'https://example.com' });
  const file = join(app.userFolder, 'settings.json');
  const value = async (id: string) => (await app.client.call(settingsList, {})).settings.find((s) => s.id === id)?.value;

  // A hand edit.
  let { next } = await app.client.call(logsRead, { limit: 1 });
  const started = Date.now();
  writeFileSync(file, '{\n  // searched with Bing from now on\n  "search.engine": "bing"\n}\n');
  await logLine(app, 'Changed: search.engine', next);
  const took = Date.now() - started;
  assert.equal(await value('search.engine'), 'bing');
  assert.ok(took < 1000, `took ${took} ms`);
  console.log(`  a hand edit applied in ${took} ms`);

  // The screen's change, then its reset, write the same file.
  await app.client.call(settingsSet, { id: 'tabs.restore', value: false });
  await app.client.call(settingsReset, { id: 'tabs.restore' });

  // A mistake: a missing comma on line 3 and a value that does not fit on line 4.
  ({ next } = await app.client.call(logsRead, { limit: 1 }));
  writeFileSync(file, '{\n  "search.engine": "duckduckgo"\n  "tabs.restore": false,\n  "updates.mode": "sometimes"\n}\n');
  const warning = await logLine(app, 'settings.json line', next);
  console.log(`  logged: ${warning.replaceAll('\n', ' | ')}`);
  const { problems } = await app.client.call(settingsList, {});
  assert.deepEqual(
    problems.map((p) => [p.file, p.line]),
    [
      ['settings.json', 3],
      ['settings.json', 4],
    ],
  );
  assert.equal(await value('search.engine'), 'duckduckgo');
  assert.equal(await value('tabs.restore'), false);
  assert.equal(await value('updates.mode'), 'automatic');
  console.log(`  picture: ${await app.windowShot('settings-mistake-in-shell')}`);
  await app.client.call(shellShow, { screen: 'settings' });
  console.log(`  picture: ${await app.windowShot('settings-mistake-on-screen')}`);
} finally {
  await app.quit();
}
