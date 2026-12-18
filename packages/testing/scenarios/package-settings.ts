// A package's settings of every type on the Settings screen, in light and dark: a number with its
// unit, several choices, keys, a color and a list, a section, and a setting that shows only while
// another is on. Outside control sets each, and a value that does not fit is refused. A list item
// typed past the list's limits is refused with the limit right under the box, and stays in the box.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesTurnOn, settingLimits } from '@cadflow/contracts/package';
import { settingsList, settingsSet, shellShow } from '@cadflow/contracts/shell';
import { findPage, isOverlayPage } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { drag, key, press, typeText } from '../src/input.ts';
import { launchApp } from '../src/launcher.ts';
import { poll } from '../src/poll.ts';

const standards = [
  { value: 'iso', label: 'ISO' },
  { value: 'din', label: 'DIN' },
  { value: 'ansi', label: 'ANSI' },
];
const manifest = {
  id: 'acme.settings',
  name: 'Acme parts',
  version: '1.0.0',
  developer: 'Acme',
  page: 'page.js',
  settings: [
    {
      id: 'acme.settings.clearance',
      title: 'Hole clearance',
      description: 'Added to every hole the package makes.',
      type: 'number',
      default: 0.2,
      min: 0,
      max: 5,
      step: 0.05,
      unit: 'mm',
    },
    {
      id: 'acme.settings.standards',
      title: 'Standards to offer',
      description: 'The palette lists parts from these.',
      type: 'choices',
      options: standards,
      default: ['iso', 'din'],
    },
    { id: 'acme.settings.highlight', title: 'Highlight color', description: 'How a picked part is marked.', type: 'color', default: '#e0792f' },
    {
      id: 'acme.settings.insert',
      title: 'Quick-insert keys',
      description: 'The panel inserts the part under the pointer on these keys.',
      type: 'key',
      default: 'Alt+Shift+I',
    },
    {
      id: 'acme.settings.prefixes',
      title: 'Part prefixes',
      description: 'Names starting with these count as bought parts.',
      type: 'list',
      default: ['BP-', 'VND_'],
    },
    {
      id: 'acme.settings.export',
      title: 'Export on save',
      description: 'Writes a STEP file each time you save.',
      type: 'boolean',
      default: false,
      section: 'Export',
    },
    {
      id: 'acme.settings.template',
      title: 'File name',
      description: 'Shown while Export on save is on.',
      type: 'text',
      default: '{document} {version}',
      section: 'Export',
      when: { setting: 'acme.settings.export', is: true },
    },
  ],
};

