import { describe, expect, it } from 'vitest';
import { ghPrograms } from './gh.ts';

const home = '/home/ada';

describe('which GitHub CLI a run uses', () => {
  it("uses the person's GitHub CLI on their own user folder", () => {
    expect(ghPrograms({}, home, 'win32')).toEqual(['gh']);
    expect(ghPrograms({}, home, 'darwin')).toEqual(['gh', '/opt/homebrew/bin/gh', '/usr/local/bin/gh']);
  });

  it("leaves the person's GitHub sign-in alone on a test run", () => {
    expect(ghPrograms({ CADFLOW_USER_FOLDER: '/tmp/test-run' }, home, 'win32')).toBeNull();
    expect(ghPrograms({ CADFLOW_PROFILE_DIR: '/tmp/profile' }, home, 'win32')).toBeNull();
    expect(ghPrograms({ CADFLOW_GITHUB: 'http://127.0.0.1:4000' }, home, 'win32')).toBeNull();
  });

  it('uses the GitHub CLI a run names', () => {
    expect(ghPrograms({ CADFLOW_USER_FOLDER: '/tmp/test-run', CADFLOW_GH: '/tmp/fake-gh' }, home, 'win32')).toEqual(['/tmp/fake-gh']);
  });
});
