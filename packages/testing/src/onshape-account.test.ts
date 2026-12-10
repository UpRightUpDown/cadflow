import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { forgetAccount, readAccount, storeAccount } from './onshape-account.ts';

describe.runIf(process.platform === 'win32')('the Onshape test account in Windows Credential Manager', () => {
  // Each call starts PowerShell, so the test makes as few as it can.
  it('gives back what was stored', async () => {
    const target = `cadflow-test/${randomUUID()}`;
    await storeAccount({ email: 'someone@example.com', password: 'pä$$ "word\' `x`' }, target);
    try {
      expect(await readAccount(target)).toEqual({ email: 'someone@example.com', password: 'pä$$ "word\' `x`' });
    } finally {
      await forgetAccount(target);
    }
  });
});
