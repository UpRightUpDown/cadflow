import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';

/**
 * Stands in for the person's own browser: `test: { browser: standIn.address }` has cadflow hand it
 * each address it would open there, and `visit` does what the person would with it. The run closes it.
 */
export async function browserStandIn(visit: (address: URL) => unknown): Promise<{ address: string; close: () => void }> {
  const server = createServer((request, response) => {
    const open = async () => {
      const address = new URL(await text(request));
      // The browser has opened: what the person does there takes its own time.
      response.end();
      await visit(address);
    };
    open().catch((error: unknown) => {
      // The run goes on to its own end, and closes what it opened.
      console.error('The stand-in browser could not visit the page:', error);
      if (!response.writableEnded) response.writeHead(400).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, close: () => server.close() };
}

/** Goes back to cadflow from a sign-in page, as a site does once the person has answered: with a code, or an error. */
export function answerSignIn(asked: URL, answer: { code: string } | { error: string }): Promise<Response> {
  const back = new URL(asked.searchParams.get('redirect_uri')!);
  back.search = new URLSearchParams({ ...answer, state: asked.searchParams.get('state')! }).toString();
  return fetch(back);
}
