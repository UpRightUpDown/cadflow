import { describe, expect, it } from 'vitest';
import { inWorkspace, parseAddress } from './scratch-branch.ts';

const tab = 'https://cad.onshape.com/documents/f2d3d0f303d330859f0ff13a/w/234e1638ba808d3022140f7e/e/04bd8b1e74a451b08f09d0b5';

describe('a run’s addresses', () => {
  it('are the scratch document’s tabs in the run’s own workspace', () => {
    expect(inWorkspace(tab, 'c764c15274b13283bd6f21db')).toBe('https://cad.onshape.com/documents/f2d3d0f303d330859f0ff13a/w/c764c15274b13283bd6f21db/e/04bd8b1e74a451b08f09d0b5');
  });

  it('come only from the address of a tab in a workspace', () => {
    expect(() => parseAddress(tab.replace('/w/', '/v/'))).toThrow(/address of a tab in a workspace/);
    expect(() => parseAddress('https://evil.example/documents/f2d3d0f303d330859f0ff13a/w/234e1638ba808d3022140f7e/e/04bd8b1e74a451b08f09d0b5')).toThrow(/address of a tab in a workspace/);
  });
});
