import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineOperation } from '@cadflow/contracts/operation';
import { programsNow } from './on-behalf.ts';
import { afterAnswer, answering, OperationError, Operations } from './operations.ts';

const echo = defineOperation({
  name: 'test.echo',
  description: 'Answer with the text.',
  access: 'read',
  args: z.object({ text: z.string() }),
  result: z.object({ text: z.string() }),
  errors: { 'too-long': 'The text is too long.' },
});

const change = defineOperation({
  name: 'test.change',
  description: 'Change something.',
  access: 'act',
  args: z.object({}),
  result: z.object({}),
  errors: {},
});

const full = { access: 'full', via: 'outside' } as const;

async function failure(promise: Promise<unknown>): Promise<OperationError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof OperationError) return error;
    throw error;
  }
  throw new Error('expected the call to fail');
}

describe('Operations', () => {
  it('runs an operation by name with checked arguments', async () => {
    const operations = new Operations();
    operations.handle(echo, ({ text }) => ({ text }));
    expect(await operations.call('test.echo', { text: 'hi' }, full)).toEqual({ text: 'hi' });
    expect(operations.list().map((d) => d.name)).toEqual(['test.echo']);
  });

  it('refuses an unknown operation', async () => {
    const operations = new Operations();
    expect((await failure(operations.call('nope', {}, full))).code).toBe('unknown-operation');
  });

  it('refuses arguments that do not match, before the handler runs', async () => {
    const operations = new Operations();
    let ran = false;
    operations.handle(echo, ({ text }) => {
      ran = true;
      return { text };
    });
    const error = await failure(operations.call('test.echo', { text: 3 }, full));
    expect(error.code).toBe('invalid-args');
    expect(error.message).toContain('text');
    expect(ran).toBe(false);
    operations.handle(change, () => ({}));
    expect((await failure(operations.call('test.change', null, full))).code).toBe('invalid-args');
    expect(await operations.call('test.change', undefined, full)).toEqual({});
  });

  it('refuses a caller below the level the operation needs', async () => {
    const operations = new Operations();
    let ran = false;
    operations.handle(change, () => {
      ran = true;
      return {};
    });
    expect((await failure(operations.call('test.change', {}, { access: 'read', via: 'outside' }))).code).toBe('not-allowed');
    expect(ran).toBe(false);
    expect(await operations.call('test.change', {}, { access: 'act', via: 'outside' })).toEqual({});
  });

  it("passes on an operation's documented error and hides anything else", async () => {
    const operations = new Operations();
    operations.handle(echo, ({ text }) => {
      if (text === 'long') throw new OperationError('too-long', 'The text is too long.');
      if (text === 'odd') throw new OperationError('undocumented', 'x');
      throw new Error('a bug with /secret/path');
    });
    expect((await failure(operations.call('test.echo', { text: 'long' }, full))).code).toBe('too-long');
    expect((await failure(operations.call('test.echo', { text: 'odd' }, full))).code).toBe('internal');
    const bug = await failure(operations.call('test.echo', { text: 'x' }, full));
    expect(bug.code).toBe('internal');
    expect(bug.message).not.toContain('secret');
  });

  it('refuses an answer that does not match its schema', async () => {
    const operations = new Operations();
    operations.handle(echo, () => ({ text: 1 }) as unknown as { text: string });
    expect((await failure(operations.call('test.echo', { text: 'x' }, full))).code).toBe('internal');
  });

  it('allows one handler per operation', () => {
    const operations = new Operations();
    operations.handle(echo, ({ text }) => ({ text }));
    expect(() => operations.handle(echo, ({ text }) => ({ text }))).toThrow(/already/);
  });
});

describe('afterAnswer', () => {
  it("waits for the running call's answer to go out, through the call's own awaits", async () => {
    let sent = () => {};
    const ran: string[] = [];
    await answering(new Promise<void>((resolve) => (sent = resolve)), async () => {
      await Promise.resolve();
      afterAnswer(() => ran.push('closing'));
    });
    expect(ran).toEqual([]);
    sent();
    await Promise.resolve();
    expect(ran).toEqual(['closing']);
  });

  it('runs at once with no call running', () => {
    const ran: string[] = [];
    afterAnswer(() => ran.push('closing'));
    expect(ran).toEqual(['closing']);
  });
});

describe('Operations for paired programs', () => {
  it("runs a paired program's call on its behalf, and the person's and the control file's on nobody's", async () => {
    const operations = new Operations();
    const seen: (readonly string[])[] = [];
    operations.handle(echo, async ({ text }) => {
      await Promise.resolve();
      seen.push(programsNow());
      return { text };
    });
    await operations.call('test.echo', { text: 'a' }, { access: 'act', via: 'outside', program: 'p1' });
    await operations.call('test.echo', { text: 'b' }, { access: 'full', via: 'outside' });
    await operations.call('test.echo', { text: 'c' }, { access: 'full', via: 'shell' });
    expect(seen).toEqual([['p1'], [], []]);
  });
});
