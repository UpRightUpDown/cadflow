import { randomUUID } from 'node:crypto';
import { observation as observationShape, type Observation } from '@cadflow/contracts/geometry';
import type { FilletAsked, Proposal } from '@cadflow/contracts/proposals';
import { OperationError } from './operations.ts';

/** What the proposals need of the rest of the main process. */
export interface ProposalWorld {
  /**
   * The package's name, version and revision while it runs, or null when it is off, waiting, broken
   * or gone. The revision changes whenever its code or manifest is read again.
   */
  running(id: string): { name: string; version: string; revision: number } | null;
  /** The tab a page is in, or undefined once the page is gone. */
  tabOf(page: number): number | undefined;
  /** Calls one of the toolkit's reads in that page, on screen or not. */
  read(page: number, name: 'cadflow.model.observation' | 'cadflow.partStudio.geometry', args: Record<string, unknown>): Promise<unknown>;
}

/** Who asks: a paired program by its id, or the person (the shell, or the control file's token) with none. */
type Viewer = string | undefined;

interface Kept {
  proposal: Proposal;
  page: number;
  /** The paired programs whose calls were running in the tab when it was proposed; each of them may see it. */
  programs: readonly string[];
  /** The package's revision when it proposed. */
  revision: number;
}

// Proposals are data and change nothing, so dropping the oldest loses nothing outstanding.
const kept = 100;

const sameModel = (a: Observation, b: Observation) =>
  a.documentId === b.documentId &&
  a.workspaceId === b.workspaceId &&
  a.elementId === b.elementId &&
  a.configuration === b.configuration &&
  a.microversion === b.microversion;

/** Why the tab shows something other than the proposal's model, in words, or null when it shows that model, edited or not. */
function elsewhere(was: Observation, now: Observation): string | null {
  if (was.documentId !== now.documentId || was.workspaceId !== now.workspaceId) return 'The tab shows another document or workspace now.';
  if (was.elementId !== now.elementId) return 'The tab shows another tab of the document now.';
  if (was.configuration !== now.configuration) return 'The Part Studio shows another configuration now.';
  return null;
}

/**
 * The proposals packages made, kept in the main process so they outlast the package and the tab:
 * the newest ones, each with what it was made against, checked again on request.
 */
export class Proposals {
  readonly #world: ProposalWorld;
  readonly #kept: Kept[] = [];
  // The fillets whose edges are being checked, each ended once its package goes off or is read again.
  readonly #checking = new Set<{ id: string; revision: number; ended: boolean }>();

  constructor(world: ProposalWorld) {
    this.#world = world;
  }

