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

const sameDocument = (one: DocumentInfo, other: DocumentInfo) => one.documentId === other.documentId && one.workspaceId === other.workspaceId;

export const isSignIn = (url: string) => /^https:\/\/([\w-]+\.)*onshape\.com\/signin\b/.test(url);
/** The page Onshape shows in place of a document that is not there. */
export const isDocumentList = (url: string) => /^https:\/\/([\w-]+\.)*onshape\.com\/documents\/?(\?|$)/.test(url);

/** A tab of cadflow, and what it showed when the agent last settled in it. */
interface Place {
  tab: number;
  info: DocumentInfo;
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
 * control.json, which grants more to whoever can read it. It works in one tab of cadflow at a time,
 * on screen or not, and refuses to go on when the person opened something else in that tab.
 */
export class Session {
  readonly #options: SessionOptions;
  #connection: Connection | null = null;
  #asking = false;
  readonly #ended = new AbortController();
  #puttingBack = false;
  /** The last error of finding where the agent is, which already says where the person went. */
  #refused: unknown = null;
  #at: Place | null = null;
  /** The tabs of cadflow the agent opened, each with the document it opened there. */
  readonly opened = new Map<number, string>();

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
    // It may be another run of cadflow, whose tab by the same id may be the person's.
    this.opened.clear();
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

  /** The tab the agent works in. */
  get tab(): number | undefined {
    return this.#at?.tab;
  }

  /** Calls a toolkit function in the tab the agent works in, which one of the methods below settled. */
  call<F extends keyof FunctionMap & string>(id: F, args: FunctionMap[F]['args']): Promise<FunctionMap[F]['result']> {
    return this.#callIn(this.#at!.tab, id, args);
  }

  // An answer that comes once `late` aborted is dropped, so nothing is asked after it.
  async #callIn<F extends keyof FunctionMap & string>(tab: number, id: F, args: FunctionMap[F]['args'], late?: AbortSignal): Promise<FunctionMap[F]['result']> {
    const answer = await this.run(functionsCall, { id, args: args as unknown as Record<string, never>, tab }).finally(() => late?.throwIfAborted());
    if (answer.error) throw new ToolError(answer.error.code, line(answer.error.message));
    return withLines(answer.result, id === 'cadflow.document.name') as FunctionMap[F]['result'];
  }

  async #screen(): Promise<Place> {
    const { tabs } = await this.run(tabsList, {});
    const active = tabs.find((each) => each.active);
    if (!active) throw new ToolError('no-document', 'No tab is open in cadflow. Open an Onshape document with open, by its address.');
    return { tab: active.id, info: await this.#info(active.id, undefined, "The tab on the person's screen") };
  }

  /** Works in the document on the person's screen from now on. */
  toScreen(): Promise<DocumentInfo> {
    return this.#settling(async () => (this.#at = await this.#screen()).info);
  }

  /**
   * Works in `tab` from now on, in the document tab `element` if given. It stays where it was if it
   * cannot, if `check` throws, or if `mayMove` throws as the tab is about to go to another element,
   * and once `late` aborted, after which it asks nothing more either.
   */
  async work(
    tab: number,
    { check, mayMove, element, late }: { check: (info: DocumentInfo) => void; mayMove: () => Promise<void>; element: string | undefined; late: AbortSignal },
  ): Promise<DocumentInfo> {
    let place: Place = { tab, info: await this.#info(tab, late) };
    check(place.info);
    if (element !== undefined) place = await this.#goTo(place, element, late, mayMove);
    this.#at = place;
    return place.info;
  }

  /**
   * Answers what the tab the agent works in shows, and refuses when it went to another document. The
   * first time, the agent takes the tab on the person's screen.
   */
  async inDocument(): Promise<DocumentInfo> {
    this.#at ??= await this.#screen();
    return this.#still(this.#at);
  }

  async #still({ tab, info: held }: Place, late?: AbortSignal): Promise<DocumentInfo> {
    const info = await this.#info(tab, late);
    if (!sameDocument(info, held))
      throw new ToolError(
        'moved',
        `The tab you worked in, at ${held.elementName}, shows another document now, at ${info.elementName}. Call open with the address of yours to go on in it, or outline with onScreen: true for the one on the person's screen.`,
      );
    return info;
  }

