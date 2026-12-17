import { describe, expect, it } from 'vitest';
import type { CommandDescription } from '@cadflow/contracts/shell';
import { argsOf, fieldsOf, problemsByField, startingEntries } from './args-form.ts';

const command = (args: CommandDescription['args'], defaults?: CommandDescription['defaults']): CommandDescription => ({
  id: 'acme.typed.short',
  title: 'Find short edges',
  keys: [],
  available: true,
  access: 'act',
  person: false,
  chained: true,
  ...(args ? { args } : {}),
  ...(defaults ? { defaults } : {}),
});

const short = command(
  {
    type: 'object',
    properties: {
      lengths: { type: 'array', items: { type: 'number' } },
      under: { type: 'number' },
      strict: { type: 'boolean' },
      units: { type: 'string', enum: ['mm', 'in'] },
      shape: { type: 'object', properties: { r: { type: 'number' } } },
    },
    required: ['lengths', 'under'],
  },
  { under: 2, strict: true },
);

describe('the arguments form', () => {
  it('asks for each argument with the simplest box that holds its type, and nothing for an untyped command', () => {
    expect(fieldsOf(short)?.map((f) => [f.name, f.kind, f.required, f.fallback])).toEqual([
      ['lengths', 'list', true, undefined],
      ['under', 'number', false, 2],
      ['strict', 'switch', false, true],
      ['units', 'choice', false, undefined],
      ['shape', 'json', false, undefined],
    ]);
    expect(fieldsOf(command(undefined))).toBeNull();
  });

  it('leaves an empty box out so cadflow fills its default, and starts a switch at its default', () => {
    const fields = fieldsOf(short) ?? [];
    expect(argsOf(fields, { ...startingEntries(fields), lengths: '0.31, 0.5,1.9, 2', under: ' ' })).toEqual({ lengths: [0.31, 0.5, 1.9, 2], strict: true });
  });

  it('sends what does not parse as typed, so cadflow is the one that refuses it', () => {
    const fields = fieldsOf(short) ?? [];
    expect(argsOf(fields, { lengths: '1, x', under: 'two', shape: '{"r": 1' })).toEqual({ lengths: [1, 'x'], under: 'two', shape: '{"r": 1' });
  });

  it("puts cadflow's word on each field under that field", () => {
    const fields = fieldsOf(short) ?? [];
    const problems = problemsByField(fields, [
      { path: 'lengths.1', message: 'Expected number' },
      { path: 'under', message: 'Expected number' },
      { path: '', message: 'Unrecognized key: extra' },
      { path: 'extra', message: 'Not allowed' },
    ]);
    expect(Object.fromEntries(problems)).toEqual({ lengths: ['Item 2: Expected number'], under: ['Expected number'] });
  });
});
