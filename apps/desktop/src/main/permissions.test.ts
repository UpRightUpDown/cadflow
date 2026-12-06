import { describe, expect, it } from 'vitest';
import { permitted } from './permissions.ts';

describe('permitted', () => {
  it('lets a page go full screen and write to the clipboard', () => {
    expect(permitted('fullscreen')).toBe(true);
    expect(permitted('clipboard-sanitized-write')).toBe(true);
  });

  it('refuses the camera, microphone, location, notifications and other programs', () => {
    for (const permission of ['media', 'geolocation', 'notifications', 'clipboard-read', 'openExternal', 'hid']) {
      expect(permitted(permission)).toBe(false);
    }
  });
});