  /** Answers where the agent is, in whichever tab of its document the person left it. */
  settle(): Promise<DocumentInfo> {
    return this.#settling(async () => {
      const info = await this.inDocument();
      this.#at!.info = info;
      return info;
    });
  }

  /** Answers the tab the agent works in. With `tab`, a tab of the same document by its name or id, it goes to that one first. */
  at(tab?: string): Promise<DocumentInfo> {
    return this.#settling(async () => (this.#at = await this.#goTo(this.#at ?? (await this.#screen()), tab)).info);
  }

  async #settling(work: () => Promise<DocumentInfo>): Promise<DocumentInfo> {
    try {
      return await work();
    } catch (error) {
      this.#refused = error;
      throw error;
    }
  }

  async #goTo(held: Place, tab: string | undefined, late?: AbortSignal, mayMove?: () => Promise<void>): Promise<Place> {
    let info = await this.#still(held, late);
    if (tab === undefined) {
      if (info.elementId === held.info.elementId) return { tab: held.tab, info };
      const { elementName } = held.info;
      throw new ToolError(
        'moved',
        `The person opened ${info.elementName} while you worked in ${elementName}. Name the tab you mean with tab: "${elementName}" goes back to it, and "${info.elementName}" works there.`,
      );
    }
    if (![info.elementId, info.elementName].includes(tab)) {
      await mayMove?.();
      late?.throwIfAborted();
      const shown = await this.#callIn(held.tab, 'cadflow.document.showTab', { tab }, late);
      const before = info;
      info = await this.#info(held.tab, late);
      if (info.elementId !== shown.elementId || !sameDocument(info, before))
        throw new ToolError('moved', `The person opened ${info.elementName} just as you went to ${tab}. Name the tab you mean with tab to go there again.`);
    }
    return { tab: held.tab, info };
  }

  /**
   * Answers what `work` read, and refuses when the person went to another tab of the document
   * meanwhile: some of it may be from there, and a failure may be that tab's.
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

  /** Does `work` in the tab on the person's screen, which must show the document the agent works in, then goes back to the agent's own. */
  async onScreen<T>(work: (info: DocumentInfo, held: DocumentInfo) => Promise<T>): Promise<T> {
    const own = this.#at;
    const screen = await this.#screen();
    if (own && !sameDocument(screen.info, own.info))
      throw new ToolError(
        'other-document',
        `The person's screen shows another document than yours, at ${screen.info.elementName}. If they mean that one, call outline with onScreen: true to work in it, then call this again.`,
      );
    this.#at = screen;
    try {
      return await this.here(() => work(screen.info, (own ?? screen).info));
    } finally {
      if (own) this.#at = own;
    }
  }

  /** Whether the agent's tab still shows its document, in whichever of the document's tabs. */
  async stillThere(): Promise<boolean> {
    if (!this.#connection) return false;
    return this.inDocument().then(
      () => true,
      () => false,
    );
  }

  async #info(tab: number, late?: AbortSignal, called = 'The tab'): Promise<DocumentInfo> {
    try {
      return await this.#callIn(tab, 'cadflow.document.info', {}, late);
    } catch (error) {
      const code = error instanceof ToolError || error instanceof CadflowError ? error.code : '';
      if (code === 'tab-not-found')
        throw new ToolError(
          'closed',
          "The tab you worked in is closed. Call open with your document's address to go on in it, or outline with onScreen: true for the one on the person's screen.",
        );
      if (code === 'not-available') {
        const { tabs } = await this.run(tabsList, {});
        if (tabs.some(({ id, url }) => id === tab && isSignIn(url)))
          throw new ToolError('signed-out', 'cadflow is signed out of Onshape. Ask the person to open cadflow and sign in, then call this again.');
        throw new ToolError('no-document', `${called} shows no Onshape document. Open one with open, by its address.`);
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
