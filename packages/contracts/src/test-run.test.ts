import { describe, expect, it } from 'vitest';
import { testRun } from './test-run.ts';

describe('testRun', () => {
  it('takes a GitHub and an update feed only on this computer', () => {
    expect(testRun.safeParse({ github: 'http://127.0.0.1:4000/', updateFeed: 'http://localhost:9/' }).success).toBe(true);
    expect(testRun.safeParse({ github: 'https://api.github.com/' }).success).toBe(false);
    expect(testRun.safeParse({ updateFeed: 'http://127.0.0.1.example.com/' }).success).toBe(false);
  });

  it('refuses a name it does not know, so a mistyped one is not silently ignored', () => {
    expect(testRun.safeParse({ hiden: true }).success).toBe(false);
  });
});
