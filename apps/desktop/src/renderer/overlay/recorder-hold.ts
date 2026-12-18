/** The part of a key press the key recorder stops. */
export interface HeldKey {
  preventDefault(): void;
  stopPropagation(): void;
}

/**
 * The key recorder's hold on the keyboard. While it records, it takes every key, so keys run
 * nothing and reach nothing else. Once it has finished, it lets go at once, rather than when React
 * removes its listener after the commit that hides it: an Esc pressed in between belongs to
 * whatever shows the recorder, such as a command's page going back to the list.
 */
export function recorderHold(): { take: (key: HeldKey) => boolean; finish: () => boolean } {
  let done = false;
  return {
    take: (key) => {
      if (done) return false;
      key.preventDefault();
      key.stopPropagation();
      return true;
    },
    // Whether this ended it: a save that resolves after Esc finished it must not finish it again.
    finish: () => !done && (done = true),
  };
}
