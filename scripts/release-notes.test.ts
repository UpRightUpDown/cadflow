import { describe, expect, it } from 'vitest';
import { releaseNotes } from './release-notes.ts';

const changes = '# Api changes\n\nIntro.\n\n## Unreleased\n\n- Next.\n\n## 0.2.0\n\n- New: acme.\n- Changed: a thing.\n\n## 0.1.0\n\n- First.\n';

describe('releaseNotes', () => {
  it("gives the version's api changes", () => {
    expect(releaseNotes(changes, '0.2.0')).toBe('## Api changes\n\n- New: acme.\n- Changed: a thing.\n');
  });

  it('refuses a version the list has no section for, saying what to do', () => {
    expect(() => releaseNotes(changes, '0.3.0')).toThrow(/docs\/api\/changes\.md has no section for 0\.3\.0\. Rename Unreleased to 0\.3\.0/);
  });
});
