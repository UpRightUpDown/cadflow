// An outside program follows events on the run's branch of the scratch document, with no package
// on: the place and the document as the tab opens, the model as it changes, the selection as the
// person clicks a feature, and the tab as it closes.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { eventsRead, type OutsideEvent, type OutsideEventName } from '@cadflow/contracts/events';
import { functionsCall } from '@cadflow/contracts/package';
import { onOnshape } from '../src/devtools.ts';
import { launchOnshape } from '../src/launcher.ts';

const app = await launchOnshape();
const { client } = app;
let after = (await client.call(eventsRead, {})).next;
// Events read but not yet looked for: one answer can carry several.
let unseen: OutsideEvent[] = [];

// Follows the events until one named comes, as `cadflow events --follow` does. Following keeps the
// tab watching the model and selection.
async function next(name: OutsideEventName, fits: (event: OutsideEvent) => boolean = () => true): Promise<OutsideEvent> {
  for (let reads = 0; reads < 8; reads++) {
    const index = unseen.findIndex((event) => event.name === name && fits(event));
    if (index !== -1) {
      const found = unseen[index]!;
      unseen = unseen.slice(index + 1);
      console.log(`  ${found.name}${found.tab === undefined ? '' : ` tab ${found.tab}`} ${JSON.stringify(found.data)}`);
      return found;
    }
    const answer = await client.call(eventsRead, { after, wait: true });
    after = answer.next;
    unseen = [...unseen, ...answer.events];
  }
  throw new Error(`No ${name} came.`);
}

let tab: number | undefined;

const toolkit = async (id: string, args: Record<string, unknown> = {}) => {
  const answer = await client.call(functionsCall, { id, args: args as never });
  if (answer.error) throw new Error(`${id}: ${answer.error.message}`);
  return answer.result;
};

try {
  await onOnshape(
    client,
    join(app.run, 'profile'),
    async (page) => {
      const opened = await next('tab.opened', (event) => event.data.url === app.document);
      tab = opened.tab;
      await next('place.changed', (event) => event.data.place === 'partStudio' && event.tab === opened.tab);
      await next('document.opened', (event) => event.tab === opened.tab);

      // A rename is a change to the model, and is taken back by renaming again.
      // The feature list fills in after the tab opens.
      let features: { id: string; name: string }[] = [];
      for (let tries = 0; tries < 40 && features.length === 0; tries++) {
        features = (await toolkit('cadflow.partStudio.features')) as typeof features;
        if (features.length === 0) await new Promise((resolve) => setTimeout(resolve, 250));
      }
      const [first] = features;
      assert.ok(first, 'The branch starts with features.');
      await toolkit('cadflow.partStudio.change', { changes: [{ rename: first.id, name: `${first.name} renamed` }] });
      await next('model.changed', (event) => event.tab === opened.tab);
      await toolkit('cadflow.partStudio.change', { changes: [{ rename: first.id, name: first.name }] });

      // The person clicks Sketch 1 in Onshape's feature list.
      const at = await page.read<{ x: number; y: number } | null>(`(() => {
        const row = [...document.querySelectorAll('*')].find((el) => el.childElementCount === 0 && el.textContent?.trim() === 'Sketch 1' && el.getBoundingClientRect().width > 0);
        if (!row) return null;
        const box = row.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      })()`);
      assert.ok(at, "Onshape's feature list shows Sketch 1.");
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        await page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
      }
      const selected = await next('selection.changed', (event) => event.tab === opened.tab);
      assert.ok((selected.data.ids as string[]).length > 0, 'The selection names what was clicked.');
    },
    app.document,
  );
  await next('tab.closed', (event) => event.tab === tab);
  await next('document.closed', (event) => event.tab === tab);
  console.log('outside-events: passed');
} finally {
  await app.quit();
}
