import { describe, expect, it } from 'vitest';
import { planAssemblyChanges } from './assembly-changes.ts';

const failure = (changes: unknown) => {
  const planned = planAssemblyChanges(changes);
  if (!('error' in planned)) throw new Error('It was planned.');
  return planned.error;
};

describe('planAssemblyChanges', () => {
  it('plans inserts and moves in metres, and mates by the names Onshape gives their types', () => {
    const planned = planAssemblyChanges([
      { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'a' } },
      { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'b', at: [60, 0, -12.5] } },
      { mate: { type: 'fastened', between: [{ origin: 'a' }, { origin: 'b' }], name: 'Pair', ref: 'pair' } },
      { connector: { on: 'a', offset: [0, 0, 25], ref: 'top' } },
      { insert: { from: 'Part Studio 1', part: 'Part 1', onto: { connector: 'top' } } },
      { move: 'b', to: [10, 20, 30] },
    ]);
    expect(planned).toEqual({
      plan: [
        { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'a', at: [0, 0, 0] } },
        { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'b', at: [0.06, 0, -0.0125] } },
        { mate: { type: 'FASTENED', between: [{ origin: 'a' }, { origin: 'b' }], name: 'Pair', ref: 'pair' } },
        { connector: { on: 'a', offset: [0, 0, 0.025], ref: 'top' } },
        { insert: { from: 'Part Studio 1', part: 'Part 1', at: [0, 0, 0], onto: { connector: 'top' } } },
        { move: 'b', to: [0.01, 0.02, 0.03] },
      ],
    });
  });

  it("plans an insert from a version of another document by Onshape's ids, and names a mistaken id", () => {
    const from = { documentId: '5fc8c3f8489db4d984897867', versionId: '394bc561697f11d9fb78cf6f', elementId: 'a17e7b0fd833ca2ebb8fbcbf' };
    expect(planAssemblyChanges([{ insert: { from, part: 'Part 2', configuration: { List_size: 'Large' } } }])).toEqual({
      plan: [{ insert: { from, part: 'Part 2', configuration: { List_size: 'Large' }, at: [0, 0, 0] } }],
    });
    expect(failure([{ insert: { from: { ...from, versionId: 'V3' }, part: 'Part 2' } }]).message).toMatch(/^Change 1, insert\.from/);
    expect(failure([{ insert: { from: { documentId: from.documentId, elementId: from.elementId }, part: 'Part 2' } }]).message).toMatch(/^Change 1, insert\.from: give a tab of this document .* \{ documentId, versionId, elementId \}/);
  });

  it("plans an insert of Onshape's standard content by the dialog's four choices, with its parameters", () => {
    const from = { standard: 'ISO', category: 'Nuts', type: 'Hex nuts', component: 'Hex flange nut ISO 4161' };
    expect(planAssemblyChanges([{ insert: { from, configuration: { Size: 'M8' }, ref: 'nut' } }])).toEqual({
      plan: [{ insert: { from, configuration: { Size: 'M8' }, ref: 'nut', at: [0, 0, 0] } }],
    });
    expect(failure([{ insert: { from: { standard: 'ISO', category: 'Nuts', type: 'Hex nuts' } } }]).message).toMatch(/standard content as \{ standard, category, type, component \}/);
    expect(failure([{ insert: { from, part: 'Part 1' } }]).message).toBe('Change 1: standard content is inserted whole, with no part.');
  });

  it('plans fixing, hiding and their opposites, edits, renames and deletes', () => {
    const planned = planAssemblyChanges([{ fix: 'a' }, { unfix: 'a' }, { hide: 'b' }, { show: 'b' }, { edit: 'pair', parameters: { mateType: 'REVOLUTE', mateOffsetEnabled: true } }, { rename: 'pair', name: 'Hinge' }, { delete: 'b' }]);
    expect(planned).toEqual({
      plan: [
        { fix: 'a', fixed: true },
        { fix: 'a', fixed: false },
        { hide: 'b', hidden: true },
        { hide: 'b', hidden: false },
        { edit: 'pair', parameters: { mateType: { text: 'REVOLUTE' }, mateOffsetEnabled: { boolean: true } } },
        { rename: 'pair', name: 'Hinge' },
        { delete: 'b' },
      ],
    });
  });

  it("plans setting an instance's configuration by the options it names", () => {
    expect(planAssemblyChanges([{ configure: 'a', values: { List_size: 'Large' } }])).toEqual({ plan: [{ configure: 'a', values: { List_size: 'Large' } }] });
    expect(failure([{ configure: 'a', values: {} }]).message).toBe('Change 1, values: give at least one input and the option to set it to.');
    expect(failure([{ configure: 'a', values: { List_size: true } }]).message).toMatch(/^Change 1, values\.List_size:/);
  });

  it('plans folders of instances, and moving an instance into a folder or after another', () => {
    expect(planAssemblyChanges([{ folder: { name: 'Pair', holds: ['a', 'b'], ref: 'pair' } }, { move: 'c', into: 'pair' }, { move: 'c', after: 'pair' }, { rename: 'pair', name: 'Blocks' }, { unpack: 'pair' }])).toEqual({
      plan: [{ folder: { name: 'Pair', holds: ['a', 'b'], ref: 'pair' } }, { move: 'c', into: 'pair' }, { move: 'c', after: 'pair' }, { rename: 'pair', name: 'Blocks' }, { unpack: 'pair' }],
    });
  });

  it('plans suppression, groups, patterns and mirrors, and inserts in a configuration', () => {
    expect(
      planAssemblyChanges([
        { insert: { from: 'Sizes', part: 'Part 1', configuration: { Size: 'Large' }, ref: 'a' } },
        { suppress: 'a' },
        { unsuppress: 'a' },
        { group: { holds: ['a', 'b'], ref: 'g' } },
        { pattern: { type: 'linear', seeds: ['a'], direction: { instance: 'a', id: 'JHl' }, distance: '30 mm', count: 3 } },
        { pattern: { type: 'circular', seeds: ['a'], axis: { instance: 'a', id: 'JHl' }, count: 4, ref: 'ring' } },
        { mirror: { seeds: ['a'], plane: { instance: 'a', id: 'JHK' } } },
      ]),
    ).toEqual({
      plan: [
        { insert: { from: 'Sizes', part: 'Part 1', configuration: { Size: 'Large' }, ref: 'a', at: [0, 0, 0] } },
        { suppress: 'a', suppressed: true },
        { suppress: 'a', suppressed: false },
        { group: { holds: ['a', 'b'], ref: 'g' } },
        { pattern: { type: 'LINEAR', seeds: ['a'], direction: { instance: 'a', id: 'JHl' }, distance: '30 mm', count: 3 } },
        { pattern: { type: 'CIRCULAR', seeds: ['a'], axis: { instance: 'a', id: 'JHl' }, angle: '360 deg', count: 4, ref: 'ring' } },
        { mirror: { seeds: ['a'], plane: { instance: 'a', id: 'JHK' } } },
      ],
    });
    expect(failure([{ group: { holds: ['a'] } }]).message).toMatch(/^Change 1, group\.holds: /);
    expect(failure([{ pattern: { type: 'linear', seeds: ['a'], direction: { instance: 'a', id: 'JHl' }, distance: '30 mm', count: 1 } }]).message).toMatch(/^Change 1, pattern/);
    expect(failure([{ pattern: { type: 'linear', seeds: ['a'], axis: { instance: 'a', id: 'JHl' }, count: 3 } }]).message).toMatch(/^Change 1, pattern/);
  });

  it('names the change and the field of a mistake', () => {
    expect(failure([{ move: 'a', to: [0, 0, 0], into: 'f' }]).message).toMatch(/^Change 1/);
    expect(failure([{ folder: { name: 'A', holds: [] } }]).message).toMatch(/^Change 1, folder\.holds: /);
    expect(failure({ insert: {} })).toEqual({ code: 'invalid-args', message: expect.stringContaining('a list of changes') });
    expect(failure([])).toEqual({ code: 'invalid-args', message: 'Give assembly.change at least one change.' });
    expect(failure([{ fix: 'a' }, { glue: 'a' }]).message).toBe('Change 2 must have one of insert, suppress, unsuppress, group, pattern, mirror, mate, connector, edit, rename, move, fix, unfix, hide, show, delete, folder, unpack or configure.');
    expect(failure([{ mate: { type: 'welded', between: [{ origin: 'a' }, { origin: 'b' }] } }]).message).toMatch(/^Change 1, mate\.type: /);
    expect(failure([{ insert: { from: 'Part Studio 1', at: [0, 0, 0], onto: { origin: 'a' } } }]).message).toBe('Change 1: give an insert at or onto, not both.');
    expect(failure([{ mate: { type: 'fastened', between: [{ origin: 'a' }, { origin: 'a' }] } }]).message).toBe('Change 1: a mate joins two different connectors.');
    expect(failure([{ insert: { from: 'P', part: 'Part 1', ref: 'a' } }, { connector: { on: 'a', ref: 'a' } }]).message).toBe('Change 2 gives the ref a, which change 1 gave already.');
    expect(failure([{ move: 'a', to: [0, 0] }]).message).toMatch(/^Change 1, to: /);
  });
});
