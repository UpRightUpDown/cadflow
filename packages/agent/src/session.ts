import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DocumentInfo, FunctionMap } from '@cadflow/api/cadflow.d.ts';
import { CadflowError, Connection, pair, readPort } from '@cadflow/client/client';
import type { ArgsOf, OperationDefinition, ResultOf } from '@cadflow/contracts/operation';
import { tabsList } from '@cadflow/contracts/operations';
import { functionsCall } from '@cadflow/contracts/package';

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
      const { token } = await pair(port, { name: this.#options.name, access: 'act' });
      this.#keep(token);
      return token;
    } catch (error) {
      if (error instanceof CadflowError && error.code === 'turned-away')
        throw new ToolError('turned-away', `${error.message} Do not call cadflow again until the person tells you to.`);
      throw error;
    } finally {
      this.#asking = false;
    }
  }

  async #connected(): Promise<Connection> {
    if (this.#connection) return this.#connection;
    const { userFolder, token: given } = this.#options;
    const off = () => new ToolError('not-running', 'cadflow is not running. Ask the person to open it, then call this again.');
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
    this.#connection = connection;
    const held = connection;
    void held.closed.then(() => {
      if (this.#connection === held) this.#connection = null;
    });
    return connection;
  }

  /** Runs one of cadflow's operations. */
  async run<D extends OperationDefinition>(definition: D, args: ArgsOf<D>): Promise<ResultOf<D>> {
    return (await this.#connected()).call(definition, args);
  }

  /** Calls a toolkit function in the tab the agent works in, which `at` or `inDocument` settled. */
  call<F extends keyof FunctionMap & string>(id: F, args: FunctionMap[F]['args']): Promise<FunctionMap[F]['result']> {
    return this.#callIn(this.#at!.tab, id, args);
  }

  async #callIn<F extends keyof FunctionMap & string>(tab: number, id: F, args: FunctionMap[F]['args']): Promise<FunctionMap[F]['result']> {
    const answer = await this.run(functionsCall, { id, args: args as unknown as Record<string, never>, tab });
    if (answer.error) throw new ToolError(answer.error.code, answer.error.message);
    return answer.result as FunctionMap[F]['result'];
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
      await this.call('cadflow.document.showTab', { tab });
      info = await this.#info(held.tab);
    }
    this.#at = { tab: held.tab, info };
    return info;
  }

  async #info(tab: number): Promise<DocumentInfo> {
    try {
      return await this.#callIn(tab, 'cadflow.document.info', {});
    } catch (error) {
      const code = error instanceof ToolError || error instanceof CadflowError ? error.code : '';
      if (code === 'not-on-screen' || code === 'tab-not-found')
        throw new ToolError('moved', "The person went to another of cadflow's tabs. Call outline to work in the one on screen now, or ask them to go back.");
      if (code === 'not-available') throw new ToolError('no-document', 'The tab on screen shows no Onshape document. Open one with open.');
      throw error;
    }
  }

  close(): void {
    void this.#connection?.close();
  }
}
