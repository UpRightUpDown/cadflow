import { describe, expect, it } from 'vitest';
import type { CommandDescription } from '@cadflow/contracts/shell';
import { argsOf, exampleCall, fieldsOf, givenProblems, problemsByField, startingEntries } from './args-form.ts';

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

  it('leaves out an empty box and a switch at its default, so cadflow fills the default', () => {
    const fields = fieldsOf(short) ?? [];
    expect(argsOf(fields, { ...startingEntries(fields), lengths: '0.31, 0.5,1.9, 2', under: ' ' })).toEqual({ lengths: [0.31, 0.5, 1.9, 2] });
    expect(argsOf(fields, { ...startingEntries(fields), lengths: '1', strict: false })).toEqual({ lengths: [1], strict: false });
  });

  it('asks a yes or no with no default as a choice, so it can be left out', () => {
    const fields = fieldsOf(command({ type: 'object', properties: { flip: { type: 'boolean' } } })) ?? [];
    expect(fields.map((f) => f.kind)).toEqual(['choice']);
    expect(startingEntries(fields)).toEqual({});
    expect([argsOf(fields, {}), argsOf(fields, { flip: 'true' }), argsOf(fields, { flip: 'false' })]).toEqual([{}, { flip: true }, { flip: false }]);
  });

  it("places only a refusal of what was given beside the boxes, not a bad answer's fields", () => {
    const fields = [{ path: 'lengths', message: 'Invalid input' }];
    expect(givenProblems({ code: 'invalid-args', fields })).toBe(fields);
    expect(givenProblems({ code: 'invalid-result', fields })).toEqual([]);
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

  it('makes an example call from the types alone, giving only what has no default, and none for a command only the person runs', () => {
    expect(exampleCall(short, 'linux')).toBe(`cadflow call commands.run '{"id":"acme.typed.short","args":{"lengths":[0]}}'`);
    expect(exampleCall(command(undefined), 'linux')).toBe(`cadflow call commands.run '{"id":"acme.typed.short"}'`);
    expect(exampleCall(command({ type: 'object', properties: { unit: { type: 'string', enum: ['mm', 'in'] } }, required: ['unit'] }), 'linux')).toBe(
      `cadflow call commands.run '{"id":"acme.typed.short","args":{"unit":"mm"}}'`,
    );
    // A package's text that a shell would run, in PowerShell or cmd, never reaches the example.
    for (const sneaky of ["x'; Start-Process calc; '", '" & calc & "']) {
      const example = exampleCall(command({ type: 'object', properties: { note: { type: 'string', enum: [sneaky] } }, required: ['note'] }), 'linux');
      expect(example).toBe(`cadflow call commands.run '{"id":"acme.typed.short","args":{"note":"text"}}'`);
    }
    expect(exampleCall({ ...short, person: true }, 'linux')).toBeNull();
    // PowerShell keeps the double quotes it hands cadflow.cmd only when they are escaped.
    expect(exampleCall(short, 'win32')).toBe(`cadflow call commands.run '{\\"id\\":\\"acme.typed.short\\",\\"args\\":{\\"lengths\\":[0]}}'`);
  });
});
