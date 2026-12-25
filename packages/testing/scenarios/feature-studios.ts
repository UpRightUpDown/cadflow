// FeatureScript on the scratch document, all of it through cadflow's functions: a Feature Studio is
// made and written with a mistake, which Onshape's compiler names and which is not committed; then
// written right, with a custom feature and a custom table. The feature goes into the Part Studio, and
// one undo takes it out; the table answers the parts' volumes; the feature's own error is refused with
// its message, and a mistake found as it runs with its line. The tabs are changed back and forth, as Onshape once sent no text to a studio opened
// too early.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { saw } from '../src/evidence.ts';
import { launchOnshape } from '../src/launcher.ts';

const script = (radius: string) => `FeatureScript 3132;
import(path : "onshape/std/geometry.fs", version : "3132.0");

annotation { "Feature Type Name" : "Post" }
export const post = defineFeature(function(context is Context, id is Id, definition is map)
    precondition
    {
        annotation { "Name" : "Height" }
        isLength(definition.height, LENGTH_BOUNDS);
        annotation { "Name" : "Fail" }
        definition.fail is boolean;
        annotation { "Name" : "Reach past" }
        definition.reach is boolean;
    }
    {
        println("height " ~ toString(definition.height));
        if (definition.fail)
            throw regenError("Asked to fail", ["height"]);
        const sizes = [1, 2];
        if (definition.reach)
            println(sizes[5]);
        fCylinder(context, id + "post", {
                    "topCenter" : vector(4 * inch, 0 * inch, definition.height),
                    "bottomCenter" : vector(4, 0, 0) * inch,
                    "radius" : ${radius}
                });
    });

export enum Which
{
    annotation { "Name" : "Every part" }
    ALL,
    annotation { "Name" : "The biggest only" }
    BIGGEST
}

annotation { "Table Type Name" : "Part volumes" }
export const partVolumes = defineTable(function(context is Context, definition is map) returns Table
    precondition
    {
        annotation { "Name" : "Heading" }
        definition.heading is string;
        annotation { "Name" : "Rounded" }
        definition.rounded is boolean;
        annotation { "Name" : "Which parts" }
        definition.which is Which;
        annotation { "Name" : "Gap" }
        isLength(definition.gap, LENGTH_BOUNDS);
    }
    {
        println("table " ~ toString(definition.rounded) ~ " " ~ toString(definition.which) ~ " " ~ toString(definition.gap));
        var rows = [];
        for (var part in evaluateQuery(context, qAllModifiableSolidBodies()))
            rows = append(rows, tableRow({ "volume" : evVolume(context, { "entities" : part }) }));
        return table(definition.heading, [tableColumnDefinition("volume", "Volume")], rows);
    });
`;

const app = await launchOnshape();
const { client, document } = app;
type Problem = { level: string; message: string; at: { file: string; line: number }[] };
type Written = { version: string; committed: boolean; problems: Problem[] };
const cadflow = <T = unknown>(name: string, args: Record<string, unknown> = {}) => app.call(`cadflow.${name}`, args) as Promise<T>;
const refused = (call: Promise<unknown>) =>
  call.then(
    () => assert.fail('It was not refused.'),
    (error: unknown) => error as { code: string; message: string },
  );
const errors = (problems: Problem[]) => problems.filter((p) => p.level === 'error');

