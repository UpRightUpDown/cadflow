// Opens a page in a tab, lists the tabs, takes a picture and quits.
import assert from 'node:assert/strict';
import { tabsList, tabsOpen } from '@cadflow/contracts/operations';
import { launchApp } from '../src/launcher.ts';

const app = await launchApp();
try {
  const { tab } = await app.client.call(tabsOpen, { url: 'https://example.com' });
  assert.equal(tab.title, 'Example Domain');

  const { tabs } = await app.client.call(tabsList, {});
  assert.partialDeepStrictEqual(
    tabs.find((each) => each.id === tab.id),
    { id: tab.id, url: 'https://example.com/', title: 'Example Domain', active: true, loading: false, canGoBack: false, canGoForward: false },
  );

  console.log(`  picture: ${await app.screenshot('example')}`);
} finally {
  await app.quit();
}
