import { describe, expect, it } from 'vitest';
import { join, resolve } from 'node:path';
import { profileDir } from './profile.ts';

describe('profileDir', () => {
  it('is the cadflow folder in app data by default', () => {
    expect(profileDir({}, '/appdata')).toBe(join('/appdata', 'cadflow'));
  });

  it('uses the test run folder when one is given', () => {
    expect(profileDir({ CADFLOW_PROFILE_DIR: '/tmp/run' }, '/appdata')).toBe(resolve('/tmp/run'));
    expect(profileDir({ CADFLOW_PROFILE_DIR: 'run' }, '/appdata')).toBe(resolve('run'));
  });
});
