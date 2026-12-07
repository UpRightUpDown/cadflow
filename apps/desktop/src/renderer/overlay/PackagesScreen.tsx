import { CircleAlert } from 'lucide-react';
import { useState } from 'react';
import { packagesTurnOff, packagesTurnOn, type PackageInfo } from '@cadflow/contracts/package';
import type { ShellState } from '@cadflow/contracts/shell';
import { Kbd } from '@cadflow/ui/components/kbd';
import { Switch } from '@cadflow/ui/components/switch';
import { call, CallError } from '../bridge.ts';
import { matches, Screen } from './Screen.tsx';

function PackageRow({ item }: { item: PackageInfo }) {
  const [error, setError] = useState<string | null>(null);
  const toggle = (on: boolean) =>
    (on ? call(packagesTurnOn, { id: item.id }) : call(packagesTurnOff, { id: item.id })).then(
      () => setError(null),
      (failure: unknown) => setError(failure instanceof CallError ? failure.message : String(failure)),
    );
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
        {item.reaches.map((reach) => (
          <p key={reach} className="mt-1 max-w-[60ch] text-xs text-muted-foreground">
            Reaches: {reach}
          </p>
        ))}
        {(item.problem || error) && (
          <p role="alert" className="mt-1 flex max-w-[60ch] items-start gap-1.5 text-xs text-warning">
            <CircleAlert aria-hidden className="mt-px size-3.5 shrink-0" strokeWidth={1.75} />
            <span>{error ?? (item.state === 'failed' ? `Turned off after an error. ${item.problem}` : `Cannot be used. ${item.problem}`)}</span>
          </p>
        )}
      </div>
      <div className="flex h-7 shrink-0 items-center">
        <Switch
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
 * (PRD D4, H5), and a switch for each (P3). A change applies at once, in every tab.
 */
export function PackagesScreen({ state }: { state: ShellState }) {
  const [search, setSearch] = useState(state.search);
  const found = state.packages.filter((p) => matches(search, p.name, p.description, p.developer, p.id, ...p.commands.map((c) => c.title)));
  const problems = state.problems.filter((p) => p.file === 'packages.json');
  return (
    <Screen title="Packages" search={search} onSearch={setSearch} problems={problems}>
      {state.packages.length === 0 && (
        <p className="py-8 text-center text-sm text-muted-foreground">
          No packages yet. Put a package's folder in the packages folder inside your user folder, and it shows here.
        </p>
      )}
      {state.packages.length > 0 && found.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">No package matches "{search}".</p>}
      <div className="divide-y divide-border">
        {found.map((item) => (
          <PackageRow key={item.id} item={item} />
        ))}
      </div>
    </Screen>
  );
}
