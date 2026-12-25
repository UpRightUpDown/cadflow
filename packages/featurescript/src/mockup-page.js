// The script inside a mockup: builds the dialog from the data in the page and keeps it working. mockup.ts
// puts this file's text in the page as it is, so it imports nothing. The data comes from FeatureScript
// that may be hostile: it reaches the page only as text, never as markup, a style or an address.

/** @import { Condition, Dialog, Field, Group, Item, LookupLevel } from './dialog.ts' */

/** @typedef {'inch' | 'millimeter'} LengthUnit */
/** @typedef {Field & { kind: 'quantity' }} Quantity */
/** @typedef {Field & { kind: 'array' }} ArrayField */

/**
 * What the fields of the dialog, or of one row of an array, are set to, by id. `last` is the row before a
 * new one, while the new one is made.
 * @typedef {{ values: Map<string, unknown>, outer?: Place, last?: Place }} Place
 */

/** What a list of fields shows, in order, and whether an arrow can go beside it. @typedef {{ row: HTMLElement, takes: boolean }[]} Rows */

const units = new Map(
  Object.entries({
    meter: { size: 1, short: 'm', of: 'length' },
    centimeter: { size: 0.01, short: 'cm', of: 'length' },
    millimeter: { size: 0.001, short: 'mm', of: 'length' },
    inch: { size: 0.0254, short: 'in', of: 'length' },
    foot: { size: 0.3048, short: 'ft', of: 'length' },
    yard: { size: 0.9144, short: 'yd', of: 'length' },
    degree: { size: Math.PI / 180, short: 'deg', of: 'angle' },
    radian: { size: 1, short: 'rad', of: 'angle' },
    unitless: { size: 1, short: '', of: 'number' },
  }),
);

/** @param {string} name */
const unit = (name) => units.get(name) ?? { size: 1, short: '', of: 'number' };

/**
 * The value of a field, looked for in the row first and then in what the row is in.
 * @param {string} id
 * @param {Place | undefined} place
 * @returns {unknown}
 */
function valueOf(id, place) {
  for (let at = place; at !== undefined; at = at.outer) if (at.values.has(id)) return at.values.get(id);
  return undefined;
}

/**
 * Whether a condition holds, or undefined when the mockup cannot tell.
 * @param {Condition} condition
 * @param {Place} place
 * @returns {boolean | undefined}
 */
export function holds(condition, place) {
  switch (condition.is) {
    case 'equal': {
      const value = valueOf(condition.id, place);
      if (value === undefined) return undefined;
      return (typeof condition.value === 'number' ? Number.parseFloat(String(value)) : value) === condition.value;
    }
    case 'not': {
      const inner = holds(condition.of, place);
      return inner === undefined ? undefined : !inner;
    }
    case 'all':
    case 'any': {
      const ends = condition.is === 'any';
      const parts = condition.of.map((part) => holds(part, place));
      return parts.includes(ends) ? ends : parts.includes(undefined) ? undefined : !ends;
    }
    default:
      return undefined;
  }
}

/**
 * The unit a quantity is shown in, when lengths are shown in `length`.
 * @param {Quantity} field
 * @param {LengthUnit} length
 */
const unitOf = ({ quantity }, length) => (quantity === 'length' ? length : quantity === 'angle' ? 'degree' : 'unitless');

/** Four decimals, and as many digits for a value that would lose them. @param {number} value @param {string} name */
const written = (value, name) => `${Number(Math.abs(value) < 0.1 ? value.toPrecision(4) : value.toFixed(4))} ${unit(name).short}`.trim();

/**
 * What a quantity starts at and its limits, in the unit it is shown in. FeatureScript may give the
 * limits in one unit only.
 * @param {Quantity} field
 * @param {LengthUnit} length
 * @returns {{ start: string, min?: number, max?: number }}
 */
export function startOf(field, length) {
  const shown = unitOf(field, length);
  const known = Object.entries(field.bounds).filter(([name]) => units.has(name));
  /** @param {'default' | 'min' | 'max'} which */
  const find = (which) => {
    const own = known.find(([name, bound]) => name === shown && bound[which] !== undefined);
    const [name, bound] = own ?? known.find((entry) => entry[1][which] !== undefined) ?? [];
    const value = bound?.[which];
    return name === undefined || value === undefined ? undefined : (value * unit(name).size) / unit(shown).size;
  };
  const start = find('default');
  const min = find('min');
  const max = find('max');
  return { start: start === undefined ? '' : written(start, shown), ...(min !== undefined && { min }), ...(max !== undefined && { max }) };
}

