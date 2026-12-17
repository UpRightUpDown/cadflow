import { describe, expect, it } from 'vitest';
import { readTestRun, testRun } from './test-run.ts';

describe('testRun', () => {
  it('takes a GitHub only on this computer', () => {
    expect(testRun.safeParse({ github: 'http://127.0.0.1:4000/' }).success).toBe(true);
    expect(testRun.safeParse({ github: 'http://localhost:9/' }).success).toBe(true);
    expect(testRun.safeParse({ github: 'https://api.github.com/' }).success).toBe(false);
    expect(testRun.safeParse({ github: 'http://127.0.0.1.example.com/' }).success).toBe(false);
  });

  it('refuses a name it does not know, so a mistyped one is not silently ignored', () => {
    expect(testRun.safeParse({ hiden: true }).success).toBe(false);
  });
});

describe('readTestRun', () => {
  it('is nothing for a person who started cadflow', () => {
    expect(readTestRun({})).toEqual({});
  });

  it('reads what a test run asked for', () => {
    expect(readTestRun({ CADFLOW_TEST_RUN: '{ "hidden": true, "theme": "dark" }' })).toEqual({ hidden: true, theme: 'dark' });
  });

  it('stops the run on a value that does not fit, naming the variable', () => {
    expect(() => readTestRun({ CADFLOW_TEST_RUN: 'hidden' })).toThrow('CADFLOW_TEST_RUN is not JSON.');
    expect(() => readTestRun({ CADFLOW_TEST_RUN: '{ "github": "https://api.github.com/" }' })).toThrow(/CADFLOW_TEST_RUN does not fit:[\s\S]*github/);
  });
});
