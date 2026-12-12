// Reading documents through the services Onshape's Insert dialog uses. A package lists documents,
// finds the scratch document by its name, "cadflow Development", lists its versions and reads its
// "Scenario start" version: the Part Studio with its part, in the default configuration of its list
// input, and the Assembly. A document the person cannot open is refused. It only reads.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { parseAddress } from '../src/scratch-branch.ts';

const app = await launchOnshape({
  packages: ['acme.views'],
  files: {
    'packages.json': '{ "on": ["acme.views"] }\n',
  },
});
const { client } = app;
const scratch = parseAddress(app.document);
// Runs code in Acme views' world and answers what it returns, or the code of the error it threw.
const evaluate = async (code: string) => (await client.call(packagesEval, { id: 'acme.views', code: `try { ${code} } catch (error) { return { code: error.code, message: error.message }; }` })).result;

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: app.document });
  await logLine(client, 'acme.views: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);

  const listed = (await evaluate('return await cadflow.documents.find({ limit: 5 });')) as { id: string; name: string; modifiedAt: string; latestVersion: unknown }[];
  assert.ok(listed.length > 0 && listed.length <= 5 && listed.every((d) => /^[0-9a-f]{24}$/.test(d.id)), `The newest changed documents: ${JSON.stringify(listed)}`);
  const times = listed.map((d) => Date.parse(d.modifiedAt));
  assert.ok(times.every((t, i) => i === 0 || t <= times[i - 1]!), `The most recently changed come first: ${JSON.stringify(listed.map((d) => d.modifiedAt))}`);
  const found = (await evaluate(`return await cadflow.documents.find({ search: 'cadflow Development' });`)) as { id: string; name: string }[];
  assert.ok(found.some((d) => d.id === scratch.document), `A search by its name finds the scratch document: ${JSON.stringify(found.map((d) => d.name))}`);
  console.log(`  listed ${listed.length} documents; a search found ${found.length}, the scratch document among them`);

  const versions = (await evaluate(`return await cadflow.documents.versions('${scratch.document}');`)) as { id: string; name: string }[];
  const start = versions.filter((v) => v.name === 'Scenario start').at(-1);
  assert.ok(start, `It has a Scenario start version: ${versions.map((v) => v.name).join(', ')}`);
  console.log(`  ${versions.length} versions, the newest Scenario start is ${start.id}`);

  const tabs = (await evaluate(`return await cadflow.documents.contents('${scratch.document}', '${start.id}');`)) as { elementId: string; name: string; type: string; parts?: { name: string }[] | null }[];
  console.log(`  Scenario start holds ${JSON.stringify(tabs)}`);
  const studio = tabs.find((t) => t.elementId === scratch.element);
  assert.equal(studio?.type, 'partStudio', 'The Part Studio is listed by its tab id.');
  assert.deepEqual(studio.parts?.map((p) => p.name), ['Part 1'], 'Its part is read in the default configuration.');
  assert.ok(tabs.some((t) => t.elementId === parseAddress(process.env.CADFLOW_SCENARIO_ASSEMBLY!).element && t.type === 'assembly'), 'The Assembly is listed.');

  const refused = (await evaluate("return await cadflow.documents.versions('aaaaaaaaaaaaaaaaaaaaaaaa');")) as { code: string; message: string };
  assert.equal(refused.code, 'not-allowed', JSON.stringify(refused));
  assert.equal(((await evaluate("return await cadflow.documents.contents('Fasteners', 'V1');")) as { code: string }).code, 'invalid-args');
  console.log(`  a document that does not exist: ${refused.message}`);
  console.log('other-documents: passed');
} finally {
  await app.quit();
}
