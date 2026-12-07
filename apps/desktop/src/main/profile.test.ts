import { describe, expect, it } from 'vitest';
import { join, resolve } from 'node:path';
import { profileDir } from './profile.ts';

describe('profileDir', () => {
  it('is the cadflow folder in app data by default', () => {
    expect(profileDir({}, '/appdata', true)).toBe(join('/appdata', 'cadflow'));
  });

  it("keeps a run from source off the installed app's profile, whose cookies it cannot read", () => {
    expect(profileDir({}, '/appdata', false)).toBe(join('/appdata', 'cadflow-dev'));
  });

  it('uses the test run folder when one is given', () => {
    expect(profileDir({ CADFLOW_PROFILE_DIR: '/tmp/run' }, '/appdata', true)).toBe(resolve('/tmp/run'));
    expect(profileDir({ CADFLOW_PROFILE_DIR: 'run' }, '/appdata', false)).toBe(resolve('run'));
  });
});
