import { useState } from 'react';
import type { Access } from '@cadflow/contracts/operation';
import {
  programsApprove,
  programsDecline,
  programsRevoke,
  programsSetChanges,
  type ApprovalInfo,
  type Changes,
  type PairingInfo,
  type ProgramInfo,
} from '@cadflow/contracts/programs';
import type { ShellState } from '@cadflow/contracts/shell';
import { Button } from '@cadflow/ui/components/button';
import { Empty } from '@cadflow/ui/components/empty';
import { NativeSelect } from '@cadflow/ui/components/native-select';
import { Notice } from '@cadflow/ui/components/notice';
import { call, failureMessage, run } from '../bridge.ts';
import { matches, NoMatch, Screen } from './Screen.tsx';

const levels: Access[] = ['read', 'act', 'full'];

const what: Record<Access, string> = {
  read: 'Can look: list tabs, take pictures and read the log.',
  act: 'Can also run commands and change your tabs and models.',
  full: 'Can also install packages and change cadflow itself.',
};

const title: Record<Access, string> = { read: 'Read', act: 'Act', full: 'Full' };

const choices: { value: Changes; label: string; says: string }[] = [
  { value: 'read', label: 'Read only', says: 'Looks at your models and changes nothing.' },
  { value: 'ask', label: 'Ask first', says: 'Each change waits for you to allow it.' },
  { value: 'allow', label: 'Allow', says: 'Changes your models without asking, and can delete workspaces.' },
];

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** A program asking to pair: the person picks how much it may do, up to what it asked for. */
function Asking({ waiting }: { waiting: PairingInfo }) {
  const offered = levels.slice(0, levels.indexOf(waiting.access) + 1);
  const [access, setAccess] = useState<Access>(waiting.access);
  const [error, setError] = useState<string | null>(null);
  const approve = () => void call(programsApprove, { access }).catch((failure: unknown) => setError(failureMessage(failure)));
  const decline = () => void call(programsDecline, {}).catch((failure: unknown) => setError(failureMessage(failure)));
  return (
    <section aria-label={`Pair ${waiting.name}?`} className="rounded-md border border-border bg-surface px-4 py-3">
      <h3 className="text-sm font-semibold text-foreground">{waiting.name} asks to pair</h3>
      <p className="mt-1 max-w-[60ch] text-xs text-muted-foreground">
        A program on this computer wants its own way in to cadflow. Only pair it if you just started it yourself.
        {waiting.lasts === 'connection' && ' It asks for one connection: cadflow unpairs it when it disconnects.'}
      </p>
      <div className="mt-2 flex items-center gap-3">
        <label htmlFor="pair-access" className="text-xs text-muted-foreground">
          Access
        </label>
        <NativeSelect id="pair-access" value={access} onChange={(event) => setAccess(event.target.value as Access)}>
          {offered.map((level) => (
            <option key={level} value={level}>
              {title[level]}
            </option>
          ))}
        </NativeSelect>
        <span className="text-xs text-foreground">{what[access]}</span>
      </div>
      {error && (
        <Notice tone="error" className="mt-1">
          {error}
        </Notice>
      )}
      <div className="mt-3 flex gap-2">
        <Button onClick={approve}>Pair</Button>
        <Button variant="ghost" onClick={decline}>
          Turn away
        </Button>
      </div>
    </section>
  );
}

/** The change waiting for the person, whole: the bar above the page shows only its first line. */
function Waiting({ approval }: { approval: ApprovalInfo }) {
  const who = approval.programs.join(' and ');
  return (
    <section aria-label={`${who} asks to change ${approval.document?.name ?? 'this tab'}`} className="rounded-md border border-border bg-surface px-4 py-3">
      <h3 className="text-sm font-semibold text-foreground">
        {who} wants to change {approval.document?.name ?? 'this tab'}
      </h3>
      <ul className="mt-1.5 max-h-48 list-disc overflow-y-auto pl-5 text-xs text-foreground">
        {approval.what.map((line, index) => (
          <li key={index}>{line}</li>
        ))}
      </ul>
      {approval.more > 0 && <p className="mt-1.5 text-xs text-muted-foreground tabular-nums">{approval.more} more waiting after this one.</p>}
      <div className="mt-3 flex gap-2">
        <Button onClick={() => run('outside.allow', { id: approval.id })}>Allow</Button>
        <Button variant="outline" onClick={() => run('outside.refuse', { id: approval.id })}>
          Refuse
        </Button>
        {approval.document && (
          <Button variant="ghost" onClick={() => run('outside.allowAlways', { id: approval.id })}>
            Always allow in {approval.document.name}
          </Button>
        )}
      </div>
    </section>
  );
}