/**
 * What is wrong with what someone typed in a quantity. An expression such as `#width / 2` is Onshape's to judge.
 * @param {Quantity} field
 * @param {string} text
 * @param {LengthUnit} length
 * @returns {string | undefined}
 */
export function problemWith(field, text, length) {
  const shown = unitOf(field, length);
  const [, number, short] = /^\s*(-?(?:\d+\.?\d*|\.\d+))\s*([a-z]*)\s*$/i.exec(text) ?? [];
  if (number === undefined) return text.trim() === '' ? 'Enter a value.' : undefined;
  const typed = short === '' ? unit(shown) : [...units.values()].find((each) => each.short === short?.toLowerCase());
  if (typed === undefined) return undefined;
  const { of } = unit(shown);
  if (typed.of !== of)
    return of === 'number' ? 'Enter a number without a unit.' : `Enter ${of === 'angle' ? 'an angle' : 'a length'}, such as ${written(1, shown)}.`;
  const value = (Number(number) * typed.size) / unit(shown).size;
  const { min = -Infinity, max = Infinity } = startOf(field, length);
  if (field.quantity === 'integer' && !Number.isInteger(value)) return 'Enter a whole number.';
  // A limit may be typed as it is written, which rounds it.
  const rounding = (/** @type {number} */ limit) => 1e-9 * Math.abs(value) + Math.min(0.00005, 0.0005 * Math.abs(limit)) + 1e-12;
  if (value < min - rounding(min)) return `Enter ${written(min, shown)} or more.`;
  return value > max + rounding(max) ? `Enter ${written(max, shown)} or less.` : undefined;
}

/**
 * The heading of an array's row, from a template such as "#size bolt (#count)".
 * @param {ArrayField} field
 * @param {Place} row
 * @param {number} number
 */
export function rowLabel(field, row, number) {
  const label = field.itemLabel
    ?.replaceAll(/#(\w+)/g, (_, name) => {
      const value = row.values.get(`${field.id}.${name}`);
      const item = field.items.find((each) => each.kind === 'choice' && each.id === `${field.id}.${name}`);
      const option = item?.kind === 'choice' ? item.options.find((each) => each.value === value)?.label : undefined;
      return option ?? (typeof value === 'string' || typeof value === 'number' ? String(value) : '');
    })
    .replaceAll(/\[\s*\]|\(\s*\)/g, '')
    .replaceAll(/\s+/g, ' ')
    .trim();
  return label || `${field.itemName.charAt(0).toUpperCase()}${field.itemName.slice(1)} ${number}`;
}

/**
 * Makes an element. Its children are elements or plain text.
 * @template {keyof HTMLElementTagNameMap} T
 * @param {T} tag
 * @param {Record<string, string | boolean | undefined>} attributes
 * @param {(Node | string | undefined)[]} children
 * @returns {HTMLElementTagNameMap[T]}
 */
function make(tag, attributes = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== undefined && value !== false) element.setAttribute(name, value === true ? '' : value);
  }
  element.append(...children.filter((child) => child !== undefined));
  return element;
}

const icons = {
  chevron: ['m9 6 6 6-6 6'],
  close: ['M6 6l12 12', 'M18 6 6 18'],
  plus: ['M12 5v14', 'M5 12h14'],
  info: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M12 11v5', 'M12 8h.01'],
  flip: ['M4 8h15l-4-4', 'M20 16H5l4 4'],
};

