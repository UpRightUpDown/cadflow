import { describe, expect, it } from 'vitest';
import { onshapeNameIn, isToolkitFile } from './onshape-names.ts';

describe('onshapeNameIn', () => {
  it('finds names internal to Onshape', () => {
    expect(onshapeNameIn('webpackChunkNewton')).toBe('webpackChunkNewton');
    expect(onshapeNameIn('btTs')).toBe('btTs');
    expect(onshapeNameIn('window.btTs.selectionMgr')).toBe('btTs');
    expect(onshapeNameIn('BTMessageConnection')).toBe('BTMessageConnection');
    expect(onshapeNameIn('GBTUiCommit')).toBe('GBTUiCommit');
    expect(onshapeNameIn('bt.model.main')).toBe('bt.model.main');
  });

  it('leaves ordinary words alone', () => {
    expect(onshapeNameIn('button')).toBeNull();
    expect(onshapeNameIn('BT')).toBeNull();
    expect(onshapeNameIn('subtTotal')).toBeNull();
    expect(onshapeNameIn('Part Studio')).toBeNull();
  });
});

describe('isToolkitFile', () => {
  it('knows the toolkit from everything else', () => {
    expect(isToolkitFile('/repo/packages/toolkit/src/page.ts')).toBe(true);
    expect(isToolkitFile('C:\\repo\\packages\\toolkit\\src\\page.ts')).toBe(true);
    expect(isToolkitFile('/repo/packages/runtime/src/page.ts')).toBe(false);
  });
});
