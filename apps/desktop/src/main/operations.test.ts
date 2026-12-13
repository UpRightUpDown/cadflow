import { describe, expect, it, vi } from 'vitest';
import { Operations } from '@cadflow/runtime/operations';
import { registerBrowserOperations } from './operations.ts';

vi.mock('electron', () => ({ nativeImage: {} }));

// Whatever else the operations reach for while they register, which this test does not use.
const anything: unknown = new Proxy(() => anything, { get: (_target, key) => (key === 'then' ? undefined : anything) });

describe('window.screenshot', () => {
  it('shows no outside program the window while a GitHub sign-in code is on it', async () => {
    const operations = new Operations();
    const gh = { state: { cli: 'signed-out', code: '4A98-51BF' as string | null } };
    const shell = () => {
      throw new Error('took the picture');
    };
    registerBrowserOperations(operations, new Proxy({ shell, gh }, { get: (known, key) => (key in known ? known[key as keyof typeof known] : anything) }) as unknown as Parameters<typeof registerBrowserOperations>[1]);
    // The code signs gh in for the whole computer, as whoever enters it first.
    await expect(operations.call('window.screenshot', {}, { access: 'full', via: 'outside' })).rejects.toMatchObject({ code: 'code-on-screen' });
    gh.state = { cli: 'signed-out', code: null };
    await expect(operations.call('window.screenshot', {}, { access: 'full', via: 'outside' })).rejects.toMatchObject({ code: 'internal' });
  });

  it('keeps a picture from an outside program when the code showed while it was taken', async () => {
    const operations = new Operations();
    const gh = { state: { cli: 'signed-out', code: null as string | null } };
    const window = { isMinimized: () => false };
    const capture = async () => {
      gh.state = { cli: 'signed-out', code: '4A98-51BF' };
      throw new Error('drawn with the code on it');
    };
    registerBrowserOperations(operations, new Proxy({ shell: () => ({ window, capture }), gh }, { get: (known, key) => (key in known ? known[key as keyof typeof known] : anything) }) as unknown as Parameters<typeof registerBrowserOperations>[1]);
    await expect(operations.call('window.screenshot', {}, { access: 'full', via: 'outside' })).rejects.toMatchObject({ code: 'code-on-screen' });
  });
});