for (const theme of ['light', 'dark'] as const) {
  const app = await launchApp({
    theme,
    files: { 'packages/acme.settings/manifest.json': JSON.stringify(manifest, null, 2), 'packages/acme.settings/page.js': '' },
  });
  try {
    await app.client.call(tabsOpen, { url: 'https://example.com' });
    await app.client.call(packagesTurnOn, { id: 'acme.settings' });
    const setting = async (id: string) => (await app.client.call(settingsList, {})).settings.find((s) => s.id === `acme.settings.${id}`);

    assert.deepEqual((await setting('standards'))?.value, ['iso', 'din']);
    assert.equal((await setting('template'))?.when?.setting, 'acme.settings.export');
    await app.client.call(shellShow, { screen: 'settings', search: 'Acme parts' });
    await app.windowShot('package-settings-defaults');

    // Each type takes a value that fits, from outside as from the screen.
    await app.client.call(settingsSet, { id: 'acme.settings.clearance', value: 0.35 });
    await app.client.call(settingsSet, { id: 'acme.settings.standards', value: ['ansi'] });
    await app.client.call(settingsSet, { id: 'acme.settings.highlight', value: '#2f9e6a' });
    await app.client.call(settingsSet, { id: 'acme.settings.insert', value: '' });
    await app.client.call(settingsSet, { id: 'acme.settings.prefixes', value: ['BP-', 'VND_', 'ISO'] });
    await app.client.call(settingsSet, { id: 'acme.settings.export', value: true });
    assert.equal((await setting('clearance'))?.changed, true);
    assert.deepEqual((await setting('prefixes'))?.value, ['BP-', 'VND_', 'ISO']);
    await assert.rejects(app.client.call(settingsSet, { id: 'acme.settings.clearance', value: 9 }), /is not a value/);
    await assert.rejects(app.client.call(settingsSet, { id: 'acme.settings.standards', value: ['jis'] }), /is not a value/);
    await app.client.call(shellShow, { screen: 'settings', search: 'Acme parts' });
    await app.windowShot('package-settings-changed');
    saw(`${theme}: every type set from outside; a number out of range and an unknown choice refused`);

    // Typed past the limits, an item is refused with the limit in words, and stays in the box to fix.
    const overlay = await findPage(join(app.run, 'profile'), 'the overlay page', isOverlayPage);
    try {
      // The picker shows a drag as it goes and sends one color when it lets go. A key step only
      // shows, and Enter closes the picker and sends it.
      const hex = () => overlay.read<string>(`document.querySelector('[id="acme.settings.highlight"]').value`);
      const area = '[aria-label="Saturation and brightness"]';
      await press(overlay, '[aria-label="Pick a color"]');
      await app.windowShot('color-picker-open');
      await drag(overlay, area, { x: -60, y: 40 });
      await poll('the dragged color kept', async () => (await setting('highlight'))?.value === (await hex()));
      const dragged = await hex();
      assert.notEqual(dragged, '#2f9e6a');
      await key(overlay, 'ArrowUp', { shift: true });
      await poll('the key step shown in the hex box', async () => (await hex()) !== dragged);
      assert.equal((await setting('highlight'))?.value, dragged);
      await app.windowShot('color-picker-changed');
      const stepped = await hex();
      await key(overlay, 'Enter');
      await poll('the stepped color kept once the picker closed', async () => (await setting('highlight'))?.value === stepped);
      await poll('the picker closed', () => overlay.read<boolean>(`document.querySelector('${area}') === null`));
      await app.windowShot('color-picker-closed');
      saw(`${theme}: a drag in the picker kept ${dragged} when it let go; a key step showed ${stepped} and kept nothing until Enter closed the picker`);

      // The hue slider goes the same way: a drag sends when it lets go, a key step when the picker closes.
      await press(overlay, '[aria-label="Pick a color"]');
      await drag(overlay, '[aria-label="Hue"]', { x: 60, y: 0 });
      await poll('the hue drag kept', async () => (await setting('highlight'))?.value === (await hex()) && (await hex()) !== stepped);
      const hued = await hex();
      await key(overlay, 'ArrowRight', { shift: true });
      await poll('the hue key step shown in the hex box', async () => (await hex()) !== hued);
      assert.equal((await setting('highlight'))?.value, hued);
      const turned = await hex();
      await key(overlay, 'Enter');
      await poll('the hue key step kept once the picker closed', async () => (await setting('highlight'))?.value === turned);
      saw(`${theme}: a hue drag kept ${hued} when it let go; a hue key step showed ${turned} and kept nothing until Enter closed the picker`);

      const box = '[id="acme.settings.prefixes"]';
      const refused = async (text: string, message: string, shot: string) => {
        const before = (await setting('prefixes'))?.value;
        // A full list pushes the box below the fold, so it is scrolled to first, as a person would.
        await overlay.read(`document.querySelector('${box}').scrollIntoView({ block: 'end' })`);
        await press(overlay, box);
        await typeText(overlay, text);
        await key(overlay, 'Enter');
        await poll(`"${message}" on the Settings screen`, () => overlay.read<boolean>(`document.body.innerText.includes(${JSON.stringify(message)})`));
        // The message sits right under the box and in view, where the person typing is looking, even when the row is taller than the window.
        await poll('the refusal right under the box, in view', () =>
          overlay.read<boolean>(`(() => {
            const box = document.querySelector('${box}').getBoundingClientRect();
            const notice = [...document.querySelectorAll('[role="alert"]')].find((n) => n.textContent === ${JSON.stringify(message)});
            if (!notice) return false;
            const below = notice.getBoundingClientRect();
            return below.top >= box.bottom && below.top - box.bottom <= 8 && below.left < box.right && below.right > box.left && below.bottom <= innerHeight + 1;
          })()`),
        );
        await app.windowShot(shot);
        assert.equal(await overlay.read<string>(`document.querySelector('${box}').value`), text);
        assert.deepEqual((await setting('prefixes'))?.value, before);
        await key(overlay, 'Escape');
      };
      await refused('x'.repeat(settingLimits.listText + 1), `An item can be at most ${settingLimits.listText} characters.`, 'list-item-too-long');
      const full = Array.from({ length: settingLimits.listTexts }, (_, n) => `P${n}`);
      await app.client.call(settingsSet, { id: 'acme.settings.prefixes', value: full });
      // The screen draws the chips after settings.set answers; until it has, the box can still move.
      await poll('the full list on the Settings screen', () =>
        overlay.read<boolean>(`document.querySelector('[aria-label="Remove ${full.at(-1)}"]') !== null`),
      );
      await refused('ONE-MORE', `A list can hold at most ${settingLimits.listTexts} items.`, 'list-full');
      // Taking an item out of the full list makes room, so the refusal goes.
      await press(overlay, box);
      await typeText(overlay, 'ONE-MORE');
      await key(overlay, 'Enter');
      const shown = `[...document.querySelectorAll('[role="alert"]')].some((n) => n.textContent.startsWith('A list can hold'))`;
      await poll('the full-list refusal again', () => overlay.read<boolean>(shown));
      await press(overlay, `[aria-label="Remove ${full.at(-1)}"]`);
      await poll('the refusal gone once an item is taken out', async () => !(await overlay.read<boolean>(shown)));
      saw(
        `${theme}: an item of ${settingLimits.listText + 1} characters, and one past ${settingLimits.listTexts} items, refused with the limit right under the box; the text stayed in the box and the list kept its items; taking an item out cleared the refusal`,
      );
    } finally {
      overlay.close();
    }
  } finally {
    await app.quit();
  }
}
