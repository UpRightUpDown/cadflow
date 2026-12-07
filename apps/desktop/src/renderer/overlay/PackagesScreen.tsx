import { ChevronDown, ChevronUp, CircleAlert } from 'lucide-react';
import { useState } from 'react';
import { packagesAllowOutside, packagesMove, packagesTurnOff, packagesTurnOn, type PackageInfo } from '@cadflow/contracts/package';
import type { ShellState } from '@cadflow/contracts/shell';
import { Button } from '@cadflow/ui/components/button';
import { Kbd } from '@cadflow/ui/components/kbd';
import { Switch } from '@cadflow/ui/components/switch';
import { call, CallError } from '../bridge.ts';
import { matches, Screen } from './Screen.tsx';

// A package that is on has a place in the order packages run in (PRD P12): `index` of `count`.
function PackageRow({ item, place, all }: { item: PackageInfo; place?: { index: number; count: number }; all: PackageInfo[] }) {
  const [error, setError] = useState<string | null>(null);
  const done = () => setError(null);
  const failed = (failure: unknown) => setError(failure instanceof CallError ? failure.message : String(failure));
  const toggle = (on: boolean) => (on ? call(packagesTurnOn, { id: item.id }) : call(packagesTurnOff, { id: item.id })).then(done, failed);
  const move = (index: number) => void call(packagesMove, { id: item.id, index }).then(done, failed);
  const allow = (allowed: boolean) => void call(packagesAllowOutside, { id: item.id, allowed }).then(done, failed);
  const why = { failed: 'Turned off after an error.', waiting: 'Not running.' }[item.state as string] ?? 'Cannot be used.';
  // The packages it requires, by name, and whether each is here to turn on (PRD P18).
  const required = item.needs.filter((need) => !need.optional);
  const present = required.flatMap((need) => all.filter((p) => p.id === need.id).map((p) => p.name));
  const missing = required.filter((need) => !all.some((p) => p.id === need.id)).map((need) => need.id);
  const offers = item.functions.length === 1 ? '1 function' : `${item.functions.length} functions`;
  const label = `${item.on ? 'Turn off' : 'Turn on'} ${item.name}`;
  const shown = item.commands.slice(0, 6);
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
        {shown.length > 0 && (
          <ul aria-label={`What ${item.name} adds`} className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-foreground">
            {shown.map((command) => (
              <li key={command.id} className="flex items-center gap-1.5">
                {command.title}
                {command.keys[0] && <Kbd keys={command.keys[0]} />}
              </li>
            ))}
            {item.commands.length > shown.length && <li className="text-muted-foreground">and {item.commands.length - shown.length} more</li>}
            {item.settings.length > 0 && <li className="text-muted-foreground">{item.settings.length === 1 ? '1 setting' : `${item.settings.length} settings`}</li>}
          </ul>
        )}
        {present.length > 0 && <p className="mt-1 max-w-[60ch] text-xs text-muted-foreground">Needs {present.join(', ')}. Turning it on turns {present.length === 1 ? 'that' : 'those'} on first.</p>}
        {missing.length > 0 && <p className="mt-1 max-w-[60ch] text-xs text-muted-foreground">Needs {missing.join(', ')}, which is not in your packages folder.</p>}
        {item.functions.length > 0 && (
          <div className="mt-1.5 flex items-center gap-2">
            <Switch id={`outside-${item.id}`} checked={item.outside} onCheckedChange={allow} />
            <label htmlFor={`outside-${item.id}`} className="text-xs text-foreground">
              Outside programs can call its {offers}
            </label>
          </div>
        )}
        {item.reaches.map((reach) => (
          <p key={reach} className="mt-1 max-w-[60ch] text-xs text-muted-foreground">
            Reaches: {reach}
          </p>
        ))}
        {(item.problem || error) && (
          <p role="alert" className="mt-1 flex max-w-[60ch] items-start gap-1.5 text-xs text-warning">
            <CircleAlert aria-hidden className="mt-px size-3.5 shrink-0" strokeWidth={1.75} />
            <span>{error ?? `${why} ${item.problem}`}</span>
          </p>
        )}
      </div>
      <div className="flex h-7 shrink-0 items-center gap-1">
        {place && place.count > 1 && (
          <>
            <Button variant="ghost" size="icon" aria-label={`Move ${item.name} up`} title="Run earlier" disabled={place.index === 0} onClick={() => move(place.index - 1)}>
              <ChevronUp className="size-4" strokeWidth={1.75} />
            </Button>
            <Button variant="ghost" size="icon" aria-label={`Move ${item.name} down`} title="Run later" disabled={place.index === place.count - 1} onClick={() => move(place.index + 1)}>
              <ChevronDown className="size-4" strokeWidth={1.75} />
            </Button>
          </>
        )}
        <Switch
          className="ml-2"
          id={`package-${item.id}`}
          aria-label={label}
          title={label}
          checked={item.on}
          // One that cannot be used can still be turned off.
          disabled={item.state === 'invalid' && !item.on}
          onCheckedChange={(checked) => void toggle(checked)}
        />
      </div>
    </div>
  );
}

/**
 * The packages in the user folder: what each adds and reaches, before and after it is on
 * (PRD D4, H5), and a switch for each (P3). The ones that are on come first, in the order they
 * run, which the person can change (P12). A change applies at once, in every tab.
 */
export function PackagesScreen({ state }: { state: ShellState }) {
  const [search, setSearch] = useState(state.search);
  const found = state.packages.filter((p) => matches(search, p.name, p.description, p.developer, p.id, ...p.commands.map((c) => c.title)));
  const problems = state.problems.filter((p) => p.file === 'packages.json');
  const on = state.packages.filter((p) => p.on);
  const sections = [
    { title: 'On', note: 'When two packages act on the same command or event, the higher one goes first.', items: found.filter((p) => p.on) },
    { title: 'Off', note: null, items: found.filter((p) => !p.on) },
  ].filter((section) => section.items.length > 0);
  return (
    <Screen title="Packages" search={search} onSearch={setSearch} problems={problems}>
      {state.packages.length === 0 && (
        <p className="py-8 text-center text-sm text-muted-foreground">
          No packages yet. Put a package's folder in the packages folder inside your user folder, and it shows here.
        </p>
      )}
      {state.packages.length > 0 && found.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">No package matches "{search}".</p>}
      {sections.map((section) => (
        <section key={section.title} aria-labelledby={`packages-${section.title}`} className="flex flex-col">
          <h2 id={`packages-${section.title}`} className="mt-2 text-sm font-semibold text-foreground">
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
