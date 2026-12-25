import { expect, test } from 'vitest';
import { lookup, search, visibleFrom } from './std.ts';

test('an operation is listed with the keys its map takes', () => {
  const [found] = lookup('opFillet');
  expect(found).toMatchObject({ kind: 'function', module: 'geomOperations.fs' });
  const { fields } = found!.parameters!.find(({ name }) => name === 'definition')!;
  expect(fields).toContainEqual({ name: 'radius', type: 'ValueWithUnits' });
  expect(fields).toContainEqual({ name: 'rho', type: 'number', optional: true });
});

test('a name std does not have finds nothing', () => {
  expect(lookup('constructor')).toEqual([]);
  expect(search('no such words')).toEqual([]);
});

test('a search finds names by words from them and from their doc comments', () => {
  expect(search('opextrude')[0]?.name).toBe('opExtrude');
  expect(search('sketch plane new').map(({ name }) => name)).toContain('newSketchOnPlane');
});

test('importing a file brings the names of the files it passes on', () => {
  expect(visibleFrom('common.fs')).toContain('geomOperations.fs');
});
