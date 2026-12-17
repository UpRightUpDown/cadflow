// Reading documents through the services Onshape's Insert dialog uses. A package lists documents,
// finds the scratch document by its name, "cadflow Development", lists its versions and reads its
// "Scenario start" version: the Part Studio with its part, in the default configuration of its list
// input, and the Assembly. A document the person cannot open is refused. It only reads.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { documentIdOf, elementIdOf } from '@cadflow/toolkit/onshape-address';
import { saw } from '../src/evidence.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({
  packages: ['acme.views'],
  files: {
    'packages.json': '{ "on": ["acme.views"] }\n',
  },
});
const { client } = app;
const scratch = { document: documentIdOf(app.document)!, element: elementIdOf(app.document)! };
// Runs code in Acme views' world and answers what it returns, or the code of the error it threw.
const evaluate = (code: string) => app.evaluate('acme.views', code).catch((error: { code: string; message: string }) => ({ code: error.code, message: error.message }));

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: app.document });
  // documents.find does not wait for Onshape to open the document, as a change does.
  await logLine(client, 'toolkit: The self-test found everything', mark);

  const listed = (await evaluate('return await cadflow.documents.find({ limit: 5 });')) as { id: string; name: string; modifiedAt: string; latestVersion: unknown }[];
  assert.ok(listed.length > 0 && listed.length <= 5 && listed.every((d) => /^[0-9a-f]{24}$/.test(d.id)), `The newest changed documents: ${JSON.stringify(listed)}`);
  const times = listed.map((d) => Date.parse(d.modifiedAt));
  assert.ok(times.every((t, i) => i === 0 || t <= times[i - 1]!), `The most recently changed come first: ${JSON.stringify(listed.map((d) => d.modifiedAt))}`);
  const found = (await evaluate(`return await cadflow.documents.find({ search: 'cadflow Development' });`)) as { id: string; name: string }[];
  assert.ok(found.some((d) => d.id === scratch.document), `A search by its name finds the scratch document: ${JSON.stringify(found.map((d) => d.name))}`);
  saw(`listed ${listed.length} documents; a search found ${found.length}, the scratch document among them`);

  const versions = (await evaluate(`return await cadflow.documents.versions('${scratch.document}');`)) as { id: string; name: string }[];
  const start = versions.find((v) => v.id === app.startVersion);
  assert.equal(start?.name, 'Scenario start', `It lists the version the branch was made from: ${JSON.stringify(versions)}`);
  saw(`${versions.length} versions, among them Scenario start, ${start.id}`);

  const tabs = (await evaluate(`return await cadflow.documents.contents('${scratch.document}', '${start.id}');`)) as { elementId: string; name: string; type: string; parts?: { name: string }[] | null }[];
  saw(`Scenario start holds ${JSON.stringify(tabs)}`);
  const studio = tabs.find((t) => t.elementId === scratch.element);
  assert.equal(studio?.type, 'partStudio', 'The Part Studio is listed by its tab id.');
  assert.deepEqual(studio.parts?.map((p) => p.name), ['Part 1'], 'Its part is read in the default configuration.');
  assert.ok(tabs.some((t) => t.elementId === elementIdOf(app.assembly) && t.type === 'assembly'), 'The Assembly is listed.');

  const refused = (await evaluate("return await cadflow.documents.versions('aaaaaaaaaaaaaaaaaaaaaaaa');")) as { code: string; message: string };
  assert.equal(refused.code, 'not-allowed', JSON.stringify(refused));
  assert.equal(((await evaluate("return await cadflow.documents.contents('Fasteners', 'V1');")) as { code: string }).code, 'invalid-args');
  saw(`a document that does not exist: ${refused.message}`);
  console.log('other-documents: passed');
} finally {
  await app.quit();
}