try {
  await client.call(tabsOpen, { url: document });
  const { elementName: partStudio } = await cadflow<{ elementName: string }>('document.info');
  const features = async () => (await cadflow<{ name: string; type: string; state: string }[]>('partStudio.features')).map((f) => `${f.name}: ${f.state}`);
  const start = await features();
  const code = await cadflow<string>('partStudio.source');
  assert.match(code, /^FeatureScript \d+;/);
  saw(`${partStudio} reads as ${code.split('\n').length} lines of FeatureScript`);

  // A new studio, written with a mistake: the compiler names its line, and nothing is committed.
  const studio = await cadflow<{ elementId: string; name: string }>('document.addFeatureStudio', { name: 'Posts' });
  assert.equal(studio.name, 'Posts');
  await cadflow('document.showTab', { tab: 'Posts' });
  const empty = await cadflow<Written & { text: string; elementId: string }>('featureStudio.read');
  assert.equal(empty.elementId, studio.elementId);
  assert.deepEqual([empty.committed, errors(empty.problems)], [true, []]);
  const wrong = script('0.25 * inch').replace('definition.fail is boolean;', 'definition.fail is boolean');
  const broken = await cadflow<Written>('featureStudio.write', { text: wrong, version: empty.version });
  assert.equal(broken.committed, false);
  const mistakes = errors(broken.problems).map(({ at, message }) => `${at[0]?.file}:${at[0]?.line} ${message}`);
  // The parser finds the missing semicolon at the brace after it.
  const line = wrong.split('\n').findIndex((text) => text.endsWith('is boolean')) + 1;
  assert.ok(
    errors(broken.problems).some(({ at }) => at[0]?.line === line || at[0]?.line === line + 1),
    mistakes.join('; '),
  );
  saw(`line ${line} has no semicolon; the compiler, before the commit: ${mistakes.join('; ')}`);
  await app.screenshot('compile-error');

  // The text read before the write above is out of date, so it cannot be written over by mistake.
  const stale = await refused(cadflow('featureStudio.write', { text: script('1 * inch'), version: empty.version }));
  assert.equal(stale.code, 'stale');
  const written = await cadflow<Written>('featureStudio.write', { text: script('0.25 * inch'), version: broken.version, tab: 'Posts' });
  assert.deepEqual([written.committed, errors(written.problems)], [true, []]);
  assert.equal((await cadflow<{ text: string }>('featureStudio.read')).text, script('0.25 * inch'));
  saw(`refused: ${stale.message} The right text is committed.`);
  await app.screenshot('committed');

  // The custom feature goes in as one step, and one undo takes it out.
  assert.equal((await cadflow<{ type: string }>('document.showTab', { tab: partStudio })).type, 'partStudio');
  const unnamed = await refused(cadflow('partStudio.change', { changes: [{ add: { type: 'post' } }] }));
  assert.match(unnamed.message, /give from, the Feature Studio it is from, Posts/);
  const { refs } = await cadflow<{ refs: { post: string } }>('partStudio.change', {
    changes: [{ add: { type: 'post', from: 'Posts', ref: 'post', parameters: { height: '30 mm' } } }],
  });
  assert.deepEqual(await features(), [...start, 'Post 1: ok']);
  await app.screenshot('placed');
  const volumes = async () =>
    (await cadflow<{ tables: { title: string; rows: { volume: string }[] }[] }>('partStudio.table', { type: 'partVolumes', parameters: { heading: 'Now' } }))
      .tables[0]!;
  const placed = await volumes();
  assert.equal(placed.title, 'Now');
  saw(`placed Post 1; the table Part volumes answers ${placed.rows.map((row) => row.volume).join(', ')}`);
  assert.match((await cadflow<{ console: string }>('partStudio.problems')).console, /height 0\.03 meter/);
  // A table takes each kind of parameter: a choice by the name shown, a length as an expression.
  const { console: printed } = await cadflow<{ console: string }>('partStudio.table', {
    type: 'partVolumes',
    parameters: { heading: 'Now', rounded: true, which: 'The biggest only', gap: '10 mm + 2 mm' },
  });
  assert.match(printed, /table true (Which\.)?BIGGEST 0\.012 meter/);
  saw(`the table's code was given: ${printed}`);

  // Its own error refuses the step with its message, and leaves the feature as it was.
  const failed = await refused(cadflow('partStudio.change', { changes: [{ edit: refs.post, parameters: { fail: true } }] }));
  assert.equal(failed.code, 'rejected');
  assert.match(failed.message, /Asked to fail/);
  assert.deepEqual(await features(), [...start, 'Post 1: ok']);
  saw(`refused: ${failed.message}`);

  // A mistake Onshape finds only as the feature runs is refused with the line it is on.
  const past = await refused(cadflow('partStudio.change', { changes: [{ edit: refs.post, parameters: { reach: true } }] }));
  const at =
    script('0.25 * inch')
      .split('\n')
      .findIndex((text) => text.includes('sizes[5]')) + 1;
  assert.match(past.message, new RegExp(`at line ${at} of Posts\\.`));
  assert.deepEqual(await features(), [...start, 'Post 1: ok']);
  saw(`refused: ${past.message}`);

  // Written again, the feature in the model follows its studio.
  for (const radius of ['0.5 * inch', '0.75 * inch', '0.375 * inch']) {
    await cadflow('document.showTab', { tab: studio.elementId });
    const { text, version } = await cadflow<{ text: string; version: string }>('featureStudio.read');
    assert.ok(text.includes('fCylinder'), 'The studio opened without its text.');
    assert.equal((await cadflow<Written>('featureStudio.write', { text: script(radius), version, tab: studio.elementId })).committed, true);
    await cadflow('document.showTab', { tab: partStudio });
  }
  await cadflow('partStudio.change', { changes: [{ edit: refs.post, parameters: { height: '40 mm' } }] });
  const wider = await volumes();
  assert.notDeepEqual(wider.rows, placed.rows);
  saw(`wider and taller: ${wider.rows.map((row) => row.volume).join(', ')}`);

  await cadflow('onshape.undo');
  await cadflow('onshape.undo');
  assert.deepEqual(await features(), start);
  saw(`two undos took back the edit and the feature: ${(await features()).join(', ')}`);
} finally {
  await app.quit();
}
