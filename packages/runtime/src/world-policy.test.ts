import { describe, expect, it } from 'vitest';
import { worldPolicy } from './world-policy.ts';

describe('worldPolicy', () => {
  it('allows only data: and blob: pictures when a package asks for nothing', () => {
    expect(worldPolicy({ network: [], onshape: false })).toBe("default-src 'none'; img-src data: blob:; media-src blob:");
  });

  it('lets page code reach the sites it names, by https and wss only', () => {
    expect(worldPolicy({ network: ['api.acme.example'], onshape: false })).toBe(
      "default-src 'none'; img-src data: blob: https://api.acme.example; media-src blob: https://api.acme.example; connect-src https://api.acme.example wss://api.acme.example; frame-src https://api.acme.example",
    );
  });

  it("reaches Onshape's own site as 'self', and any site for *", () => {
    expect(worldPolicy({ network: [], onshape: true })).toBe("default-src 'none'; img-src data: blob: 'self'; media-src blob: 'self'; connect-src 'self'; frame-src 'self'");
    expect(worldPolicy({ network: ['*'], onshape: false })).toBe("default-src 'none'; img-src data: blob: https:; media-src blob: https:; connect-src https: wss:; frame-src https:");
  });
});
