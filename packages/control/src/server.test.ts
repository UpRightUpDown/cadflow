import { mkdtempSync, existsSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { z } from 'zod';
import { controlFile } from '@cadflow/contracts/control';
import { defineOperation } from '@cadflow/contracts/operation';
import { OperationError, Operations } from '@cadflow/runtime/operations';
import { ControlClient, ControlError } from './client.ts';
import { startControlServer, type ControlServer } from './server.ts';

const echo = defineOperation({
  name: 'test.echo',
  description: 'Answer with the text.',
  access: 'read',
  args: z.object({ text: z.string() }),
  result: z.object({ text: z.string() }),
  errors: { 'too-long': 'The text is too long.' },
});

const slow = defineOperation({ ...echo, name: 'test.slow', description: 'Answer with the text once the test says so.' });

const running: Array<ControlServer | ControlClient> = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((r) => r.close()));
});

async function start() {
  const userFolder = mkdtempSync(join(tmpdir(), 'cadflow-control-'));
  const operations = new Operations();
  operations.handle(echo, ({ text }) => {
    if (text.length > 10) throw new OperationError('too-long', 'The text is too long.');
    return { text };
  });
  const lines: string[] = [];
  const server = await startControlServer({
    operations,
    userFolder,
    log: (_level, message) => lines.push(message),
  });
  running.push(server);
  const file = controlFile.parse(JSON.parse(readFileSync(join(userFolder, 'control.json'), 'utf8')));
  return { server, userFolder, file, lines, operations };
}

// Opens a raw WebSocket and answers with the HTTP status the upgrade got, or 101 if it opened.
function upgradeStatus(port: number, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc`, { headers });
    socket.on('open', () => {
      socket.close();
      resolve(101);
    });
    socket.on('unexpected-response', (_request, response) => resolve(response.statusCode ?? 0));
    socket.on('error', () => resolve(0));
  });
}

function mcpClient(port: number, token?: string) {
  return {
    client: new Client({ name: 'test', version: '0' }),
    transport: new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: token ? { headers: { Authorization: `Bearer ${token}` } } : {},
    }),
  };
}

describe('the control server', () => {
  it('listens on 127.0.0.1 only and leaves its port and token for the owner', async () => {
    const { server, file } = await start();
    expect(server.address).toBe('127.0.0.1');
    expect(file.port).toBe(server.port);
    expect(file.token).toMatch(/^[\w-]{43}$/);
  });

  it.skipIf(process.platform === 'win32')('makes the control file readable by its owner only', async () => {
    const { userFolder } = await start();
    expect(statSync(join(userFolder, 'control.json')).mode & 0o777).toBe(0o600);
  });

  it('runs operations for a client that holds the token', async () => {
    const { userFolder } = await start();
    const client = await ControlClient.connect(userFolder);
    running.push(client);
    expect(await client.call(echo, { text: 'hi' })).toEqual({ text: 'hi' });
  });

  it('refuses a connection without the token, with a wrong one, or from a web page', async () => {
    const { file, lines } = await start();
    expect(await upgradeStatus(file.port, {})).toBe(401);
    expect(await upgradeStatus(file.port, { Authorization: `Bearer ${file.token.slice(1)}x` })).toBe(401);
    expect(await upgradeStatus(file.port, { Authorization: `Bearer ${file.token}`, Origin: 'https://evil.example' })).toBe(
      403,
    );
    expect(await upgradeStatus(file.port, { Authorization: `Bearer ${file.token}` })).toBe(101);
    expect(lines.join('\n')).not.toContain(file.token);
  });

  it('answers each kind of failure with its JSON-RPC code and cadflow error', async () => {
    const { userFolder } = await start();
    const client = await ControlClient.connect(userFolder);
    running.push(client);
    const failure = (name: string, args: unknown) =>
      client.callByName(name, args).then(
        () => null,
        (error: unknown) => (error instanceof ControlError ? [error.rpcCode, error.code] : error),
      );
    expect(await failure('test.echo', { text: 3 })).toEqual([-32602, 'invalid-args']);
    expect(await failure('nope', {})).toEqual([-32601, 'unknown-operation']);
    expect(await failure('test.echo', { text: 'far too long' })).toEqual([-32000, 'too-long']);
    expect(await failure('test.echo', [])).toEqual([-32602, 'invalid-args']);
  });

  it('answers a message that is not JSON with a parse error', async () => {
    const { file } = await start();
    const socket = new WebSocket(`ws://127.0.0.1:${file.port}/rpc`, { headers: { Authorization: `Bearer ${file.token}` } });
    const reply = await new Promise<string>((resolve) => {
      socket.on('open', () => socket.send('{not json'));
      socket.on('message', (data) => resolve(String(data)));
    });
    socket.close();
    expect(JSON.parse(reply)).toMatchObject({ id: null, error: { code: -32700 } });
  });

  it('serves the same operations as MCP tools behind the same token', async () => {
    const { file } = await start();
    const { client, transport } = mcpClient(file.port, file.token);
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(['test.echo']);
    expect(tools[0]?.inputSchema).toMatchObject({ type: 'object', properties: { text: { type: 'string' } } });
    const answer = await client.callTool({ name: 'test.echo', arguments: { text: 'hi' } });
    expect(answer.structuredContent).toEqual({ text: 'hi' });
    const failed = await client.callTool({ name: 'test.echo', arguments: { text: 'far too long' } });
    expect(failed.isError).toBe(true);
    await client.close();

    const anonymous = mcpClient(file.port);
    await expect(anonymous.client.connect(anonymous.transport)).rejects.toMatchObject({ code: 401 });
  });

  it('leaves a user folder to the cadflow already serving it', async () => {
    const { userFolder, file } = await start();
    await expect(startControlServer({ operations: new Operations(), userFolder, log: () => {} })).rejects.toThrow(
      /already/,
    );
    expect(controlFile.parse(JSON.parse(readFileSync(join(userFolder, 'control.json'), 'utf8')))).toEqual(file);
  });

  it('answers a call still running before it closes, as app.quit does', async () => {
    const { server, userFolder, operations } = await start();
    let finish: ((answer: { text: string }) => void) | undefined;
    const reply = new Promise<{ text: string }>((done) => (finish = done));
    const started = new Promise<void>((resolve) => {
      operations.handle(slow, () => (resolve(), reply));
    });
    const client = await ControlClient.connect(userFolder);
    const answer = client.call(slow, { text: 'bye' });
    await started;
    const closing = server.close();
    finish?.({ text: 'bye' });
    expect(await answer).toEqual({ text: 'bye' });
    await closing;
  });

  it('answers a call that starts closing it, over JSON-RPC and MCP', async () => {
    const closing = async () => {
      const started = await start();
      started.operations.handle(slow, ({ text }) => (void started.server.close(), { text }));
      return started;
    };
    const { userFolder } = await closing();
    const client = await ControlClient.connect(userFolder);
    expect(await client.call(slow, { text: 'rpc' })).toEqual({ text: 'rpc' });
    const { file } = await closing();
    const { client: mcp, transport } = mcpClient(file.port, file.token);
    await mcp.connect(transport);
    expect((await mcp.callTool({ name: 'test.slow', arguments: { text: 'mcp' } })).structuredContent).toEqual({ text: 'mcp' });
  });

  it('removes the control file when it closes', async () => {
    const { server, userFolder } = await start();
    await server.close();
    expect(existsSync(join(userFolder, 'control.json'))).toBe(false);
  });
});