/** @param {keyof typeof icons} name */
function icon(name) {
  const space = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(space, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  for (const shape of icons[name]) {
    const path = document.createElementNS(space, 'path');
    path.setAttribute('d', shape);
    svg.append(path);
  }
  return svg;
}

/** Hints for a checkbox that Onshape draws as an arrow beside the field before it. */
const flips = new Set(['OPPOSITE_DIRECTION', 'OPPOSITE_DIRECTION_CIRCULAR', 'PRIMARY_AXIS', 'SECONDARY_AXIS']);

/**
 * The row an arrow goes beside: the last one that shows, if it has a control to go beside.
 * @param {Rows} rows
 */
export function besideWhich(rows) {
  const last = rows.findLast(({ row }) => !row.hidden);
  return last?.takes ? last.row : undefined;
}

/**
 * What a field starts at. In a new row of an array, a field may take what the row before is set to.
 * @param {Field} field @param {Place} place @param {unknown} otherwise
 */
export const startIn = ({ id, hints }, { last }, otherwise) =>
  hints.includes('MATCH_LAST_ARRAY_ITEM') && last?.values.has(id) ? last.values.get(id) : otherwise;

/** @param {Item} item */
const isHidden = (item) => item.kind !== 'group' && item.hints.includes('ALWAYS_HIDDEN');

/** @param {Item} item @returns {boolean} */
const hasLength = (item) => ('items' in item ? item.items.some(hasLength) : item.kind === 'quantity' && item.quantity === 'length');

class Page {
  /** @type {LengthUnit} */
  length = 'inch';
  /** What to bring up to date after a change, by the place it belongs to. @type {{ place: Place, update: () => void }[]} */
  watchers = [];
  ids = 0;

  /** @param {Dialog} dialog @param {HTMLElement} root */
  constructor(dialog, root) {
    this.dialog = dialog;
    this.root = root;
  }

  /** Draws the dialog as it is when someone adds the feature. */
  draw() {
    this.watchers = [];
    const { title, description, items, notes } = this.dialog;
    const fields = make('div', { class: 'items' });
    this.items(items, { values: new Map() }, fields);
    const isEmpty = fields.childElementCount === 0;
    if (isEmpty) fields.append(make('p', { class: 'muted' }, 'This feature asks for nothing.'));
    const reset = make('button', { type: 'button', class: 'button' }, 'Reset');
    reset.addEventListener('click', () => {
      this.draw();
      /** @type {HTMLElement | null} */ (this.root.querySelector('footer button'))?.focus();
    });
    const lengths = items.some(hasLength)
      ? this.segments(
          'Lengths in',
          this.length,
          [
            ['inch', 'in'],
            ['millimeter', 'mm'],
          ],
          (chosen) => {
            this.length = /** @type {LengthUnit} */ (chosen);
            this.refresh();
          },
        )
      : undefined;
    this.root.replaceChildren(
      make(
        'section',
        { class: 'panel', 'aria-labelledby': 'title' },
        make('header', {}, make('h1', { id: 'title' }, title), description ? make('p', { class: 'muted' }, description) : undefined),
        fields,
        make('footer', {}, make('span', { class: 'muted' }, 'Mockup'), lengths, isEmpty ? undefined : reset),
      ),
    );
    if (notes.length > 0) {
      this.root.append(
        make(
          'details',
          { class: 'notes' },
          make('summary', {}, icon('chevron'), `What differs in Onshape (${notes.length})`),
          make('ul', {}, ...notes.map((note) => make('li', {}, note))),
        ),
      );
    }
    this.refresh();
  }

  refresh() {
    for (const { update } of this.watchers) update();
  }

  /** @param {Place} place @param {() => void} update */
  watch(place, update) {
    this.watchers.push({ place, update });
  }

  /** @param {Place} place @param {string} id @param {unknown} value */
  set(place, id, value) {
    place.values.set(id, value);
    this.refresh();
  }

  /** Hides an element while its condition does not hold. @param {HTMLElement} element @param {Item} item @param {Place} place */
  showWhen(element, { shownWhen }, place) {
    if (shownWhen !== undefined) this.watch(place, () => (element.hidden = holds(shownWhen, place) === false));
  }

  /** @param {Item[]} items @param {Place} place @param {HTMLElement} into */
  items(items, place, into) {
    /** @type {Map<string, Group>} */
    const driven = new Map();
    for (const item of items) if (item.kind === 'group' && item.drivenBy !== undefined) driven.set(item.drivenBy, item);
    /** @type {Map<Group, Field>} */
    const drivers = new Map();
    /** What came before since the last group, for an arrow that belongs beside a control. @type {Rows} */
    let before = [];
    for (const item of items) {
      if (item.kind === 'group') {
        into.append(this.group(item, drivers.get(item), place));
        before = [];
        continue;
      }
      const group = item.kind === 'checkbox' ? driven.get(item.id) : undefined;
      if (group !== undefined && !isHidden(item)) {
        drivers.set(group, item);
        place.values.set(item.id, startIn(item, place, item.kind === 'checkbox' && item.default));
        continue;
      }
      // A hidden field still has a value, which conditions may read.
      const row = this.field(item, place, isHidden(item) ? [] : [...before]);
      if (isHidden(item)) continue;
      into.append(row);
      before.push({ row, takes: ['quantity', 'query', 'choice', 'anything', 'text'].includes(item.kind) });
    }
  }

  /** @param {Group} group @param {Field | undefined} driver @param {Place} place */
  group(group, driver, place) {
    const body = make('div', { class: 'items', id: this.id() });
    const toggle = make(
      'button',
      { type: 'button', class: 'heading', 'aria-controls': body.id },
      icon('chevron'),
      make('span', {}, driver?.label ?? group.label),
    );
    const header = make('div', { class: 'row' }, toggle);
    const section = make('section', { class: 'group' }, header, body);
    let open = !group.collapsed;
    if (driver !== undefined) {
      const turn = this.toggle(
        driver.label,
        () => place.values.get(driver.id) === true,
        (on) => {
          open = on;
          this.set(place, driver.id, on);
        },
        place,
      );
      header.append(turn);
      if (place.values.get(driver.id) === true) open = true;
    }
    toggle.addEventListener('click', () => {
      open = !open;
      this.refresh();
    });
    this.items(group.items, place, body);
    this.watch(place, () => {
      const allowed = group.shownWhen === undefined || holds(group.shownWhen, place) !== false;
      // The checkbox that turns a group on stays while the group itself is off.
      const above = driver === undefined ? group.shownWhen : driver.shownWhen;
      section.hidden = above !== undefined && holds(above, place) === false;
      const on = allowed && (driver === undefined || place.values.get(driver.id) === true);
      body.hidden = !open || !on;
      toggle.disabled = !on;
      toggle.setAttribute('aria-expanded', String(!body.hidden));
    });
    return section;
  }

  id() {
    this.ids += 1;
    return `f${this.ids}`;
  }

  /**
   * One field's row. An arrow goes beside the control before it when one shows, and its own row then hides.
   * @param {Field} field @param {Place} place @param {Rows} before
   * @returns {HTMLElement}
   */
  field(field, place, before) {
    if (field.kind === 'array') return this.array(field, place);
    const name = this.id();
    const isFlip = field.kind === 'checkbox' && field.hints.some((hint) => flips.has(hint));
    const control = isFlip ? this.flip(field, place, name) : this.control(field, place, name);
    if (field.hints.includes('READ_ONLY'))
      for (const each of [control, ...control.querySelectorAll('input, select, button')]) each.setAttribute('disabled', '');
    const isWide = field.kind === 'choice' && field.hints.includes('HORIZONTAL_ENUM');
    const row = make('div', { class: isWide || field.kind === 'button' ? 'row wide' : 'row' });
    if (field.kind !== 'button' && !isWide)
      row.append(make('div', { class: 'label' }, make('label', { for: name, id: `${name}l` }, field.label), this.about(field, row)));
    const own = make('div', { class: 'control' }, control);
    row.append(own);
    this.showWhen(row, field, place);
    if (isFlip) {
      this.watch(place, () => {
        const shows = field.shownWhen === undefined || holds(field.shownWhen, place) !== false;
        const beside = besideWhich(before)?.querySelector('.control') ?? own;
        control.hidden = !shows;
        row.hidden = !shows || beside !== own;
        // Moving it takes the focus off it, so it moves only when it must.
        if (control.parentElement !== beside) beside.append(control);
      });
    }
    return row;
  }

  /** The button that opens what a field says about itself. @param {Field} field @param {HTMLElement} row */
  about(field, row) {
    const accepts = field.kind === 'query' ? field.filter : undefined;
    if (field.description === undefined && accepts === undefined) return undefined;
    const text = make(
      'div',
      { class: 'about muted', id: this.id(), hidden: true },
      field.description,
      accepts === undefined ? undefined : make('div', {}, 'Accepts ', make('code', {}, accepts)),
    );
    const button = make(
      'button',
      { type: 'button', class: 'small', 'aria-label': `About ${field.label}`, 'aria-expanded': 'false', 'aria-controls': text.id },
      icon('info'),
    );
    button.addEventListener('click', () => {
      text.hidden = !text.hidden;
      button.setAttribute('aria-expanded', String(!text.hidden));
      if (!text.hidden) row.append(text);
    });
    return button;
  }

  /** @param {Exclude<Field, ArrayField>} field @param {Place} place @param {string} id @returns {HTMLElement} */
  control(field, place, id) {
    switch (field.kind) {
      case 'checkbox':
        place.values.set(field.id, startIn(field, place, field.default));
        return this.toggle(
          field.label,
          () => place.values.get(field.id) === true,
          (on) => this.set(place, field.id, on),
          place,
          id,
        );
      case 'choice': {
        const chosen = /** @type {string | undefined} */ (startIn(field, place, field.default));
        place.values.set(field.id, chosen);
        /** @type {[string, string][]} */
        const options = field.options.map(({ value, label }) => [value, label]);
        const choose = (/** @type {string} */ value) => this.set(place, field.id, value);
        if (field.hints.includes('HORIZONTAL_ENUM')) return this.segments(field.label, chosen ?? '', options, choose);
        return this.select(options, chosen, choose, { id });
      }
      case 'quantity':
        return this.quantity(field, place, id);
      case 'text':
      case 'anything': {
        const start = String(startIn(field, place, field.default));
        place.values.set(field.id, start);
        const input = make('input', { id, type: 'text', autocomplete: 'off', placeholder: field.kind === 'anything' ? 'Any value' : undefined });
        if (field.kind === 'text' && field.maxLength !== undefined && field.maxLength >= 0) input.maxLength = field.maxLength;
        input.value = start;
        input.addEventListener('input', () => this.set(place, field.id, input.value));
        return input;
      }
      case 'lookup': {
        const levels = make('div', { class: 'levels', role: 'group', 'aria-labelledby': `${id}l` });
        if (field.table === undefined) levels.append(make('span', { class: 'slot' }, 'Its choices are missing'));
        else this.level(field.table, levels);
        return levels;
      }
      case 'query':
        return make('span', { class: 'slot' }, field.most === undefined ? 'Any number of picks' : field.most === 1 ? 'One pick' : `Up to ${field.most} picks`);
      case 'button':
        return make('button', { type: 'button', class: 'button' }, field.label);
      default:
        return make('span', { class: 'slot' }, field.type);
    }
  }

  /** @param {Quantity} field @param {Place} place @param {string} id */
  quantity(field, place, id) {
    const input = make('input', { id, type: 'text', autocomplete: 'off', inputmode: 'text' });
    const error = make('div', { class: 'error', id: `${id}e`, hidden: true });
    const first = startOf(field, this.length).start;
    input.value = String(startIn(field, place, first));
    let touched = input.value !== first;
    let checkedIn = this.length;
    const check = () => {
      const problem = problemWith(field, input.value, this.length);
      error.textContent = problem ?? '';
      error.hidden = problem === undefined;
      input.setAttribute('aria-invalid', String(problem !== undefined));
      if (problem === undefined) input.removeAttribute('aria-describedby');
      else input.setAttribute('aria-describedby', error.id);
    };
    input.addEventListener('input', () => {
      touched = true;
      this.set(place, field.id, input.value);
    });
    input.addEventListener('change', check);
    place.values.set(field.id, input.value);
    this.watch(place, () => {
      const changed = checkedIn !== this.length;
      checkedIn = this.length;
      if (touched) {
        // A number without a unit, and the limits in a message, follow the unit shown.
        if (changed) check();
        return;
      }
      input.value = startOf(field, this.length).start;
      place.values.set(field.id, input.value);
    });
    return make('div', { class: 'quantity' }, input, error);
  }

  /** One dropdown of a lookup table, with those its choice leads to after it. @param {LookupLevel} level @param {HTMLElement} into */
  level(level, into) {
    const rest = make('div', { class: 'levels' });
    const follow = (/** @type {string | undefined} */ value) => {
      rest.replaceChildren();
      const next = level.options.find((option) => option.value === value)?.next;
      if (next !== undefined) this.level(next, rest);
    };
    /** @type {[string, string][]} */
    const options = level.options.map(({ value }) => [value, value]);
    const chosen = level.default ?? level.options[0]?.value;
    into.append(this.select(options, chosen, follow, { 'aria-label': level.label || 'Choice' }), rest);
    follow(chosen);
  }

  /**
   * @param {[string, string][]} options @param {string | undefined} chosen @param {(value: string) => void} choose
   * @param {Record<string, string>} attributes
   */
  select(options, chosen, choose, attributes) {
    const select = make('select', attributes, ...options.map(([value, label]) => make('option', { value }, label)));
    if (chosen !== undefined) select.value = chosen;
    select.addEventListener('change', () => choose(select.value));
    return select;
  }

  /** @param {string} label @param {string} chosen @param {[string, string][]} options @param {(value: string) => void} choose */
  segments(label, chosen, options, choose) {
    const name = this.id();
    return make(
      'div',
      { class: 'segments', role: 'radiogroup', 'aria-label': label },
      ...options.map(([value, text]) => {
        const input = make('input', { type: 'radio', name });
        input.checked = value === chosen;
        input.addEventListener('change', () => choose(value));
        return make('label', {}, input, make('span', {}, text));
      }),
    );
  }

  /**
   * @param {string} label @param {() => boolean} isOn @param {(on: boolean) => void} turn @param {Place} place @param {string} [id]
   */
  toggle(label, isOn, turn, place, id) {
    const button = make('button', { type: 'button', role: 'switch', class: 'switch', 'aria-label': label, id }, make('span', {}));
    button.addEventListener('click', () => turn(!isOn()));
    this.watch(place, () => button.setAttribute('aria-checked', String(isOn())));
    return button;
  }

  /** @param {Field & { kind: 'checkbox' }} field @param {Place} place @param {string} id */
  flip(field, place, id) {
    place.values.set(field.id, startIn(field, place, field.default));
    const button = make('button', { type: 'button', class: 'flip', id }, icon('flip'), make('span', { class: 'tip' }, field.label));
    button.addEventListener('click', () => this.set(place, field.id, place.values.get(field.id) !== true));
    this.watch(place, () => button.setAttribute('aria-pressed', String(place.values.get(field.id) === true)));
    return button;
  }

  /** @param {ArrayField} field @param {Place} place */
  array(field, place) {
    const rows = make('ul', { class: 'rows' });
    const add = make('button', { type: 'button', class: 'button' }, icon('plus'), `Add ${field.itemName}`);
    const about = make('div', { class: 'row' });
    about.append(make('div', { class: 'label' }, make('span', {}, field.label), this.about(field, about)), add);
    const section = make('section', { class: 'array', 'aria-label': field.label }, about, rows);
    /** @type {Place[]} */
    const shown = [];
    const append = () => {
      /** @type {Place} */
      const row = { values: new Map(), outer: place, last: shown.at(-1) };
      const heading = make('span', { class: 'label' });
      const remove = make('button', { type: 'button', class: 'small' }, icon('close'));
      const body = make('div', { class: 'items' });
      const item = make('li', {}, make('div', { class: 'row' }, heading, remove), body);
      remove.addEventListener('click', () => {
        shown.splice(shown.indexOf(row), 1);
        this.watchers = this.watchers.filter((watcher) => !isInside(watcher.place, row));
        item.remove();
        add.focus();
        this.refresh();
      });
      this.items(field.items, row, body);
      delete row.last;
      this.watch(row, () => {
        const label = rowLabel(field, row, shown.indexOf(row) + 1);
        heading.textContent = label;
        remove.setAttribute('aria-label', `Remove ${label}`);
      });
      shown.push(row);
      rows.append(item);
    };
    add.addEventListener('click', () => {
      append();
      this.refresh();
    });
    // One row to start with, so that a look at the page shows what a row asks for.
    append();
    this.showWhen(section, field, place);
    return section;
  }
}

/** @param {Place | undefined} place @param {Place} row */
function isInside(place, row) {
  for (let at = place; at !== undefined; at = at.outer) if (at === row) return true;
  return false;
}

// Tests bring this file in without a page.
if (typeof document !== 'undefined') {
  const data = document.getElementById('dialog')?.textContent ?? '{}';
  const root = document.querySelector('main');
  if (root) new Page(JSON.parse(data), root).draw();
}