/** What a program at act access may do to models: its own choice, and each document where the person chose differently. */
function ChangesChoice({ program }: { program: ProgramInfo }) {
  // Its own, so a choice saved after one that failed clears only what this failure said.
  const [error, setError] = useState<string | null>(null);
  const set = (changes: Changes | null, document?: { id: string; name: string }) =>
    void call(programsSetChanges, { id: program.id, changes, ...(document ? { document } : {}) }).then(
      () => setError(null),
      (failure: unknown) => setError(failureMessage(failure)),
    );
  const select = (id: string, value: Changes, onChange: (value: Changes) => void, label: string) => (
    <NativeSelect id={id} aria-label={label} value={value} onChange={(event) => onChange(event.target.value as Changes)}>
      {choices.map((choice) => (
        <option key={choice.value} value={choice.value}>
          {choice.label}
        </option>
      ))}
    </NativeSelect>
  );
  return (
    <div className="mt-2 flex flex-col gap-1.5">
      <div className="flex items-center gap-3">
        <span className="w-40 shrink-0 text-xs text-muted-foreground">Changes to your models</span>
        {select(`changes-${program.id}`, program.changes, (value) => set(value), `What ${program.name} may do to your models`)}
        <span className="text-xs text-foreground">{choices.find((c) => c.value === program.changes)?.says}</span>
      </div>
      {program.documents.map((document) => (
        <div key={document.id} className="flex items-center gap-3">
          <span className="w-40 shrink-0 truncate text-xs text-muted-foreground">In {document.name}</span>
          {select(`changes-${program.id}-${document.id}`, document.changes, (value) => set(value, document), `What ${program.name} may do in ${document.name}`)}
          <Button size="sm" variant="ghost" onClick={() => set(null, document)}>
            Forget
          </Button>
        </div>
      ))}
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}

function ProgramRow({ program }: { program: ProgramInfo }) {
  const [revoking, setRevoking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const revoke = () => void call(programsRevoke, { id: program.id }).catch((failure: unknown) => setError(failureMessage(failure)));
  return (
    <div className="flex items-start gap-6 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="text-sm font-medium text-foreground">{program.name}</span>
          <span className="text-xs text-muted-foreground">{title[program.access]} access</span>
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">{what[program.access]}</p>
        <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
          Paired {when(program.paired)}
          {program.lasts === 'connection' ? ' until it disconnects' : ''} · {program.lastActed ? `last acted ${when(program.lastActed)}` : 'has not acted yet'}
        </p>
        {program.access === 'act' && <ChangesChoice program={program} />}
        {revoking && (
          <div role="group" aria-label={`Unpair ${program.name}?`} className="mt-2 flex flex-wrap items-center gap-2">
            <p className="w-full text-xs text-foreground">Unpair {program.name}? Its token stops working now. To let it in again, pair it again.</p>
            <Button size="sm" variant="outline" onClick={revoke}>
              Unpair
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setRevoking(false)}>
              Cancel
            </Button>
          </div>
        )}
        {error && (
          <Notice tone="error" className="mt-1">
            {error}
          </Notice>
        )}
      </div>
      <Button size="sm" variant="ghost" className="shrink-0" aria-expanded={revoking} onClick={() => setRevoking(!revoking)}>
        Unpair
      </Button>
    </div>
  );
}

/**
 * The outside programs the person paired, each with its own token and access, and the one asking
 * to pair. The `cadflow` command line and programs that read control.json are not listed: they hold
 * the person's own full access.
 */
export function ProgramsScreen({ state }: { state: ShellState }) {
  const [search, setSearch] = useState(state.search);
  const found = state.programs.filter((p) => matches(search, p.name, p.access));
  return (
    <Screen title="Programs" search={search} onSearch={setSearch} problems={state.problems.filter((p) => p.screen === 'programs')}>
      {state.approval && <Waiting approval={state.approval} />}
      {state.pairing && <Asking key={`${state.pairing.name}:${state.pairing.access}:${state.pairing.lasts ?? ''}`} waiting={state.pairing} />}
      {state.programs.length === 0 && !state.pairing && (
        <Empty heading="No programs are paired" line="A program asks to pair, or you run cadflow pair, and it waits here for you to let it in." />
      )}
      {state.programs.length > 0 && found.length === 0 && (
        <NoMatch what="program" search={search} looksAt="each program's name and access" onClear={() => setSearch('')} />
      )}
      {found.length > 0 && (
        <div className="divide-y divide-border">
          {found.map((program) => (
            <ProgramRow key={program.id} program={program} />
          ))}
        </div>
      )}
    </Screen>
  );
}
