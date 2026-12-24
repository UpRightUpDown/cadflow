import { describe, expect, it } from 'vitest';
import { planAssemblyChanges } from './assembly-changes.ts';

const failure = (changes: unknown) => {
  const planned = planAssemblyChanges(changes);
  if (!('error' in planned)) throw new Error('It was planned.');
  return planned.error;
};

describe('planAssemblyChanges', () => {
  it('plans inserts and moves in meters, and mates by the names Onshape gives their types', () => {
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
        { mate: { type: 'FASTENED', between: [{ origin: 'a' }, { origin: 'b' }], name: 'Pair', ref: 'pair', settings: {} } },
        { connector: { on: { origin: 'a' }, ref: 'top', settings: { offset: ['0 mm', '0 mm', '25 mm'] } } },
        { insert: { from: 'Part Studio 1', part: 'Part 1', at: [0, 0, 0], onto: { connector: 'top' } } },
        { move: 'b', to: [0.01, 0.02, 0.03] },
      ],
    });
  });

  it("plans each place a mate or connector attaches in Onshape's terms", () => {
    const planned = planAssemblyChanges([
      {
        mate: {
          type: 'fastened',
          between: [
            { instance: 'bolt', id: 'JHB', at: 'center' },
            { instance: 'plate', id: 'JMB', at: 'center' },
          ],
        },
      },
      { mate: { type: 'revolute', between: [{ instance: 'shaft', partConnector: 'Fx1' }, { assemblyOrigin: 'y' }] } },
      { mate: { type: 'fastened', between: [{ instance: 'motor', connector: 'Mx1' }, { connector: 'top' }] } },
      { mate: { type: 'planar', between: [{ instance: 'plate', id: 'JbW', at: 'loopCenter', second: 'JbR' }, { connector: 'c' }] } },
      { connector: { on: { instance: 'plate', id: 'JTC', at: 'axisMiddle' }, ref: 'bore' } },
      { connector: { on: { connector: 'bore' }, ref: 'above' } },
      { mate: { type: 'fastened', between: [{ instance: 'plate', id: 'JNB', at: 'virtualSharp', second: 'JNF' }, { origin: 'a' }] } },
      { insert: { from: 'Part Studio 1', part: 'Bolt', onto: { instance: 'plate', id: 'JMB', at: 'center' } } },
      { insert: { from: 'Part Studio 1', part: 'Bolt', onto: { path: ['gearbox', 'plate'], id: 'JMB', at: 'center' } } },
    ]);
    expect(planned).toEqual({
      plan: [
        {
          mate: {
            type: 'FASTENED',
            between: [
              { instance: 'bolt', id: 'JHB', inference: 3 },
              { instance: 'plate', id: 'JMB', inference: 3 },
            ],
            settings: {},
          },
        },
        { mate: { type: 'REVOLUTE', between: [{ instance: 'shaft', partConnector: 'Fx1' }, { assemblyOrigin: 'ORIGIN_Y' }], settings: {} } },
        { mate: { type: 'FASTENED', between: [{ instance: 'motor', connector: 'Mx1' }, { connector: 'top' }], settings: {} } },
        { mate: { type: 'PLANAR', between: [{ instance: 'plate', id: 'JbW', inference: 11, second: 'JbR' }, { connector: 'c' }], settings: {} } },
        { connector: { on: { instance: 'plate', id: 'JTC', inference: 6 }, ref: 'bore', settings: {} } },
        { connector: { on: { connector: 'bore' }, ref: 'above', settings: {} } },
        { mate: { type: 'FASTENED', between: [{ instance: 'plate', id: 'JNB', second: 'JNF', inference: 12 }, { origin: 'a' }], settings: {} } },
        { insert: { from: 'Part Studio 1', part: 'Bolt', at: [0, 0, 0], onto: { instance: 'plate', id: 'JMB', inference: 3 } } },
        { insert: { from: 'Part Studio 1', part: 'Bolt', at: [0, 0, 0], onto: { path: ['gearbox', 'plate'], id: 'JMB', inference: 3 } } },
      ],
    });
    expect(failure([{ connector: { on: { instance: 'p', id: 'JbW', at: 'loopCenter' } } }]).message).toBe(
      'Change 1: a loopCenter takes the face as id and one edge of the loop as second.',
    );
    expect(failure([{ connector: { on: { instance: 'p', id: 'JMB', at: 'center', second: 'JMC' } } }]).message).toBe(
      'Change 1: only a loopCenter or a virtualSharp takes a second id, not a center.',
    );
    expect(failure([{ connector: { on: { instance: 'p', id: 'JNB', at: 'virtualSharp' } } }]).message).toBe(
      'Change 1: a virtualSharp takes the flat face as id and the rounded edge of the corner as second.',
    );
    expect(failure([{ mate: { type: 'fastened', between: [{ instance: 'p', id: 'JMB', at: 'middle' }, { origin: 'b' }] } }]).message).toMatch(
      /^Change 1, mate\.between\.0: give \{ origin \}/,
    );
  });

  it('plans every mate type, with its settings as expressions with units', () => {
    const planned = planAssemblyChanges([
      { mate: { type: 'pinSlot', between: [{ origin: 'a' }, { origin: 'b' }], limits: { x: { min: -5, max: 10 }, angle: { max: 45 } } } },
      { mate: { type: 'ball', between: [{ origin: 'a' }, { origin: 'b' }], limits: { cone: 30 } } },
      {
        mate: {
          type: 'revolute',
          between: [{ origin: 'a' }, { origin: 'b' }],
          flip: true,
          reorient: '-y',
          offset: [0, 0, 2.5],
          rotation: { axis: 'x', angle: 90 },
          limits: null,
        },
      },
      { mate: { type: 'slider', between: [{ origin: 'a' }, { origin: 'b' }], limits: { z: { min: null, max: 10 } } } },
      {
        mate: {
          type: 'tangent',
          between: [
            { instance: 'cam', id: 'JHC' },
            { instance: 'follower', id: 'JKC' },
          ],
          propagate: true,
          flip: false,
          ref: 't',
        },
      },
      {
        mate: {
          type: 'width',
          tab: [{ origin: 'a' }, { connector: 'c' }],
          width: [
            { instance: 'p', id: 'JTG', at: 'centroid' },
            { instance: 'p', id: 'JTK', at: 'centroid' },
          ],
          name: 'Center',
        },
      },
    ]);
    expect(planned).toEqual({
      plan: [
        {
          mate: {
            type: 'PIN_SLOT',
            between: [{ origin: 'a' }, { origin: 'b' }],
            settings: { limits: { x: { min: '-5 mm', max: '10 mm' }, angle: { max: '45 deg' } } },
          },
        },
        { mate: { type: 'BALL', between: [{ origin: 'a' }, { origin: 'b' }], settings: { limits: { cone: '30 deg' } } } },
        {
          mate: {
            type: 'REVOLUTE',
            between: [{ origin: 'a' }, { origin: 'b' }],
            settings: { flip: true, reorient: 'MINUS_Y', offset: ['0 mm', '0 mm', '2.5 mm'], rotation: { axis: 'ABOUT_X', angle: '90 deg' }, limits: null },
          },
        },
        { mate: { type: 'SLIDER', between: [{ origin: 'a' }, { origin: 'b' }], settings: { limits: { z: { min: null, max: '10 mm' } } } } },
        {
          mate: {
            type: 'TANGENT',
            between: [
              { instance: 'cam', id: 'JHC' },
              { instance: 'follower', id: 'JKC' },
            ],
            ref: 't',
            settings: { flip: false, propagate: true },
          },
        },
        {
          mate: {
            type: 'WIDTH',
            tab: [{ origin: 'a' }, { connector: 'c' }],
            width: [
              { instance: 'p', id: 'JTG', inference: 2 },
              { instance: 'p', id: 'JTK', inference: 2 },
            ],
            name: 'Center',
          },
        },
      ],
    });
    expect(failure([{ mate: { type: 'slider', between: [{ origin: 'a' }, { origin: 'b' }], limits: { z: { min: 10, max: 5 } } } }]).message).toBe(
      "Change 1: a limit's min, 10, is more than its max, 5.",
    );
    expect(failure([{ mate: { type: 'tangent', between: [{ origin: 'a' }, { origin: 'b' }] } }]).message).toMatch(/^Change 1, mate\.between\.0/);
    expect(failure([{ mate: { type: 'width', between: [{ origin: 'a' }, { origin: 'b' }] } }]).message).toMatch(/^Change 1, mate/);
    expect(
      failure([
        {
          mate: {
            type: 'tangent',
            between: [
              { instance: 'a', id: 'J' },
              { instance: 'b', id: 'K' },
            ],
            limits: null,
          },
        },
      ]).message,
    ).toMatch(/^Change 1, mate/);
  });

  it("plans a connector's settings and an edit by settings", () => {
    expect(
      planAssemblyChanges([
        {
          connector: {
            on: 'motor',
            offset: [1, 2, 3],
            rotation: { axis: 'z', angle: 22.5 },
            flip: true,
            reorient: '+y',
            align: { primary: { instance: 'p', id: 'JTG' } },
            between: { instance: 'p', id: 'JTK' },
          },
        },
        { edit: 'm', settings: { type: 'cylindrical', limits: { z: { max: 4 } } } },
        { edit: 'c', settings: { align: null, between: null } },
      ]),
    ).toEqual({
      plan: [
        {
          connector: {
            on: { origin: 'motor' },
            settings: {
              offset: ['1 mm', '2 mm', '3 mm'],
              rotation: { axis: 'ABOUT_Z', angle: '22.5 deg' },
              flip: true,
              reorient: 'PLUS_Y',
              align: { primary: { instance: 'p', id: 'JTG' } },
              between: { instance: 'p', id: 'JTK' },
            },
          },
        },
        { edit: 'm', settings: { type: 'CYLINDRICAL', limits: { z: { max: '4 mm' } } } },
        { edit: 'c', settings: { align: null, between: null } },
      ],
    });
    expect(failure([{ edit: 'm', settings: {} }]).message).toBe('Change 1, settings: give at least one setting.');
    expect(failure([{ edit: 'm', settings: { flip: true }, parameters: {} }]).message).toMatch(/^Change 1/);
  });

  it("plans an insert from a version of another document by Onshape's ids, and names a mistaken id", () => {
    const from = { documentId: '5fc8c3f8489db4d984897867', versionId: '394bc561697f11d9fb78cf6f', elementId: 'a17e7b0fd833ca2ebb8fbcbf' };
    expect(planAssemblyChanges([{ insert: { from, part: 'Part 2', configuration: { List_size: 'Large' } } }])).toEqual({
      plan: [{ insert: { from, part: 'Part 2', configuration: { List_size: 'Large' }, at: [0, 0, 0] } }],
    });
    expect(failure([{ insert: { from: { ...from, versionId: 'V3' }, part: 'Part 2' } }]).message).toMatch(/^Change 1, insert\.from/);
    expect(failure([{ insert: { from: { documentId: from.documentId, elementId: from.elementId }, part: 'Part 2' } }]).message).toMatch(
      /^Change 1, insert\.from: give a tab of this document .* \{ documentId, versionId, elementId \}/,
    );
  });

  it("plans an insert of Onshape's standard content by the dialog's four choices, with its parameters", () => {
    const from = { standard: 'ISO', category: 'Nuts', type: 'Hex nuts', component: 'Hex flange nut ISO 4161' };
    expect(planAssemblyChanges([{ insert: { from, configuration: { Size: 'M8' }, ref: 'nut' } }])).toEqual({
      plan: [{ insert: { from, configuration: { Size: 'M8' }, ref: 'nut', at: [0, 0, 0] } }],
    });
    expect(failure([{ insert: { from: { standard: 'ISO', category: 'Nuts', type: 'Hex nuts' } } }]).message).toMatch(
      /standard content as \{ standard, category, type, component \}/,
    );
    expect(failure([{ insert: { from, part: 'Part 1' } }]).message).toBe('Change 1: standard content is inserted whole, with no part.');
  });

  it('plans fixing, hiding and their opposites, edits, renames and deletes', () => {
    const planned = planAssemblyChanges([
      { fix: 'a' },
      { unfix: 'a' },
      { hide: 'b' },
      { show: 'b' },
      { edit: 'pair', parameters: { mateType: 'REVOLUTE', mateOffsetEnabled: true } },
      { rename: 'pair', name: 'Hinge' },
      { delete: 'b' },
    ]);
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
    expect(failure([{ configure: 'a', values: {} }]).message).toBe('Change 1, values: give at least one input and the value to set it to.');
    expect(failure([{ configure: 'a', values: { List_size: [] } }]).message).toMatch(/^Change 1, values\.List_size:/);
  });

  it('plans replacing an instance with what an insert takes, and refuses standard content with a part', () => {
    const nut = { standard: 'ISO', category: 'Nuts', type: 'Hex nuts', component: 'Hex flange nut ISO 4161' };
    expect(
      planAssemblyChanges([
        { replace: 'a', with: { from: 'Sizes', part: 'Part 1', configuration: { Size: 'Large' } } },
        { replace: 'b', with: { from: nut }, all: true },
      ]),
    ).toEqual({
      plan: [
        { replace: 'a', with: { from: 'Sizes', part: 'Part 1', configuration: { Size: 'Large' } } },
        { replace: 'b', with: { from: nut }, all: true },
      ],
    });
    expect(failure([{ replace: 'a', with: { from: nut, part: 'Part 1' } }]).message).toBe('Change 1: standard content is inserted whole, with no part.');
    expect(failure([{ replace: 'a', with: { from: 'Sizes', at: [0, 0, 0] } }]).message).toMatch(/^Change 1, with:/);
  });

  it('plans updating an instance to the newest version of its document', () => {
    expect(planAssemblyChanges([{ update: 'a' }])).toEqual({ plan: [{ update: 'a' }] });
  });

  it('plans folders of instances, and moving an instance into a folder or after another', () => {
    expect(
      planAssemblyChanges([
        { folder: { name: 'Pair', holds: ['a', 'b'], ref: 'pair' } },
        { move: 'c', into: 'pair' },
        { move: 'c', after: 'pair' },
        { rename: 'pair', name: 'Blocks' },
        { unpack: 'pair' },
      ]),
    ).toEqual({
      plan: [
        { folder: { name: 'Pair', holds: ['a', 'b'], ref: 'pair' } },
        { move: 'c', into: 'pair' },
        { move: 'c', after: 'pair' },
        { rename: 'pair', name: 'Blocks' },
        { unpack: 'pair' },
      ],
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
    // A face inside a sub-assembly, by its path, as a picked item has it; named one way, not both.
    const picked = { kind: 'edge', id: 'JHl', curve: 'line', path: ['s', 'b'] };
    expect(planAssemblyChanges([{ pattern: { type: 'linear', seeds: ['a'], direction: picked, distance: '30 mm', count: 3 } }] as never)).toEqual({
      plan: [{ pattern: { type: 'LINEAR', seeds: ['a'], direction: { path: ['s', 'b'], id: 'JHl' }, distance: '30 mm', count: 3 } }],
    });
    expect(failure([{ mirror: { seeds: ['a'], plane: { instance: 'a', path: ['a'], id: 'JHK' } } }]).message).toMatch(/^Change 1, mirror/);
    expect(failure([{ group: { holds: ['a'] } }]).message).toMatch(/^Change 1, group\.holds: /);
    expect(failure([{ pattern: { type: 'linear', seeds: ['a'], direction: { instance: 'a', id: 'JHl' }, distance: '30 mm', count: 1 } }]).message).toMatch(
      /^Change 1, pattern/,
    );
    expect(failure([{ pattern: { type: 'linear', seeds: ['a'], axis: { instance: 'a', id: 'JHl' }, count: 3 } }]).message).toMatch(/^Change 1, pattern/);
  });

  it('plans mate relations by the names Onshape gives their types, with a ratio or a distance per turn', () => {
    expect(
      planAssemblyChanges([
        { relation: { type: 'gear', mates: ['m1', 'm2'], ratio: 2, ref: 'g' } },
        { relation: { type: 'linear', mates: ['m1', 'm2'], reverse: true, name: 'Follow' } },
        { relation: { type: 'rackAndPinion', mates: ['s', 'r'], perTurn: '10 mm' } },
        { relation: { type: 'screw', mates: ['c'], perTurn: '1.5 mm' } },
      ]),
    ).toEqual({
      plan: [
        { relation: { type: 'GEAR', mates: ['m1', 'm2'], ratio: 2, ref: 'g' } },
        { relation: { type: 'LINEAR', mates: ['m1', 'm2'], reverse: true, name: 'Follow' } },
        { relation: { type: 'RACK_AND_PINION', mates: ['s', 'r'], perTurn: '10 mm' } },
        { relation: { type: 'SCREW', mates: ['c'], perTurn: '1.5 mm' } },
      ],
    });
    expect(failure([{ relation: { type: 'screw', mates: ['a', 'b'], perTurn: '1 mm' } }]).message).toBe(
      'Change 1: a screw relation takes one cylindrical mate.',
    );
    expect(failure([{ relation: { type: 'gear', mates: ['a'] } }]).message).toBe('Change 1: a gear relation takes two mates.');
    expect(failure([{ relation: { type: 'gear', mates: ['a', 'a'] } }]).message).toBe('Change 1: a gear relation takes two different mates.');
    expect(failure([{ relation: { type: 'rackAndPinion', mates: ['a', 'b'] } }]).message).toBe(
      "Change 1: give a rackAndPinion relation its distance per turn, such as perTurn: '10 mm'.",
    );
    expect(failure([{ relation: { type: 'gear', mates: ['a', 'b'], perTurn: '10 mm' } }]).message).toBe(
      'Change 1: a gear relation takes a ratio, not perTurn.',
    );
    expect(failure([{ relation: { type: 'screw', mates: ['a'], perTurn: '1 mm', ratio: 2 } }]).message).toBe(
      'Change 1: a screw relation takes perTurn, not a ratio.',
    );
    expect(failure([{ relation: { type: 'gear', mates: ['a', 'b'], ratio: 0 } }]).message).toMatch(/^Change 1, relation\.ratio: /);
  });

  it('plans replicating instances onto the matching faces of others', () => {
    expect(planAssemblyChanges([{ replicate: { seeds: ['bolt'], mate: 'f', targets: ['plate'], ref: 'r' } }])).toEqual({
      plan: [{ replicate: { seeds: ['bolt'], mate: 'f', targets: ['plate'], ref: 'r' } }],
    });
    expect(failure([{ replicate: { seeds: [], mate: 'f', targets: ['plate'] } }]).message).toMatch(/^Change 1, replicate\.seeds: /);
  });

  it("plans driving a mate in meters and radians, by Onshape's numbers for its degrees of freedom", () => {
    expect(
      planAssemblyChanges([
        { drive: 'hinge', to: { angle: 90 } },
        { drive: 'slide', to: { z: 12.5, x: -3 } },
      ]),
    ).toEqual({
      plan: [
        { drive: 'hinge', values: { 3: Math.PI / 2 } },
        { drive: 'slide', values: { 0: -0.003, 2: 0.0125 } },
      ],
    });
    expect(failure([{ drive: 'hinge', to: {} }]).message).toBe('Change 1, to: give at least one of x, y, z or angle.');
    // A value left undefined, as `to: { x: maybeX, angle }` leaves it, is left out.
    expect(planAssemblyChanges([{ drive: 'hinge', to: { x: undefined, angle: 90 } }])).toEqual({ plan: [{ drive: 'hinge', values: { 3: Math.PI / 2 } }] });
    expect(failure([{ drive: 'hinge', to: { x: undefined } }]).message).toBe('Change 1, to: give at least one of x, y, z or angle.');
  });

  it('names the change and the field of a mistake', () => {
    expect(failure([{ move: 'a', to: [0, 0, 0], into: 'f' }]).message).toMatch(/^Change 1/);
    expect(failure([{ folder: { name: 'A', holds: [] } }]).message).toMatch(/^Change 1, folder\.holds: /);
    expect(failure({ insert: {} })).toEqual({ code: 'invalid-args', message: expect.stringContaining('a list of changes') });
    expect(failure([])).toEqual({ code: 'invalid-args', message: 'Give assembly.change at least one change.' });
    expect(failure([{ fix: 'a' }, { glue: 'a' }]).message).toBe(
      'Change 2 must have one of insert, replace, suppress, unsuppress, group, pattern, mirror, mate, relation, replicate, drive, connector, edit, rename, move, fix, unfix, hide, show, delete, folder, unpack, configure or update.',
    );
    expect(failure([{ mate: { type: 'welded', between: [{ origin: 'a' }, { origin: 'b' }] } }]).message).toMatch(/^Change 1, mate\.type: /);
    expect(failure([{ insert: { from: 'Part Studio 1', at: [0, 0, 0], onto: { origin: 'a' } } }]).message).toBe(
      'Change 1: give an insert at or onto, not both.',
    );
    expect(failure([{ mate: { type: 'fastened', between: [{ origin: 'a' }, { origin: 'a' }] } }]).message).toBe(
      'Change 1: a mate joins two different connectors.',
    );
    expect(failure([{ insert: { from: 'P', part: 'Part 1', ref: 'a' } }, { connector: { on: 'a', ref: 'a' } }]).message).toBe(
      'Change 2 gives the ref a, which change 1 gave already.',
    );
    expect(failure([{ move: 'a', to: [0, 0] }]).message).toMatch(/^Change 1, to: /);
  });
});
