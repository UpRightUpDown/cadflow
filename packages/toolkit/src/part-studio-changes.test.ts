import { describe, expect, it } from 'vitest';
import { planChanges } from './part-studio-changes.ts';

const failure = (changes: unknown) => {
  const planned = planChanges(changes);
  if (!('error' in planned)) throw new Error('It was planned.');
  return planned.error;
};

describe('planChanges', () => {
  it('plans feature lists, lookup tables and arrays by the shape of their values', () => {
    expect(
      planChanges([
        { add: { type: 'linearPattern', ref: 'p', parameters: { instanceFunction: [{ feature: 'F1' }, { feature: 'e' }] } } },
        { add: { type: 'hole', parameters: { ansiHoleTableEx: { holeType: 'Tapped', size: '#8' } } } },
        { add: { type: 'fillet', parameters: { pointOnEdgeSettings: [{ edge: [{ id: 'JHl' }], pointOnEdgeRadius: '2 mm', pointOnEdgeFlipAsymmetric: true }] } } },
      ]),
    ).toEqual({
      plan: [
        { add: { type: 'linearPattern', ref: 'p', parameters: { instanceFunction: { geometry: [{ feature: 'F1' }, { feature: 'e' }] } } } },
        { add: { type: 'hole', parameters: { ansiHoleTableEx: { lookup: { holeType: 'Tapped', size: '#8' } } } } },
        {
          add: {
            type: 'fillet',
            parameters: { pointOnEdgeSettings: { items: [{ edge: { geometry: [{ ids: ['JHl'] }] }, pointOnEdgeRadius: { text: '2 mm' }, pointOnEdgeFlipAsymmetric: { boolean: true } }] } },
          },
        },
      ],
    });
    expect(failure([{ add: { type: 'fillet', parameters: { pointOnEdgeSettings: [{ inner: [{ deeper: '1' }] }] } } }]).message).toMatch(/^Change 1, add\.parameters\.pointOnEdgeSettings/);
  });

  it('plans configuration inputs, their options and the configuration shown', () => {
    expect(
      planChanges([
        { addInput: { name: 'Size', options: ['Small', 'Large'], ref: 'size' } },
        { addOption: 'size', name: 'Huge' },
        { renameInput: 'size', name: 'Length' },
        { configuration: { size: 'Huge' } },
        { deleteInput: 'List_abc' },
      ]),
    ).toEqual({
      plan: [
        { addInput: { name: 'Size', options: ['Small', 'Large'], ref: 'size' } },
        { addOption: 'size', name: 'Huge' },
        { renameInput: 'size', name: 'Length' },
        { configuration: { size: 'Huge' } },
        { deleteInput: 'List_abc' },
      ],
    });
    expect(failure([{ addInput: { name: 'Size', options: [] } }]).message).toMatch(/^Change 1, addInput\.options:/);
    expect(failure([{ addInput: { name: 'Size', options: ['A', 'A'] } }]).message).toBe('Change 1: the input Size has two options named A.');
    expect(failure([{ configuration: {} }]).message).toBe('Change 1, configuration: name at least one input and its value');
    expect(failure([{ addInput: { name: 'Size', options: ['A'], ref: 'x' } }, { add: { type: 'extrude', ref: 'x' } }]).message).toBe('Change 2 gives the ref x, which change 1 gave already.');
  });

  it('plans a new variable as a Variable feature of its type, a length when no type is given', () => {
    expect(
      planChanges([
        { addVariable: { name: 'width', expression: '40 mm', ref: 'w' } },
        { addVariable: { name: 'count', expression: '4', type: 'number' } },
        { setVariable: 'width', expression: '#count * 15 mm' },
        { deleteVariable: 'count' },
      ]),
    ).toEqual({
      plan: [
        { add: { type: 'assignVariable', ref: 'w', parameters: { variableType: { text: 'LENGTH' }, name: { text: 'width' }, lengthValue: { text: '40 mm' } } } },
        { add: { type: 'assignVariable', parameters: { variableType: { text: 'NUMBER' }, name: { text: 'count' }, numberValue: { text: '4' } } } },
        { variable: 'width', expression: '#count * 15 mm' },
        { deleteVariable: 'count' },
      ],
    });
    expect(failure([{ addVariable: { name: 'width', expression: '40 mm', type: 'size' } }]).message).toMatch(/^Change 1, addVariable\.type:/);
    expect(failure([{ setVariable: 'width' }]).message).toMatch(/^Change 1, expression:/);
    expect(failure([{ setVariable: '#width', expression: '1 mm' }]).message).toBe('Change 1, setVariable: name a variable without its #, such as width');
  });

  it('names the default planes and a picked face by the ids Onshape gives them', () => {
    const planned = planChanges([
      { add: { type: 'cPlane', ref: 'offset', parameters: { entities: [{ plane: 'top' }], offset: '10 mm', flip: true } } },
      { add: { type: 'extrude', parameters: { entities: [{ id: 'JHK' }, { sketchRegions: 'offset' }] } } },
    ]);
    expect(planned).toEqual({
      plan: [
        { add: { type: 'cPlane', ref: 'offset', parameters: { entities: { geometry: [{ ids: ['JDC'] }] }, offset: { text: '10 mm' }, flip: { boolean: true } } } },
        { add: { type: 'extrude', parameters: { entities: { geometry: [{ ids: ['JHK'] }, { sketchRegions: 'offset' }] } } } },
      ],
    });
  });

  it('turns a rectangle into four lines joined at the corners, level and upright, in metres', () => {
    const planned = planChanges([{ sketch: { on: { plane: 'top' }, entities: [{ rectangle: 'r', from: [40, 20], to: [0, 0] }] } }]);
    if (!('plan' in planned)) throw new Error(planned.error.message);
    const sketch = (planned.plan[0] as { sketch: { plane: unknown; entities: unknown[]; constraints: unknown[] } }).sketch;
    expect(sketch.plane).toEqual({ ids: ['JDC'] });
    expect(sketch.entities).toEqual([
      { line: 'r.bottom', x: 0, y: 0, dx: 1, dy: 0, length: 0.04, construction: false },
      { line: 'r.right', x: 0.04, y: 0, dx: 0, dy: 1, length: 0.02, construction: false },
      { line: 'r.top', x: 0.04, y: 0.02, dx: -1, dy: 0, length: 0.04, construction: false },
      { line: 'r.left', x: 0, y: 0.02, dx: 0, dy: -1, length: 0.02, construction: false },
    ]);
    expect(sketch.constraints).toEqual([
      { id: 'r.corner1', type: 'COINCIDENT', first: 'r.bottom.end', second: 'r.right.start' },
      { id: 'r.corner2', type: 'COINCIDENT', first: 'r.right.end', second: 'r.top.start' },
      { id: 'r.corner3', type: 'COINCIDENT', first: 'r.top.end', second: 'r.left.start' },
      { id: 'r.corner4', type: 'COINCIDENT', first: 'r.left.end', second: 'r.bottom.start' },
      { id: 'r.level1', type: 'HORIZONTAL', first: 'r.bottom' },
      { id: 'r.level2', type: 'HORIZONTAL', first: 'r.top' },
      { id: 'r.upright1', type: 'VERTICAL', first: 'r.right' },
      { id: 'r.upright2', type: 'VERTICAL', first: 'r.left' },
    ]);
  });

  it("plans arcs, points and ellipses into the sketch, and splines, slots and text for Onshape's own sketch tools", () => {
    const planned = planChanges([
      {
        sketch: {
          on: { plane: 'top' },
          entities: [
            { arc: 'a', center: [0, 0], from: [10, 0], to: [0, 10] },
            { arc: 'b', center: [0, 0], from: [0, 10], to: [10, 0], clockwise: true, construction: true },
            { point: 'p', at: [5, 5] },
            { ellipse: 'e', center: [20, 0], radius: 8, minorRadius: 4, angle: 90 },
            { line: 'path', from: [0, 20], to: [30, 20], construction: true },
            { spline: [[0, 0], [10, 10], [20, 0]] },
            { slot: 'path', width: 6 },
            { text: 'cadflow', at: [0, -20], height: 10 },
          ],
          constraints: [{ coincident: ['a.end', 'p'] }, { concentric: ['a', 'e'] }],
        },
      },
    ]);
    if (!('plan' in planned)) throw new Error(planned.error.message);
    const sketch = (planned.plan[0] as { sketch: { entities: unknown[]; tools: unknown[]; constraints: unknown[] } }).sketch;
    const quarter = Math.PI / 2;
    expect(sketch.entities).toEqual([
      { arc: 'a', x: 0, y: 0, radius: 0.01, dirX: 1, dirY: 0, sweep: quarter, clockwise: false, construction: false },
      // A clockwise arc sweeps its circle the other way, from its start.
      { arc: 'b', x: 0, y: 0, radius: 0.01, dirX: 0, dirY: 1, sweep: quarter, clockwise: true, construction: true },
      { point: 'p', x: 0.005, y: 0.005, construction: false },
      { ellipse: 'e', x: 0.02, y: 0, radius: 0.008, minorRadius: 0.004, dirX: expect.closeTo(0, 12), dirY: 1, construction: false },
      { line: 'path', x: 0, y: 0.02, dx: 1, dy: 0, length: 0.03, construction: true },
    ]);
    expect(sketch.tools).toEqual([
      { spline: [[0, 0], [0.01, 0.01], [0.02, 0]], closed: false, construction: false },
      { slot: 'path', width: 0.006, construction: false },
      { text: 'cadflow', at: [0, -0.02], height: 0.01, font: 'OpenSans-Regular.ttf', construction: false },
    ]);
    expect(sketch.constraints).toEqual([
      { id: 'cadflow.c1', type: 'COINCIDENT', first: 'a.end', second: 'p' },
      { id: 'cadflow.c2', type: 'CONCENTRIC', first: 'a', second: 'e' },
    ]);
  });

  it("refuses an arc, ellipse, slot or constraint it cannot draw, naming what is wrong", () => {
    const failure = (entities: unknown[], constraints: unknown[] = []) => {
      const planned = planChanges([{ sketch: { on: { plane: 'top' }, entities, constraints } }]);
      return 'error' in planned ? planned.error.message : 'planned';
    };
    expect(failure([{ arc: 'a', center: [0, 0], from: [0, 0], to: [1, 1] }])).toContain('arc a starts at its center');
    expect(failure([{ arc: 'a', center: [0, 0], from: [10, 0], to: [20, 0] }])).toContain('arc a starts and ends at the same angle');
    expect(failure([{ arc: 'a', center: [0, 0], from: [7.3, 4.6], to: [27.74, 17.48], clockwise: true }])).toContain('arc a starts and ends at the same angle');
    expect(failure([{ ellipse: 'e', center: [0, 0], radius: 2, minorRadius: 3 }])).toContain('ellipse e has a minor radius larger than its radius');
    expect(failure([{ point: 'p', at: [0, 0] }, { slot: 'p', width: 2 }])).toContain('A slot goes around p, which is no line or arc of the sketch');
    // A name a constraint could mean two ways.
    expect(failure([{ line: 'a', from: [0, 0], to: [1, 0] }, { point: 'a.start', at: [2, 2] }])).toContain('a.start names both an entity and a point of a');
    expect(failure([{ point: 'a.start', at: [2, 2] }, { line: 'a', from: [0, 0], to: [1, 0] }])).toContain('a.start names both an entity and a point of a');
    expect(failure([{ spline: [[0, 0]] }])).toContain('A spline goes through at least 2 points');
    expect(failure([{ spline: [[0, 0], [1, 1]], closed: true }])).toContain('A closed spline goes through at least 3 points');
    expect(failure([{ spline: [[0, 0], [1, 1], [1, 1]] }])).toContain('the same point twice in a row');
    expect(failure([{ spline: [[0, 0], [1, 1], [2, 0], [0, 0]], closed: true }])).toContain('leave out the repeated first point');
    expect(failure([{ text: 'cadflow', at: [0, 0], height: 0 }])).toMatch(/height/);
  });

  it('plans circles, constraints and dimensions with the names Onshape gives their parts', () => {
    const planned = planChanges([
      {
        sketch: {
          on: { id: 'JHK' },
          ref: 's',
          name: 'Holes',
          entities: [
            { line: 'l', from: [0, 0], to: [0, 30], construction: true },
            { circle: 'c', center: [5, 5], radius: 2.5 },
          ],
          constraints: [{ coincident: ['l.start', 'c.center'] }, { vertical: 'l' }, { length: 'l', value: '30 mm' }, { diameter: 'c', value: '5 mm' }, { distance: ['l.end', 'c.center'], value: '1 in', direction: 'horizontal' }],
        },
      },
    ]);
    expect(planned).toEqual({
      plan: [
        {
          sketch: {
            plane: { ids: ['JHK'] },
            ref: 's',
            name: 'Holes',
            entities: [
              { line: 'l', x: 0, y: 0, dx: 0, dy: 1, length: 0.03, construction: true },
              { circle: 'c', x: 0.005, y: 0.005, radius: 0.0025, construction: false },
            ],
            tools: [],
            constraints: [
              { id: 'cadflow.c1', type: 'COINCIDENT', first: 'l.start', second: 'c.center' },
              { id: 'cadflow.c2', type: 'VERTICAL', first: 'l' },
              { id: 'cadflow.c3', type: 'LENGTH', first: 'l', value: '30 mm', direction: 'MINIMUM' },
              { id: 'cadflow.c4', type: 'DIAMETER', first: 'c', value: '5 mm' },
              { id: 'cadflow.c5', type: 'DISTANCE', first: 'l.end', second: 'c.center', value: '1 in', direction: 'HORIZONTAL' },
            ],
          },
        },
      ],
    });
  });

  it('keeps edits, renames, moves, suppression and deletes as they are', () => {
    expect(
      planChanges([
        { edit: 'block', parameters: { depth: '50 mm' } },
        { rename: 'block', name: 'Block' },
        { move: 'block', after: null },
        { suppress: 'block' },
        { unsuppress: 'Fx_1' },
        { delete: 'Fx_1' },
      ]),
    ).toEqual({
      plan: [
        { edit: 'block', parameters: { depth: { text: '50 mm' } } },
        { rename: 'block', name: 'Block' },
        { move: 'block', after: null },
        { suppress: 'block', suppressed: true },
        { suppress: 'Fx_1', suppressed: false },
        { delete: 'Fx_1' },
      ],
    });
  });

  it('plans inserting a part from another Part Studio of this document or a version of another document', () => {
    const from = { documentId: '5fc8c3f8489db4d984897867', versionId: '394bc561697f11d9fb78cf6f', elementId: 'a17e7b0fd833ca2ebb8fbcbf' };
    expect(planChanges([{ insert: { from: 'Brackets', part: 'Bracket', name: 'Left bracket', ref: 'b' } }, { insert: { from, part: 'Part 2', configuration: { List_size: 'Large' } } }])).toEqual({
      plan: [{ insert: { from: 'Brackets', part: 'Bracket', name: 'Left bracket', ref: 'b' } }, { insert: { from, part: 'Part 2', configuration: { List_size: 'Large' } } }],
    });
    expect(failure([{ insert: { from: 'Brackets' } }]).message).toMatch(/^Change 1, insert\.part: /);
    expect(failure([{ insert: { from: { ...from, versionId: 'V3' }, part: 'Part 2' } }]).message).toMatch(/^Change 1, insert\.from/);
  });

  it("plans a part's name, material and colour, and folders, in Onshape's terms", () => {
    expect(
      planChanges([
        { part: 'JID', name: 'Bracket', material: { name: 'Aluminium 6061', density: 2700 }, color: '#FF0000' },
        { part: 'JID', material: { from: 'JKD' }, opacity: 0.5 },
        { part: 'JID', material: { name: 'Aluminum - 6061' } },
        { part: 'JID', material: { name: 'Steel', library: 'Shop stock' } },
        { folder: { name: 'Base', holds: ['F1', 'F2'], ref: 'base' } },
        { move: 'F3', into: 'base' },
        { move: 'F3', after: 'base' },
        { unpack: 'base' },
      ]),
    ).toEqual({
      plan: [
        { part: 'JID', name: 'Bracket', material: { custom: { name: 'Aluminium 6061', density: 2700 } }, color: [255, 0, 0] },
        { part: 'JID', material: { from: 'JKD' }, opacity: 128 },
        { part: 'JID', material: { library: { name: 'Aluminum - 6061', library: null } } },
        { part: 'JID', material: { library: { name: 'Steel', library: 'Shop stock' } } },
        { folder: { name: 'Base', holds: ['F1', 'F2'], ref: 'base' } },
        { move: 'F3', into: 'base' },
        { move: 'F3', after: 'base' },
        { unpack: 'base' },
      ],
    });
  });

  it('refuses a part change that changes nothing, and a colour or material it cannot read', () => {
    expect(failure([{ part: 'JID' }]).message).toBe('Change 1: give a part change at least one of name, material, color, opacity or hidden.');
    expect(failure([{ part: 'JID', name: '  ' }]).message).toBe('Change 1: give a part a name that is not only spaces.');
    expect(planChanges([{ part: 'JID', name: ' Bracket ' }])).toEqual({ plan: [{ part: 'JID', name: 'Bracket' }] });
    expect(failure([{ part: 'JID', color: 'red' }]).message).toMatch(/^Change 1, color: /);
    expect(failure([{ part: 'JID', opacity: 2 }]).message).toMatch(/^Change 1, opacity: /);
    expect(failure([{ part: 'JID', material: { name: 'Lead', density: -1 } }]).message).toMatch(/^Change 1, material/);
    expect(failure([{ folder: { name: 'Empty', holds: [] } }]).message).toMatch(/^Change 1, folder\.holds: /);
    expect(failure([{ move: 'F1', into: 'D', after: 'F2' }]).message).toMatch(/^Change 1/);
  });

  it('refuses what it cannot plan, naming the change and the field', () => {
    expect(failure('extrude')).toEqual({ code: 'invalid-args', message: 'Give partStudio.change a list of changes, such as [{ add: { type: "extrude" } }].' });
    expect(failure([])).toMatchObject({ message: 'Give partStudio.change at least one change.' });
    expect(failure([{ make: 'extrude' }]).message).toBe('Change 1 must have one of add, sketch, edit, rename, move, suppress, unsuppress, delete, part, folder, unpack, addVariable, setVariable, deleteVariable, addInput, addOption, renameInput, deleteInput, configuration, passThrough, useVariableStudio or insert.');
    expect(failure([{ add: { type: 'extrude' }, delete: 'F1' }]).message).toBe('Change 1 must have one of add, sketch, edit, rename, move, suppress, unsuppress, delete, part, folder, unpack, addVariable, setVariable, deleteVariable, addInput, addOption, renameInput, deleteInput, configuration, passThrough, useVariableStudio or insert.');
    expect(failure([{ folder: { name: 'A', holds: ['F1'], ref: 'a' } }, { add: { type: 'extrude', ref: 'a' } }]).message).toBe('Change 2 gives the ref a, which change 1 gave already.');
    expect(failure([{ add: { type: 'extrude', parameters: { depth: 25 } } }]).message).toMatch(/^Change 1, add\.parameters\.depth: /);
    expect(failure([{ add: { type: 'extrude', ref: 'a' } }, { add: { type: 'extrude', ref: 'a' } }]).message).toBe('Change 2 gives the ref a, which change 1 gave already.');
    expect(failure([{ sketch: { on: { sketchRegions: 's' }, entities: [] } }]).message).toBe('Change 1: a sketch goes on a plane or a face, such as { plane: "top" } or { id: "JHK" }.');
    expect(failure([{ sketch: { on: { plane: 'top' }, entities: [{ line: 'a', from: [0, 0], to: [0, 0] }] } }]).message).toBe('Change 1: line a starts and ends at the same point.');
    expect(failure([{ sketch: { on: { plane: 'top' }, entities: [{ rectangle: 'r', from: [0, 0], to: [0, 10] }] } }]).message).toBe('Change 1: rectangle r has no width or no height.');
    expect(failure([{ sketch: { on: { plane: 'top' }, entities: [{ circle: 'a', center: [0, 0], radius: 1 }, { line: 'a', from: [0, 0], to: [1, 0] }] } }]).message).toBe(
      'Change 1: two sketch entities are named a.',
    );
    expect(failure([{ sketch: { on: { plane: 'top' }, entities: [{ circle: 'cadflow.c1', center: [0, 0], radius: 1 }] } }]).message).toBe('Change 1: cadflow.c1 starts with cadflow., which cadflow keeps for the constraints it names.');
    expect(failure([{ sketch: { on: { plane: 'top' }, entities: [{ circle: 'a', center: [0, 0], radius: 1 }], constraints: [{ horizontal: 'a.start' }] } }]).message).toBe(
      'Change 1: constraint 1 names a.start, which is not in the sketch. Name an entity, or a point such as line.start, arc.end or circle.center.',
    );
  });
});
