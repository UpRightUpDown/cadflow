import { describe, expect, it } from 'vitest';
import { join, resolve } from 'node:path';
import { profileDir } from './profile.ts';

describe('profileDir', () => {
  it('keeps its own folder, apart from the earlier app', () => {
    expect(profileDir({}, '/appdata')).toBe(join('/appdata', 'cadflow-desktop'));
  });

  it('uses the test run folder when one is given', () => {
    expect(profileDir({ CADFLOW_PROFILE_DIR: '/tmp/run' }, '/appdata')).toBe(resolve('/tmp/run'));
    expect(profileDir({ CADFLOW_PROFILE_DIR: 'run' }, '/appdata')).toBe(resolve('run'));
  });

  it("never uses the earlier app's profile", () => {
    expect(() => profileDir({ CADFLOW_PROFILE_DIR: join('/appdata', 'cadflow') }, '/appdata')).toThrow(/earlier/);
  });
});
