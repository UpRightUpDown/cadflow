import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DocumentInfo, FunctionMap } from '@cadflow/api/cadflow.d.ts';
import { CadflowError, Connection, pair, readPort } from '@cadflow/client/client';
import type { ArgsOf, OperationDefinition, ResultOf } from '@cadflow/contracts/operation';
import { tabsList } from '@cadflow/contracts/operations';
import { functionsCall } from '@cadflow/contracts/package';

// The fields that hold a name or a message, which the tools give a line of its own.
const oneLined = new Set(['name', 'elementName', 'title', 'message', 'file', 'expression', 'entries']);
const line = (text: string) => text.replaceAll(/[\r\n\u2028\u2029]+/g, ' ');
/** `value` with each name on one line, so that none can pass for a line of an answer. */
function withLines(value: unknown, named = false): unknown {
  if (typeof value === 'string') return named ? line(value) : value;
  if (Array.isArray(value)) return value.map((each) => withLines(each, named));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, withLines(each, oneLined.has(key))]));
}

/** An error the agent reads: what went wrong, and what to do next. */
export class ToolError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface SessionOptions {
  /** The user folder of the cadflow to work in. */
  userFolder: string;
  /** The name the person sees on the Programs screen. */
  name: string;
  /** A paired program's token to use instead of pairing. */
  token?: string;
  /** Starts cadflow out of sight when it is not running, and settles once it answers. */
  start?: () => Promise<void>;
}

/**
 * An agent's hold on cadflow, as a program the person paired. It finds cadflow again after a restart,
 * asks to pair when it has no token that works, and keeps its token in the user folder, beside
 * control.json, which grants more to whoever can read it. It works in one tab of one document at a
 * time and refuses to go on in another that the person opened meanwhile.
 */
export class Session {
  readonly #options: SessionOptions;
  #connection: Connection | null = null;
  #asking = false;
  readonly #ended = new AbortController();
  #puttingBack = false;
  /** The last error `at` itself gave, which already says where the person is. */
  #refused: unknown = null;
  #at: { tab: number; info: DocumentInfo } | null = null;

  constructor(options: SessionOptions) {
    this.#options = options;
  }

