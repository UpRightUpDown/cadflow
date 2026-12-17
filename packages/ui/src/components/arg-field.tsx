import type { ReactNode } from 'react';
import type { Field } from '../args-form.ts';
import { Input } from './input.tsx';
import { NativeSelect } from './native-select.tsx';
import { Notice } from './notice.tsx';
import { NumberField } from './number-field.tsx';
import { Switch } from './switch.tsx';
import { Textarea } from './textarea.tsx';

/**
 * One argument of a typed command, in the simplest control its type allows, with its description,
 * what an empty box means, and what cadflow said is wrong with it.
 */
export function ArgField({
  field,
  entry,
  problems,
  onChange,
  idPrefix = 'arg',
}: {
  field: Field;
  entry: string | boolean | undefined;
  problems: readonly string[] | undefined;
  onChange: (entry: string | boolean) => void;
  idPrefix?: string;
}) {
  const id = `${idPrefix}-${field.name}`;
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const text = typeof entry === 'string' ? entry : '';
  const fallback = field.fallback === undefined ? undefined : String(field.fallback);
  // A switch always says on or off, so only a box can be left empty.
  const empty = field.required || field.kind === 'switch' ? undefined : fallback === undefined ? 'You can leave it out.' : `Left empty, it is ${fallback}.`;
  const help = [field.type.description, field.kind === 'list' ? 'Separate them with commas.' : field.kind === 'json' ? 'Write it as JSON.' : undefined, empty]
    .filter((part): part is string => part !== undefined && part !== '')
    .map((part) => (/[.!?]$/.test(part) ? part : `${part}.`))
    .join(' ');
  const props = {
    id,
    'aria-invalid': problems !== undefined,
    'aria-required': field.required || undefined,
    'aria-describedby': [help ? helpId : undefined, problems ? errorId : undefined].filter(Boolean).join(' ') || undefined,
  };
  let box: ReactNode;
  switch (field.kind) {
    case 'switch':
      box = <Switch {...props} checked={entry === true} onCheckedChange={onChange} />;
      break;
    case 'choice':
      box = (
        <NativeSelect {...props} value={text} onChange={(event) => onChange(event.target.value)}>
          <option value="">{fallback !== undefined ? `Default (${fallback})` : field.required ? 'Choose one' : 'Leave out'}</option>
          {(field.type.enum ?? (field.type.type === 'boolean' ? [true, false] : [])).map((value) => (
            <option key={String(value)} value={String(value)}>
              {value === true ? 'Yes' : value === false ? 'No' : value}
            </option>
          ))}
        </NativeSelect>
      );
      break;
    case 'number':
      box = <NumberField {...props} placeholder={fallback} value={text} onChange={(event) => onChange(event.target.value)} />;
      break;
    case 'json':
      box = <Textarea {...props} className="font-mono" placeholder={fallback} value={text} onChange={(event) => onChange(event.target.value)} />;
      break;
    default:
      box = <Input {...props} placeholder={fallback} value={text} onChange={(event) => onChange(event.target.value)} />;
  }
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium text-foreground">
        {field.name}
        {field.required && <span className="text-muted-foreground"> (needed)</span>}
      </label>
      {box}
      {help && (
        <p id={helpId} className="text-xs text-muted-foreground">
          {help}
        </p>
      )}
      {problems && (
        // Read with its box, which it describes; the refusal under the form is the one read out at once.
        <Notice id={errorId} tone="error" role={undefined}>
          {problems.join(' ')}
        </Notice>
      )}
    </div>
  );
}
