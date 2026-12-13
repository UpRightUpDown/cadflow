// Checked by tsc with the api's types: fetch answers bytes only when `as` must be base64, and
// either kind when it may be.
import type { FetchAnswer, FetchBytes, FetchOptions, Network } from './cadflow.d.ts';

declare const net: Network;
declare const either: 'text' | 'base64';
declare const loose: FetchOptions;
type Is<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

export async function answers(): Promise<[boolean, boolean, boolean, boolean, boolean, boolean]> {
  const plain = await net.fetch('https://example.com/');
  const posted = await net.fetch('https://example.com/', { method: 'POST', body: 'x' });
  const text = await net.fetch('https://example.com/', { as: 'text' });
  const bytes = await net.fetch('https://example.com/', { as: 'base64', method: 'POST', body: 'AA==' });
  const chosen = await net.fetch('https://example.com/', { as: either });
  const passed = await net.fetch('https://example.com/', loose);
  const checks: [Is<typeof plain, FetchAnswer>, Is<typeof posted, FetchAnswer>, Is<typeof text, FetchAnswer>, Is<typeof bytes, FetchBytes>, Is<typeof chosen, FetchAnswer | FetchBytes>, Is<typeof passed, FetchAnswer | FetchBytes>] = [true, true, true, true, true, true];
  return checks;
}
