import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface TestSite {
  /** Such as http://127.0.0.1:52011 */
  origin: string;
  /** Settles when the site is next asked for this path. */
  requested(path: string): Promise<IncomingMessage>;
  close(): Promise<void>;
}

type Page = (request: IncomingMessage, response: ServerResponse) => void;

/**
 * A small web site on this computer for scenarios: plain pages that need no sign-in, so a
 * scenario can open popups and set cookies without touching a real site. It is not a stand-in
 * for Onshape. A path with no page goes to `fallback`, if given.
 */
export async function serveSite(pages: Record<string, Page>, fallback?: Page): Promise<TestSite> {
  const waiting = new Map<string, ((request: IncomingMessage) => void)[]>();
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    for (const resolve of waiting.get(path) ?? []) resolve(request);
    waiting.delete(path);
    const page = pages[path];
    if (page) page(request, response);
    else if (fallback) fallback(request, response);
    else response.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    requested: (path) => new Promise((resolve) => waiting.set(path, [...(waiting.get(path) ?? []), resolve])),
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

export function html(title: string, body = '', headers: Record<string, string | string[]> = {}): Page {
  return (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...headers });
    response.end(`<!doctype html><title>${title}</title><body style="font: 16px system-ui; padding: 24px">${body}</body>`);
  };
}
