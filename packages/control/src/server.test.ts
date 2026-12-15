import { mkdtempSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { z } from 'zod';
import { controlFile } from '@cadflow/contracts/control';
import { defineOperation } from '@cadflow/contracts/operation';
import { functionsCall } from '@cadflow/contracts/package';
import { OperationError, Operations } from '@cadflow/runtime/operations';
import { askToPair, ControlClient, ControlError } from './client.ts';
import { Programs } from './programs.ts';
import { startControlServer, type ControlServer } from './server.ts';

const echo = defineOperation({
  name: 'test.echo',
  description: 'Answer with the text.',
  access: 'read',
  args: z.object({ text: z.string() }),
  result: z.object({ text: z.string() }),
  errors: { 'too-long': 'The text is too long.' },
});

const shout = defineOperation({ ...echo, name: 'test.shout', description: 'Answer with the text, as an act.', access: 'act' });

const slow = defineOperation({ ...echo, name: 'test.slow', description: 'Answer with the text once the test says so.' });

const running: Array<ControlServer | ControlClient> = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((r) => r.close()));
});

async function start(functions?: Parameters<typeof startControlServer>[0]['functions']) {
  const userFolder = mkdtempSync(join(tmpdir(), 'cadflow-control-'));
  const operations = new Operations();
  operations.handle(echo, ({ text }) => {
    if (text.length > 10) throw new OperationError('too-long', 'The text is too long.');
    return { text };
  });
  operations.handle(shout, ({ text }) => ({ text }));
  const lines: string[] = [];
  const programs = new Programs(userFolder);
  const server = await startControlServer({
    operations,
    userFolder,
    programs,
    ...(functions ? { functions } : {}),
    log: (_level, message) => lines.push(message),
  });
  running.push(server);
  const file = controlFile.parse(JSON.parse(readFileSync(join(userFolder, 'control.json'), 'utf8')));
  return { server, userFolder, file, lines, operations, programs };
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

// Asks to pair over /pair and approves it as the person would, at the access given.
async function paired(started: Awaited<ReturnType<typeof start>>, access: 'read' | 'act' | 'full', give = access) {
  const asked = new Promise<void>((resolve) => {
    const stop = started.programs.subscribe(() => started.programs.waiting && (stop(), resolve()));
  });
  const answer = askToPair(started.file.port, { name: 'Test program', access });
  await asked;
  const program = started.programs.approve(give);
  const given = await answer;
  if (!given.approved) throw new Error(given.reason);
  return { program, token: given.token };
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
    expect(tools.map((t) => t.name)).toEqual(['test.echo', 'test.shout']);
    expect(tools[0]?.inputSchema).toMatchObject({ type: 'object', properties: { text: { type: 'string' } } });
    const answer = await client.callTool({ name: 'test.echo', arguments: { text: 'hi' } });
    expect(answer.structuredContent).toEqual({ text: 'hi' });
    const failed = await client.callTool({ name: 'test.echo', arguments: { text: 'far too long' } });
    expect(failed.isError).toBe(true);
    await client.close();

    const anonymous = mcpClient(file.port);
    await expect(anonymous.client.connect(anonymous.transport)).rejects.toMatchObject({ code: 401 });
  });

  it("offers each package function the person allowed as a tool of its own, to programs that may call functions", async () => {
    const offered = [
      {
        id: 'acme.views.count',
        description: 'Counts the features.',
        args: { type: 'object' as const, properties: { failing: { type: 'boolean' as const } } },
        errors: { 'wrong-place': 'The tab on screen is not a Part Studio.' },
      },
    ];
    const started = await start(() => offered);
    const calls: unknown[] = [];
    started.operations.handle(functionsCall, (args) => {
      calls.push(args);
      return args.args?.failing ? { error: { code: 'wrong-place', message: 'Not a Part Studio.' } } : { result: { features: 3 } };
    });
    const { client, transport } = mcpClient(started.file.port, started.file.token);
    await client.connect(transport);
    const tool = (await client.listTools()).tools.find((t) => t.name === 'acme.views.count');
    expect(tool?.description).toBe('Counts the features.\nErrors:\nwrong-place: The tab on screen is not a Part Studio.');
    expect(tool?.inputSchema).toEqual({ type: 'object', properties: { failing: { type: 'boolean' } } });
    const answer = await client.callTool({ name: 'acme.views.count', arguments: {} });
    expect(answer.content).toEqual([{ type: 'text', text: '{"features":3}' }]);
    expect(calls).toEqual([{ id: 'acme.views.count', args: {} }]);
    const failed = await client.callTool({ name: 'acme.views.count', arguments: { failing: true } });
    expect(failed).toMatchObject({ isError: true, content: [{ type: 'text', text: 'wrong-place: Not a Part Studio.' }] });
    // The person stopped it: the tool is gone and calling it fails.
    offered.pop();
    expect((await client.listTools()).tools.map((t) => t.name)).not.toContain('acme.views.count');
    expect((await client.callTool({ name: 'acme.views.count', arguments: {} })).isError).toBe(true);
    await client.close();

    // A program paired to read cannot call functions, so it is offered none.
    offered.push({ id: 'acme.views.view', description: 'The view.', errors: {} } as never);
    const { token } = await paired(started, 'read');
    const reader = mcpClient(started.file.port, token);
    await reader.client.connect(reader.transport);
    expect((await reader.client.listTools()).tools.map((t) => t.name)).not.toContain('acme.views.view');
    expect((await reader.client.callTool({ name: 'acme.views.view', arguments: {} })).isError).toBe(true);
    await reader.client.close();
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

  describe('pairing', () => {
    it('gives a program the person approves its own token, at the access they chose', async () => {
      const started = await start();
      const { token, program } = await paired(started, 'act', 'read');
      expect(program.access).toBe('read');
      expect(token).not.toBe(started.file.token);
      const client = await ControlClient.connectTo({ port: started.file.port, token });
      running.push(client);
      expect(await client.call(echo, { text: 'hi' })).toEqual({ text: 'hi' });
      await expect(client.call(shout, { text: 'hi' })).rejects.toMatchObject({ code: 'not-allowed' });
      expect(started.programs.list()[0]?.lastActed).not.toBeNull();
      expect(started.lines.join('\n')).not.toContain(token);
    });

    it('holds a paired program to its access over MCP too', async () => {
      const started = await start();
      const { token } = await paired(started, 'read');
      const { client, transport } = mcpClient(started.file.port, token);
      await client.connect(transport);
      // It is offered only the tools it may run.
      expect((await client.listTools()).tools.map((t) => t.name)).toEqual(['test.echo']);
      expect((await client.callTool({ name: 'test.echo', arguments: { text: 'hi' } })).structuredContent).toEqual({ text: 'hi' });
      expect((await client.callTool({ name: 'test.shout', arguments: { text: 'hi' } })).isError).toBe(true);
      await client.close();
    });

    it('closes a revoked program out at once', async () => {
      const started = await start();
      const { token, program } = await paired(started, 'read');
      const client = await ControlClient.connectTo({ port: started.file.port, token });
      started.programs.revoke(program.id);
      await client.closed;
      expect(await upgradeStatus(started.file.port, { Authorization: `Bearer ${token}` })).toBe(401);
    });

    it('closes a program out once programs.json lowers its access or swaps its token', async () => {
      const started = await start();
      const file = join(started.userFolder, 'programs.json');
      const lowered = await paired(started, 'full');
      const swapped = await paired(started, 'read');
      const clients = await Promise.all([lowered, swapped].map(({ token }) => ControlClient.connectTo({ port: started.file.port, token })));
      running.push(...clients);
      const saved = JSON.parse(readFileSync(file, 'utf8')) as { programs: { access: string; digest: string }[] };
      saved.programs[0]!.access = 'read';
      saved.programs[1]!.digest = 'f'.repeat(64);
      writeFileSync(file, JSON.stringify(saved));
      started.programs.load();
      await Promise.all(clients.map((client) => client.closed));
      const again = await ControlClient.connectTo({ port: started.file.port, token: lowered.token });
      running.push(again);
      await expect(again.call(shout, { text: 'hi' })).rejects.toMatchObject({ code: 'not-allowed' });
    });

    it('runs nothing at the old access once noting the call reads a hand edit', async () => {
      const started = await start();
      const shouted: string[] = [];
      const record = defineOperation({ ...shout, name: 'test.record' });
      started.operations.handle(record, ({ text }) => (shouted.push(text), { text }));
      const { token } = await paired(started, 'act');
      const file = join(started.userFolder, 'programs.json');
      const socket = new WebSocket(`ws://127.0.0.1:${started.file.port}/rpc`, { headers: { Authorization: `Bearer ${token}` } });
      await new Promise((resolve) => socket.on('open', resolve));
      writeFileSync(file, readFileSync(file, 'utf8').replace('"access": "act"', '"access": "read"'));
      // No load(): noting the program's first call saves the file, which reads the edit.
      socket.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'test.record', params: { text: 'after' } }));
      await new Promise((resolve) => socket.on('close', resolve));
      expect(shouted).toEqual([]);
    });

    it('runs nothing a revoked program sends while its connection is still closing', async () => {
      const started = await start();
      const shouted: string[] = [];
      started.operations.handle(slow, ({ text }) => (shouted.push(text), { text }));
      const { token, program } = await paired(started, 'read');
      const socket = new WebSocket(`ws://127.0.0.1:${started.file.port}/rpc`, { headers: { Authorization: `Bearer ${token}` } });
      await new Promise((resolve) => socket.on('open', resolve));
      started.programs.revoke(program.id);
      // Sent before the program has heard of the close, as one that ignores it would.
      socket.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'test.slow', params: { text: 'after' } }));
      await new Promise((resolve) => socket.on('close', resolve));
      expect(shouted).toEqual([]);
    });

    it('answers a program the person turns away', async () => {
      const started = await start();
      const asked = new Promise<void>((resolve) => started.programs.subscribe(() => started.programs.waiting && resolve()));
      const answer = askToPair(started.file.port, { name: 'Unwanted', access: 'full' });
      await asked;
      started.programs.decline();
      expect(await answer).toMatchObject({ approved: false });
    });

    it('drops the request when the program goes away before the person answers', async () => {
      const started = await start();
      const socket = new WebSocket(`ws://127.0.0.1:${started.file.port}/pair`);
      await new Promise((resolve) => socket.on('open', resolve));
      const asked = new Promise<void>((resolve) => started.programs.subscribe(() => started.programs.waiting && resolve()));
      socket.send(JSON.stringify({ name: 'Leaving', access: 'read' }));
      await asked;
      const dropped = new Promise<void>((resolve) => started.programs.subscribe(() => !started.programs.waiting && resolve()));
      socket.close();
      await dropped;
      expect(started.programs.waiting).toBeNull();
    });

    it('refuses to pair a web page, and answers a request it cannot read', async () => {
      const started = await start();
      const status = await new Promise<number>((resolve) => {
        const socket = new WebSocket(`ws://127.0.0.1:${started.file.port}/pair`, { headers: { Origin: 'https://evil.example' } });
        socket.on('unexpected-response', (_request, response) => resolve(response.statusCode ?? 0));
        socket.on('open', () => resolve(101));
      });
      expect(status).toBe(403);
      const socket = new WebSocket(`ws://127.0.0.1:${started.file.port}/pair`);
      const reply = await new Promise<string>((resolve) => {
        socket.on('open', () => socket.send('{"name":""}'));
        socket.on('message', (data) => resolve(String(data)));
      });
      expect(JSON.parse(reply)).toMatchObject({ approved: false });
      expect(started.programs.waiting).toBeNull();
      // A name that would write lines of its own into the log is refused.
      const twoLines = new WebSocket(`ws://127.0.0.1:${started.file.port}/pair`);
      const refused = await new Promise<string>((resolve) => {
        twoLines.on('open', () => twoLines.send(JSON.stringify({ name: 'Helper\nPaired Evil with full access.', access: 'read' })));
        twoLines.on('message', (data) => resolve(String(data)));
      });
      expect(JSON.parse(refused)).toMatchObject({ approved: false });
      expect(started.programs.waiting).toBeNull();
    });
  });
});
