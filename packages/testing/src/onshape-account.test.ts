import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { forgetAccount, readAccount, storeAccount } from './onshape-account.ts';

describe.runIf(process.platform === 'win32')('the Onshape test account in Windows Credential Manager', () => {
  it('gives back what was stored, and nothing once forgotten', async () => {
    const target = `cadflow-test/${randomUUID()}`;
    expect(await readAccount(target)).toBeNull();
    await storeAccount({ email: 'someone@example.com', password: 'pä$$ "word\' `x`' }, target);
    try {
      expect(await readAccount(target)).toEqual({ email: 'someone@example.com', password: 'pä$$ "word\' `x`' });
    } finally {
      await forgetAccount(target);
    }
    expect(await readAccount(target)).toBeNull();
  });
});