  /**
   * Keeps a fillet a package proposed in a page, once cadflow has read the model there, checked each
   * edge and read the model again unchanged, so the edges belong to the model it names. All of it is
   * read here, never taken from the page's word, since package code can reach the page's service.
   */
  async fillet(made: { package: string; page: number; programs: readonly string[]; asked: FilletAsked }): Promise<Proposal> {
    const pkg = this.#world.running(made.package);
    const tab = this.#world.tabOf(made.page);
    if (!pkg || tab === undefined) throw new OperationError('off', `${made.package} stopped, or its tab closed, before the proposal was kept.`);
    const { edges, radius, observation } = made.asked;
    const checking = { id: made.package, revision: pkg.revision, ended: false };
    this.#checking.add(checking);
    let now: Observation;
    try {
      now = await this.#checkEdges(made.page, edges, observation);
      if (checking.ended) throw new OperationError('off', `${made.package} stopped while cadflow checked the edges.`);
    } finally {
      this.#checking.delete(checking);
    }
    const when = new Date().toISOString();
    const proposal: Proposal = {
      id: randomUUID(),
      kind: 'fillet',
      title: `Fillet ${edges.length === 1 ? '1 edge' : `${edges.length} edges`} at ${radius.value} ${radius.unit}`,
      package: { id: made.package, name: pkg.name, version: pkg.version },
      target: { ...now, tab },
      fillet: { edges: [...edges], radius: { ...radius } },
      state: 'proposed',
      made: when,
      checked: when,
    };
    this.#kept.push({ proposal, page: made.page, programs: [...made.programs], revision: pkg.revision });
    if (this.#kept.length > kept) this.#kept.splice(0, this.#kept.length - kept);
    return structuredClone(proposal);
  }

  /**
   * The model the page shows, once each edge is found in it and it is read again unchanged. Edges
   * named with an observation must still be in that model, in the tab on screen.
   */
  async #checkEdges(page: number, edges: string[], named: Observation | undefined): Promise<Observation> {
    // Edges named in another tab are the wrong target, whatever the tab on screen is, even a version
    // or a Drawing with no model to read. The same tab in another configuration or microversion is
    // the target changed, as model reads answer.
    const targeted = (error: unknown): never => {
      if (named && error instanceof OperationError && error.code === 'wrong-place')
        throw new OperationError('wrong-target', `The tab on screen is not the one the observation is of: ${error.message}`);
      throw error;
    };
    // Named edges whose tab moved away during the checks are the wrong target, not a changed model or
    // a missing edge.
    const stillNamed = async (now?: Observation) => {
      if (!named) return;
      const seen = now ?? (await this.#observe(page, true).catch(targeted));
      const moved = elsewhere({ ...named, configuration: seen.configuration }, seen);
      if (moved) throw new OperationError('wrong-target', `The tab on screen is not the one the observation is of: ${moved}`);
      // Looked at again after a failed read or a missing edge: an edit since is a changed model.
      if (!now && !sameModel(before, seen)) throw new OperationError('stale', 'The model changed while cadflow checked the edges. Propose it again.');
    };
    const before = await this.#observe(page, true).catch(targeted);
    if (named) {
      const away = elsewhere({ ...named, configuration: before.configuration }, before);
      if (away) throw new OperationError('wrong-target', `The tab on screen is not the one the observation is of: ${away}`);
      if (named.microversion !== before.microversion)
        throw new OperationError('stale', 'The model changed since the observation the edges were named in. Read it again.');
      if (named.configuration !== before.configuration)
        throw new OperationError('stale', 'Another configuration shows since the observation the edges were named in. Read it again.');
    }
    if (before.place !== 'partStudio') throw new OperationError('wrong-place', 'A fillet is proposed in a Part Studio, and the tab on screen is an Assembly.');
    const read = await this.#world.read(page, 'cadflow.partStudio.geometry', { ids: edges }).catch(async (error: unknown) => {
      await stillNamed();
      return targeted(error);
    });
    const items = Array.isArray(read) ? (read as ({ kind?: unknown } | null)[]) : [];
    const at = edges.findIndex((_, index) => items[index]?.kind !== 'edge');
    if (at !== -1) {
      await stillNamed();
      throw new OperationError('invalid-args', `propose.fillet: edges.${at}: ${edges[at]} is not an edge of a part in this Part Studio.`);
    }
    const now = await this.#observe(page, true).catch(targeted);
    await stillNamed(now);
    if (!sameModel(before, now)) throw new OperationError('stale', 'The model changed while cadflow checked the edges. Propose it again.');
    return now;
  }

  /**
   * Marks stale, for good, every proposal whose package went off or was read again, and ends the
   * checks of those not kept yet. Called whenever packages change.
   */
  sync(): void {
    for (const checking of this.#checking) if (this.#world.running(checking.id)?.revision !== checking.revision) checking.ended = true;
    for (const k of this.#kept) {
      if (k.proposal.state !== 'proposed') continue;
      const reason = this.#packageChange(k);
      if (reason) this.#end(k, 'stale', reason);
    }
  }

  list(viewer: Viewer): Proposal[] {
    return this.#kept
      .filter((k) => this.#sees(viewer, k))
      .map((k) => structuredClone(k.proposal))
      .toReversed();
  }

  get(id: string, viewer: Viewer): Proposal {
    return structuredClone(this.#find(id, viewer).proposal);
  }

  /**
   * Reads the model in the proposal's tab again. A changed model, a closed tab or a changed package
   * makes it stale for good. A tab that shows something else for now can't be checked, and says so.
   */
  async check(id: string, viewer: Viewer): Promise<Proposal> {
    const k = this.#find(id, viewer);
    if (k.proposal.state !== 'proposed') return structuredClone(k.proposal);
    const changed = this.#packageChange(k);
    if (changed) return this.#end(k, 'stale', changed);
    if (this.#world.tabOf(k.page) === undefined) return this.#end(k, 'stale', 'Its tab closed.');
    const now = await this.#observe(k.page);
    // The proposal may have changed while the model was read, as when someone discarded it.
    if (k.proposal.state !== 'proposed') return structuredClone(k.proposal);
    const { proposal } = k;
    const away = elsewhere(proposal.target, now);
    if (away) throw new OperationError('not-available', `${away} Show the Part Studio and configuration it was proposed in, in that tab, and check it again.`);
    if (now.microversion !== proposal.target.microversion) return this.#end(k, 'stale', 'The document changed since it was proposed, in this tab or another.');
    proposal.checked = new Date().toISOString();
    return structuredClone(proposal);
  }

  discard(id: string, viewer: Viewer): Proposal {
    const k = this.#find(id, viewer);
    // A stale proposal can be discarded too, so whoever tidies the list needs no check first.
    return k.proposal.state !== 'discarded'
      ? this.#end(k, 'discarded', viewer === undefined ? 'You discarded it.' : 'A program discarded it.')
      : structuredClone(k.proposal);
  }

  /** Checks the proposal, then refuses: cadflow sends nothing to Onshape for a proposal. */
  async apply(id: string, viewer: Viewer): Promise<never> {
    const checked = await this.check(id, viewer);
    if (checked.state !== 'proposed') throw new OperationError('stale', `${checked.title} is ${checked.state}: ${checked.reason ?? 'propose it again.'}`);
    throw new OperationError(
      'unsupported',
      `cadflow does not apply proposals yet, so nothing was sent. Apply it in Onshape: select the ${checked.fillet.edges.length === 1 ? 'edge' : `${checked.fillet.edges.length} edges`} and add a fillet of ${checked.fillet.radius.value} ${checked.fillet.radius.unit}.`,
    );
  }

  #sees(viewer: Viewer, k: Kept): boolean {
    return viewer === undefined || k.programs.includes(viewer);
  }

  #find(id: string, viewer: Viewer): Kept {
    const k = this.#kept.find((each) => each.proposal.id === id);
    // One a program may not see answers as one that is not there, so its id says nothing.
    if (!k || !this.#sees(viewer, k)) throw new OperationError('proposal-not-found', `No proposal you can see has the id ${id}.`);
    return k;
  }

  #packageChange(k: Kept): string | null {
    const { package: was } = k.proposal;
    const pkg = this.#world.running(was.id);
    if (!pkg) return `${was.name} went off or broke since it was proposed.`;
    if (pkg.version !== was.version) return `${was.name} changed to version ${pkg.version}.`;
    if (pkg.revision !== k.revision) return `${was.name} was read again since.`;
    return null;
  }

  #end(k: Kept, state: 'stale' | 'discarded', reason: string): Proposal {
    k.proposal.state = state;
    k.proposal.reason = reason;
    k.proposal.checked = new Date().toISOString();
    return structuredClone(k.proposal);
  }

  /**
   * The model the page shows. A package proposing hears the toolkit's own refusal, as from any read.
   * The operations hear `failed` when the tab ended first, `canceled` when the person stopped the read,
   * and `not-available` for the rest.
   */
  async #observe(page: number, keepCode = false): Promise<Observation> {
    let answer: unknown;
    try {
      answer = await this.#world.read(page, 'cadflow.model.observation', {});
    } catch (error) {
      if (keepCode || (error instanceof OperationError && (error.code === 'failed' || error.code === 'canceled'))) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new OperationError('not-available', `cadflow could not read the model in the proposal's tab: ${message}`);
    }
    const read = observationShape.safeParse(answer);
    if (!read.success) throw new OperationError('not-available', "cadflow could not read the model in the proposal's tab.");
    return read.data;
  }
}
