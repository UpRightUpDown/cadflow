import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { userFolder } from './user-folder.ts';

describe('userFolder', () => {
  it('is a visible cadflow folder in the home folder by default', () => {
    expect(userFolder({}, '/home/me')).toBe(join('/home/me', 'cadflow'));
  });

  it('uses the folder a run asks for', () => {
    expect(userFolder({ CADFLOW_USER_FOLDER: 'run' }, '/home/me')).toBe(resolve('run'));
  });

  it("never uses the earlier app's folder", () => {
    expect(() => userFolder({ CADFLOW_USER_FOLDER: join('/home/me', '.cadflow') }, '/home/me')).toThrow(/earlier/);
  });
});
