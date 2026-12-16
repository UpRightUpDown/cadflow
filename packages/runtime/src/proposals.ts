import { randomUUID } from 'node:crypto';
import { observation as observationShape, type FilletAsked, type Observation, type Proposal } from '@cadflow/contracts/proposals';
import { OperationError } from './operations.ts';

/** What the proposals need of the rest of the main process. */
export interface ProposalWorld {
  /** The package's name and version while it runs, or null when it is off, waiting, broken or gone. */
  running(id: string): { name: string; version: string } | null;
  /** The tab a page is in, or undefined once the page is gone. */
  tabOf(page: number): number | undefined;
  /** Reads the model shown in that page, as the toolkit's `model.observation` answers it. */
  observe(page: number): Promise<unknown>;
}

/** Who asks: a paired program by its id, or the person (the shell, or the control file's token) with none. */
type Viewer = string | undefined;

interface Kept {
  proposal: Proposal;
  page: number;
  /** The paired programs whose calls were running when it was proposed; each of them may see it. */
  programs: readonly string[];
}

// Proposals are data and change nothing, so dropping the oldest loses nothing outstanding.
const kept = 100;

const sameModel = (a: Observation, b: Observation) =>
  a.documentId === b.documentId && a.workspaceId === b.workspaceId && a.elementId === b.elementId && a.configuration === b.configuration && a.microversion === b.microversion;

/** What changed between two reads of a tab's model, in words. */
function change(was: Observation, now: Observation): string {
  if (was.documentId !== now.documentId || was.workspaceId !== now.workspaceId) return 'The tab shows another document or workspace now.';
  if (was.elementId !== now.elementId) return 'The tab shows another tab of the document now.';
  if (was.configuration !== now.configuration) return 'The Part Studio shows another configuration now.';
  return 'The model changed since it was proposed.';
}

/**
 * The proposals packages made, kept in the main process so they outlast the package and the tab:
 * the newest ones, each with what it was made against, checked again on request.
 */
export class Proposals {
  readonly #world: ProposalWorld;
  readonly #kept: Kept[] = [];

  constructor(world: ProposalWorld) {
    this.#world = world;
  }

  /**
   * Keeps a fillet a package proposed in a page, once the model the page read matches the one
   * cadflow reads there now, so its edges were checked against the model it names.
   */
  async fillet(made: { package: string; page: number; programs: readonly string[]; asked: FilletAsked & { observation: Observation } }): Promise<Proposal> {
    const pkg = this.#world.running(made.package);
    const tab = this.#world.tabOf(made.page);
    if (!pkg || tab === undefined) throw new OperationError('off', `${made.package} stopped, or its tab closed, before the proposal was kept.`);
    const now = await this.#read(made.page);
    if (!sameModel(made.asked.observation, now)) throw new OperationError('stale', `${change(made.asked.observation, now)} Propose it again.`);
    const { edges, radius } = made.asked;
    const when = new Date().toISOString();
    const proposal: Proposal = {
      id: randomUUID(),
      kind: 'fillet',
      title: `Fillet ${edges.length === 1 ? '1 edge' : `${edges.length} edges`} at ${radius.value} ${radius.unit}`,
      package: { id: made.package, ...pkg },
      target: { ...now, tab },
      fillet: { edges: [...edges], radius: { ...radius } },
      state: 'proposed',
      made: when,
      checked: when,
    };
    this.#kept.push({ proposal, page: made.page, programs: [...made.programs] });
    if (this.#kept.length > kept) this.#kept.splice(0, this.#kept.length - kept);
    return structuredClone(proposal);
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

  /** Reads the model in the proposal's tab again, and marks it stale, for good, if it no longer matches. */
  async check(id: string, viewer: Viewer): Promise<Proposal> {
    const k = this.#find(id, viewer);
    if (k.proposal.state !== 'proposed') return structuredClone(k.proposal);
    const { proposal } = k;
    const pkg = this.#world.running(proposal.package.id);
    if (!pkg) return this.#end(k, 'stale', `${proposal.package.name} is off or broken now.`);
    if (pkg.version !== proposal.package.version) return this.#end(k, 'stale', `${proposal.package.name} changed to version ${pkg.version}.`);
    if (this.#world.tabOf(k.page) === undefined) return this.#end(k, 'stale', 'Its tab closed.');
    const now = await this.#read(k.page);
    // The proposal may have changed while the model was read, as when someone discarded it.
    if (k.proposal.state !== 'proposed') return structuredClone(k.proposal);
    if (!sameModel(proposal.target, now)) return this.#end(k, 'stale', change(proposal.target, now));
    proposal.checked = new Date().toISOString();
    return structuredClone(proposal);
  }

  discard(id: string, viewer: Viewer): Proposal {
    const k = this.#find(id, viewer);
    // A stale proposal can be discarded too, so whoever tidies the list needs no check first.
    return k.proposal.state !== 'discarded' ? this.#end(k, 'discarded', viewer === undefined ? 'You discarded it.' : 'A program discarded it.') : structuredClone(k.proposal);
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

  #end(k: Kept, state: 'stale' | 'discarded', reason: string): Proposal {
    k.proposal.state = state;
    k.proposal.reason = reason;
    k.proposal.checked = new Date().toISOString();
    return structuredClone(k.proposal);
  }

  async #read(page: number): Promise<Observation> {
    const read = observationShape.safeParse(await this.#world.observe(page));
    if (!read.success) throw new OperationError('not-available', "cadflow could not read the model in the proposal's tab.");
    return read.data;
  }
}
