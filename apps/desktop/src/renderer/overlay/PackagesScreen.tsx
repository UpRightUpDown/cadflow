import { ChevronDown, ChevronUp, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { packagesAllowOutside, packagesMove, packagesTurnOff, packagesTurnOn, type PackageInfo } from '@cadflow/contracts/package';
import { packagesAgree, packagesRemove } from '@cadflow/contracts/package-install';
import type { ShellState } from '@cadflow/contracts/shell';
import { Button } from '@cadflow/ui/components/button';
import { Empty } from '@cadflow/ui/components/empty';
import { Notice } from '@cadflow/ui/components/notice';
import { Switch } from '@cadflow/ui/components/switch';
import { Tooltip } from '@cadflow/ui/components/tooltip';
import { call, CallError, failureMessage } from '../bridge.ts';
import { Adds, GetPackages, sourceText } from './GetPackages.tsx';
import { matches, NoMatch, Screen } from './Screen.tsx';

// A package that is on has a place in the order packages run in: `index` of `count`.
function PackageRow({ item, place, all }: { item: PackageInfo; place?: { index: number; count: number }; all: PackageInfo[] }) {
  const [error, setError] = useState<string | null>(null);
  const done = () => setError(null);
  const failed = (failure: unknown) => setError(failureMessage(failure));
  const toggle = (on: boolean) => (on ? call(packagesTurnOn, { id: item.id }) : call(packagesTurnOff, { id: item.id })).then(done, failed);
  const move = (index: number) => void call(packagesMove, { id: item.id, index }).then(done, failed);
  const allow = (allowed: boolean) => void call(packagesAllowOutside, { id: item.id, allowed }).then(done, failed);
  // A refused update says so in the row's own notice, so its error is not shown twice.
  const update = () => void (item.update && call(packagesAgree, { id: item.id, review: item.update.review }).then(done, (failure: unknown) => (failure instanceof CallError && failure.code === 'other-repository' ? done() : failed(failure))));
  // Removing asks once, with the second choice of removing the settings too.
  const [removing, setRemoving] = useState(false);
  const remove = (settings: boolean) => void call(packagesRemove, { id: item.id, settings }).then(done, failed);
  const from = sourceText(item);
  const why = { failed: 'Turned off after an error.', waiting: 'Not running.' }[item.state as string] ?? 'Cannot be used.';
  // The packages it requires, by name, and whether each is here to turn on.
  const required = item.needs.filter((need) => !need.optional);
  const present = required.flatMap((need) => all.filter((p) => p.id === need.id).map((p) => p.name));
  const missing = required.filter((need) => !all.some((p) => p.id === need.id)).map((need) => need.id);
  const count = (n: number, what: string) => (n === 1 ? `1 ${what}` : `${n} ${what}s`);
  // What allowing it gives outside programs: its functions to call, and its events to hear.
  const offers = [
    ...(item.functions.length > 0 ? [`call its ${count(item.functions.length, 'function')}`] : []),
    ...(item.events.length > 0 ? [`hear its ${count(item.events.length, 'event')}`] : []),
  ].join(' and ');
  const label = `${item.on ? 'Turn off' : 'Turn on'} ${item.name}`;
  return (
    <div className="flex items-start gap-6 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <label htmlFor={`package-${item.id}`} className="text-sm font-medium text-foreground">
            {item.name}
          </label>
          {item.version && <span className="text-xs text-muted-foreground tabular-nums">{item.version}</span>}
          {item.developer && <span className="text-xs text-muted-foreground">by {item.developer}</span>}
        </div>
        {item.description && <p className="mt-0.5 max-w-[60ch] text-xs text-muted-foreground">{item.description}</p>}
        <Adds item={item} />
        {present.length > 0 && <p className="mt-1 max-w-[60ch] text-xs text-muted-foreground">Needs {present.join(', ')}. Turning it on turns {present.length === 1 ? 'that' : 'those'} on first.</p>}
        {missing.length > 0 && <p className="mt-1 max-w-[60ch] text-xs text-muted-foreground">Needs {missing.join(', ')}, which is not in your packages folder.</p>}
        {offers && (
          <div className="mt-1.5 flex items-center gap-2">
            <Switch id={`outside-${item.id}`} checked={item.outside} onCheckedChange={allow} />
            <label htmlFor={`outside-${item.id}`} className="text-xs text-foreground">
              Outside programs can {offers}
            </label>
          </div>
        )}
        {item.reaches.map((reach) => (
          <p key={reach} className="mt-1 max-w-[60ch] text-xs text-muted-foreground">
            Asks for: {reach}
          </p>
        ))}
        {from && <p className="mt-1 max-w-[60ch] break-all text-xs text-muted-foreground">{from}</p>}
        {item.update && (
          <div className="mt-1.5 flex max-w-[60ch] items-start gap-3">
            <p className="flex-1 text-xs text-foreground">
              Version {item.update.version} waits for you. It also asks for: {item.update.reaches.join(' ')}
            </p>
            <Button size="sm" variant="outline" onClick={update}>
              Update to {item.update.version}
            </Button>
          </div>
        )}
        {item.host?.state === 'off' && (
          <Notice tone="warning" role="status" className="mt-1">
            {item.host.problem}
          </Notice>
        )}
        {item.refused && (
          <Notice tone="warning" role="status" className="mt-1">
            {item.refused}
          </Notice>
        )}
        {removing && (
          <div role="group" aria-label={`Remove ${item.name}?`} className="mt-2 flex flex-wrap items-center gap-2">
            <p className="w-full text-xs text-foreground">
              Remove {item.name}? {item.source.type === 'copied' ? 'Its folder in your packages folder is deleted. ' : ''}Its settings stay, in case you install it again{item.settings.some((s) => s.secret) ? ', but its secrets are cleared' : ''}.
            </p>
            <Button size="sm" variant="outline" onClick={() => remove(false)}>
              Remove
            </Button>
            <Button size="sm" variant="outline" onClick={() => remove(true)}>
              Remove with its settings
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setRemoving(false)}>
              Cancel
            </Button>
          </div>
        )}
        {error ? (
          <Notice tone="error" className="mt-1">
            {error}
          </Notice>
        ) : (
          item.problem && (
            <Notice tone="warning" role="status" className="mt-1">
              {why} {item.problem}
            </Notice>
          )
        )}
      </div>
      <div className="flex h-7 shrink-0 items-center gap-1">
        {place && place.count > 1 && (
          <>
            <Tooltip label="Run earlier">
              <Button variant="ghost" size="icon" aria-label={`Move ${item.name} up`} disabled={place.index === 0} onClick={() => move(place.index - 1)}>
                <ChevronUp className="size-4" strokeWidth={1.75} />
              </Button>
            </Tooltip>
            <Tooltip label="Run later">
              <Button variant="ghost" size="icon" aria-label={`Move ${item.name} down`} disabled={place.index === place.count - 1} onClick={() => move(place.index + 1)}>
                <ChevronDown className="size-4" strokeWidth={1.75} />
              </Button>
            </Tooltip>
          </>
        )}
        <Tooltip label="Remove">
          <Button variant="ghost" size="icon" aria-label={`Remove ${item.name}`} aria-expanded={removing} onClick={() => setRemoving(!removing)}>
            <Trash2 className="size-4" strokeWidth={1.75} />
          </Button>
        </Tooltip>
        <Tooltip label={label}>
          <Switch
            className="ml-2"
            id={`package-${item.id}`}
            aria-label={label}
            checked={item.on}
            // One that cannot be used can still be turned off.
            disabled={item.state === 'invalid' && !item.on}
            onCheckedChange={(checked) => void toggle(checked)}
          />
        </Tooltip>
      </div>
    </div>
  );
}