  get #tokenPath(): string {
    // The readable part of two names can be the same, and each program has a pairing of its own.
    const readable = this.#options.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-');
    const own = createHash('sha256').update(this.#options.name).digest('hex').slice(0, 8);
    return join(this.#options.userFolder, 'agents', `${readable}-${own}.token`);
  }

  #keptToken(): string | null {
    try {
      return readFileSync(this.#tokenPath, 'utf8').trim() || null;
    } catch {
      return null;
    }
  }

  #keep(token: string): void {
    mkdirSync(join(this.#options.userFolder, 'agents'), { recursive: true });
    const partial = `${this.#tokenPath}.${process.pid}.partial`;
    writeFileSync(partial, token, { mode: 0o600 });
    renameSync(partial, this.#tokenPath);
  }

  /** Whether cadflow is asking the person to pair this program now. */
  get asking(): boolean {
    return this.#asking;
  }

  async #paired(port: number): Promise<string> {
    this.#asking = true;
    try {
      const { token, access } = await pair(port, { name: this.#options.name, access: 'act' }, this.#ended.signal);
      this.#keep(token);
      if (access === 'read') throw this.#tooLittle();
      return token;
    } catch (error) {
      if (error instanceof CadflowError && error.code === 'turned-away')
        throw new ToolError('turned-away', `${error.message} Do not call cadflow again until the person tells you to.`);
      throw error;
    } finally {
      this.#asking = false;
    }
  }

  #tooLittle(): ToolError {
    return new ToolError(
      'not-allowed',
      `The person paired ${this.#options.name} at Read, which is too little to work in a document. Ask them to unpair it on cadflow's Programs screen and ${this.#options.token === undefined ? 'to pair it at Act when you call this again' : 'to set CADFLOW_TOKEN to a token paired at Act'}. If you should only look, they can then set "Changes to your models" to Read only.`,
    );
  }

  async #connected(): Promise<Connection> {
    // What was still going when the agent left goes no further, but for what it owes the person's view.
    const left = () => new ToolError('lost', 'The agent left.');
    if (this.#ended.signal.aborted && !(this.#puttingBack && this.#connection)) throw left();
    if (this.#connection) return this.#connection;
    const { userFolder, token: given, start } = this.#options;
    const off = () => new ToolError('not-running', 'cadflow is not running. Ask the person to open it, then call this again.');
    await start?.().catch((error: unknown) => {
      throw new ToolError('not-running', `cadflow could not start: ${line(error instanceof Error ? error.message : String(error))} Tell the person.`);
    });
    if (this.#ended.signal.aborted) throw left();
    const port = readPort(userFolder);
    if (port === null) throw off();
    const open = async (token: string) => {
      try {
        return await Connection.open(port, token);
      } catch (error) {
        if (!(error instanceof CadflowError)) throw error;
        // After a crash the file with the port stays behind.
        if (error.code === 'not-running') throw off();
        if (error.code === 'refused') return null;
        throw error;
      }
    };
    const kept = given ?? this.#keptToken();
    let connection = kept === null ? null : await open(kept);
    if (!connection) {
      if (given !== undefined)
        throw new ToolError('not-paired', 'cadflow does not know the token in CADFLOW_TOKEN. Ask the person to pair you again and to set the new token.');
      connection = await open(await this.#paired(port));
      if (!connection) throw new ToolError('not-paired', 'cadflow refused the token it just gave. Call this again to ask the person to pair you.');
    }
    if (this.#ended.signal.aborted) {
      void connection.close();
      throw left();
    }
    this.#connection = connection;
    const held = connection;
    void held.closed.then(() => {
      if (this.#connection === held) this.#connection = null;
    });
    return connection;
  }

  /** Runs one of cadflow's operations. */
  async run<D extends OperationDefinition>(definition: D, args: ArgsOf<D>): Promise<ResultOf<D>> {
    const connection = await this.#connected();
    return connection.call(definition, args).catch((error: unknown) => {
      // An operation itself is refused only to a program paired at Read: a toolkit function that is refused answers so.
      throw error instanceof CadflowError && error.code === 'not-allowed' ? this.#tooLittle() : error;
    });
  }

  /** Calls a toolkit function in the tab the agent works in, which `at` or `inDocument` settled. */
  call<F extends keyof FunctionMap & string>(id: F, args: FunctionMap[F]['args']): Promise<FunctionMap[F]['result']> {
    return this.#callIn(this.#at!.tab, id, args);
  }

  async #callIn<F extends keyof FunctionMap & string>(tab: number, id: F, args: FunctionMap[F]['args']): Promise<FunctionMap[F]['result']> {
    const answer = await this.run(functionsCall, { id, args: args as unknown as Record<string, never>, tab });
    if (answer.error) throw new ToolError(answer.error.code, line(answer.error.message));
    return withLines(answer.result, id === 'cadflow.document.name') as FunctionMap[F]['result'];
  }

  /**
   * Answers what is on screen of the document the agent works in, and refuses when the person opened
   * another. With `fresh`, or the first time, the agent works in the document on screen from now on.
   */
  async inDocument(fresh = false): Promise<DocumentInfo> {
    if (fresh || !this.#at) {
      const { tabs } = await this.run(tabsList, {});
      const active = tabs.find((each) => each.active);
      if (!active) throw new ToolError('no-document', 'No tab is open in cadflow. Open an Onshape document with open.');
      this.#at = { tab: active.id, info: await this.#info(active.id) };
      return this.#at.info;
    }
    const { tab, info: held } = this.#at;
    const info = await this.#info(tab);
    if (info.documentId !== held.documentId || info.workspaceId !== held.workspaceId)
      throw new ToolError(
        'moved',
        `The person opened another document, at ${info.elementName}, while you worked in ${held.elementName}. Call outline to work in the one on screen now, or open with the address of yours to go back.`,
      );
    return info;
  }

  /**
   * Answers the tab the agent works in. With `tab`, a tab of the same document by its name or id,
   * it shows that one first. With `fresh`, the agent works in the document on screen from now on.
   */
  async at(tab?: string, fresh = false): Promise<DocumentInfo> {
    try {
      return await this.#goTo(tab, fresh);
    } catch (error) {
      this.#refused = error;
      throw error;
    }
  }

  async #goTo(tab: string | undefined, fresh: boolean): Promise<DocumentInfo> {
    let info = await this.inDocument(fresh);
    const held = this.#at!;
    if (tab === undefined) {
      if (info.elementId === held.info.elementId) return info;
      const { elementName } = held.info;
      throw new ToolError(
        'moved',
        `The person opened ${info.elementName} while you worked in ${elementName}. Name the tab you mean with tab: "${elementName}" goes back to it, and "${info.elementName}" works there.`,
      );
    }
    if (![info.elementId, info.elementName].includes(tab)) {
      const shown = await this.call('cadflow.document.showTab', { tab });
      const { documentId, workspaceId } = info;
      info = await this.#info(held.tab);
      if (info.elementId !== shown.elementId || info.documentId !== documentId || info.workspaceId !== workspaceId)
        throw new ToolError('moved', `The person opened ${info.elementName} just as you went to ${tab}. Name the tab you mean with tab to go there again.`);
    }
    this.#at = { tab: held.tab, info };
    return info;
  }

  /**
   * Answers what `work` read, and refuses when the person went to another tab meanwhile: some of it
   * may be from there, and a failure may be that tab's.
   */
  async here<T>(work: () => Promise<T>): Promise<T> {
    // Nothing is asked of a cadflow that is gone, as that would ask the person to pair again.
    const stayed = async () => void (this.#at && this.#connection && (await this.at()));
    let answer: T;
    try {
      answer = await work();
    } catch (error) {
      if (error !== this.#refused) await stayed();
      throw error;
    }
    await stayed();
    return answer;
  }

  /** Whether the document the agent works in is still on screen, in whichever of its tabs. */
  async onScreen(): Promise<boolean> {
    if (!this.#connection) return false;
    return this.inDocument().then(
      () => true,
      () => false,
    );
  }

  async #info(tab: number): Promise<DocumentInfo> {
    try {
      return await this.#callIn(tab, 'cadflow.document.info', {});
    } catch (error) {
      const code = error instanceof ToolError || error instanceof CadflowError ? error.code : '';
      if (code === 'not-on-screen' || code === 'tab-not-found')
        throw new ToolError('moved', "The person went to another of cadflow's tabs. Call outline to work in the one on screen now, or ask them to go back.");
      if (code === 'not-available') {
        const { tabs } = await this.run(tabsList, {});
        if (tabs.some(({ id, url }) => id === tab && /^https:\/\/([\w-]+\.)*onshape\.com\/signin\b/.test(url)))
          throw new ToolError('signed-out', 'cadflow is signed out of Onshape. Ask the person to open cadflow and sign in, then call this again.');
        throw new ToolError('no-document', 'The tab on screen shows no Onshape document. Open one with open.');
      }
      throw error;
    }
  }

  /** Does what puts the person's view back, also once the agent has left. */
  async putBack(work: () => Promise<void>): Promise<void> {
    this.#puttingBack = true;
    try {
      await work();
    } finally {
      this.#puttingBack = false;
    }
  }

  /** The agent left: nothing more is asked of cadflow but what `putBack` does. */
  leave(): void {
    this.#ended.abort();
  }

  close(): void {
    this.leave();
    void this.#connection?.close();
  }
}
