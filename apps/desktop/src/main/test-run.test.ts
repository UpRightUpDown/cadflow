import { describe, expect, it } from 'vitest';
import { readTestRun } from './test-run.ts';

describe('readTestRun', () => {
  it('is nothing for a person who started cadflow', () => {
    expect(readTestRun({})).toEqual({});
  });

  it('reads what a test run asked for', () => {
    expect(readTestRun({ CADFLOW_TEST_RUN: '{ "hidden": true, "picks": ["/tmp/a.txt"] }' })).toEqual({ hidden: true, picks: ['/tmp/a.txt'] });
  });

  it('stops the run on a value that does not fit, naming the variable', () => {
    expect(() => readTestRun({ CADFLOW_TEST_RUN: 'hidden' })).toThrow('CADFLOW_TEST_RUN is not JSON.');
    expect(() => readTestRun({ CADFLOW_TEST_RUN: '{ "github": "https://api.github.com/" }' })).toThrow(/CADFLOW_TEST_RUN does not fit:[\s\S]*github/);
  });
});