/**
 * The packages in the user folder: what each adds and asks for, before and after it is on,
 * and a switch for each. The ones that are on come first, in the order they
 * run, which the person can change. A change applies at once, in every tab.
 */
export function PackagesScreen({ state }: { state: ShellState }) {
  const [search, setSearch] = useState(state.search);
  const found = state.packages.filter((p) => matches(search, p.name, p.description, p.developer, p.id, ...p.commands.map((c) => c.title)));
  // A package's own problems show on its row, so the list at the top holds the rest, such as packages.json's.
  const problems = state.problems.filter((p) => p.screen === 'packages' && !p.package);
  const on = state.packages.filter((p) => p.on);
  const sections = [
    { title: 'On', note: 'When two packages act on the same command or event, the higher one goes first.', items: found.filter((p) => p.on) },
    { title: 'Off', note: null, items: found.filter((p) => !p.on) },
  ].filter((section) => section.items.length > 0);
  return (
    <Screen title="Packages" search={search} onSearch={setSearch} problems={problems}>
      <GetPackages installs={state.installs} github={state.github} />
      {state.packages.length === 0 && <Empty heading="No packages yet" line="Paste a package's GitHub address above, search GitHub for one, or add a folder." />}
      {state.packages.length > 0 && found.length === 0 && (
        <NoMatch what="package" search={search} looksAt="each package's name, description, developer and commands" onClear={() => setSearch('')} />
      )}
      {sections.map((section) => (
        <section key={section.title} aria-labelledby={`packages-${section.title}`} className="flex flex-col">
          <h2 id={`packages-${section.title}`} className="mt-2 text-md font-semibold text-foreground">
            {section.title}
          </h2>
          {section.note && <p className="mt-0.5 text-xs text-muted-foreground">{section.note}</p>}
          <div className="divide-y divide-border">
            {section.items.map((item) => (
              <PackageRow key={item.id} item={item} all={state.packages} {...(item.on ? { place: { index: on.indexOf(item), count: on.length } } : {})} />
            ))}
          </div>
        </section>
      ))}
    </Screen>
  );
}
