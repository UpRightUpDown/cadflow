import { describe, expect, it } from 'vitest';
import { onshapeNameIn } from './onshape-names.ts';

describe('onshapeNameIn', () => {
  it('finds names internal to Onshape', () => {
    expect(onshapeNameIn('webpackChunkNewton')).toBe('webpackChunkNewton');
    expect(onshapeNameIn('btTs')).toBe('btTs');
    expect(onshapeNameIn('window.btTs.selectionMgr')).toBe('btTs');
    expect(onshapeNameIn('BTMessageConnection')).toBe('BTMessageConnection');
    expect(onshapeNameIn('GBTUiCommit')).toBe('GBTUiCommit');
    expect(onshapeNameIn('bt.model.main')).toBe('bt.model.main');
    expect(onshapeNameIn('CustomKeyboardShortcutsService')).toBe('CustomKeyboardShortcutsService');
    expect(onshapeNameIn("injector.get('StateService')")).toBe('StateService');
    expect(onshapeNameIn('window.btTs?.injector?.DocumentPropertyService')).toBe('btTs');
    expect(onshapeNameIn('UserNotificationsService')).toBe('UserNotificationsService');
    expect(onshapeNameIn('window.angular.element(node).scope()')).toBe('angular');
    expect(onshapeNameIn('getXeApplication')).toBe('getXeApplication');
  });

  it('leaves ordinary words alone', () => {
    expect(onshapeNameIn('button')).toBeNull();
    expect(onshapeNameIn('BT')).toBeNull();
    expect(onshapeNameIn('subtTotal')).toBeNull();
    expect(onshapeNameIn('Part Studio')).toBeNull();
    expect(onshapeNameIn('Service')).toBeNull();
    expect(onshapeNameIn('serviceWorker')).toBeNull();
  });
});
