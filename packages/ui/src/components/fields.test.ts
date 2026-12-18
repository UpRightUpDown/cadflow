import { Search } from 'lucide-react';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Checkbox } from './checkbox.tsx';
import { ColorField, hexToHsv, hsvToHex, parseColor, pick, settled, shownColor, type Picker, type PickerAction } from './color-field.tsx';
import { Input } from './input.tsx';
import { addItem, ListField } from './list-field.tsx';
import { NumberField } from './number-field.tsx';
import { TooltipProvider } from './tooltip.tsx';

const noop = () => {};

describe('NumberField', () => {
  it('reads its unit to a screen reader as part of the field', () => {
    const html = renderToStaticMarkup(h(NumberField, { id: 'gap', unit: 'mm', defaultValue: '0.2' }));
    const describedBy = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(describedBy).toBeTruthy();
    expect(html).toContain(`id="${describedBy}"`);
    expect(html).toMatch(/>mm</);
  });

  it('keeps the unit when the screen points the field at its own note too', () => {
    const html = renderToStaticMarkup(h(NumberField, { unit: 'mm', 'aria-describedby': 'gap-error' }));
    expect(html).toMatch(/aria-describedby="gap-error [^"]+"/);
  });

  it('draws no unit when it has none', () => {
    expect(renderToStaticMarkup(h(NumberField, {}))).not.toContain('aria-describedby');
  });
});

describe('Checkbox', () => {
  it('is a checkbox that says whether it is ticked', () => {
    const html = renderToStaticMarkup(h(Checkbox, { checked: true, 'aria-label': 'ISO' }));
    expect(html).toContain('role="checkbox"');
    expect(html).toContain('aria-checked="true"');
  });
});

describe('ColorField', () => {
  it('takes the hex forms people type, and nothing else', () => {
    expect(parseColor('#E0792F')).toBe('#e0792f');
    expect(parseColor(' e0792f ')).toBe('#e0792f');
    expect(parseColor('#f80')).toBe('#ff8800');
    expect(parseColor('orange')).toBeNull();
    expect(parseColor('#e0792')).toBeNull();
  });

  it('turns a color into hue, saturation and brightness and back without drifting', () => {
    expect(hexToHsv('#ff0000')).toEqual({ h: 0, s: 1, v: 1 });
    expect(hexToHsv('#000000')).toEqual({ h: 0, s: 0, v: 0 });
    expect(hsvToHex({ h: 120, s: 1, v: 1 })).toBe('#00ff00');
    expect(hsvToHex({ h: 240, s: 0.5, v: 0.5 })).toBe('#404080');
    for (const hex of ['#e0792f', '#3366cc', '#ffffff', '#123456', '#808080']) expect(hsvToHex(hexToHsv(hex))).toBe(hex);
  });

  it('reads a color in any form the hex box takes, and anything else as black', () => {
    expect(hexToHsv('#f80')).toEqual(hexToHsv('#ff8800'));
    expect(hexToHsv('#E0792F')).toEqual(hexToHsv('#e0792f'));
    expect(hexToHsv('red')).toEqual({ h: 0, s: 0, v: 0 });
  });

  it("opens cadflow's own picker from a swatch and shows the hex beside it", () => {
    const html = renderToStaticMarkup(h(ColorField, { id: 'mark', value: '#e0792f', onValueChange: noop }));
    expect(html).not.toContain('type="color"');
    expect(html).toMatch(/<button[^>]*aria-label="Pick a color"[^>]*aria-haspopup="dialog"|<button[^>]*aria-haspopup="dialog"[^>]*aria-label="Pick a color"/);
    expect(html).toMatch(/id="mark"[^>]*value="#e0792f"|value="#e0792f"[^>]*id="mark"/);
  });
});

const closed = (value: string): Picker => ({ open: false, hsv: hexToHsv(value), moved: false, pending: null });
// Runs the person's actions against a screen that keeps `value` as it is, and answers what was sent.
const run = (value: string, actions: PickerAction[], from = closed(value)) => {
  let picker = from;
  const sent: string[] = [];
  for (const action of actions) {
    const next = pick(settled(picker, value), action, value);
    picker = next.picker;
    if (next.send) sent.push(next.send);
  }
  return { picker: settled(picker, value), sent };
};

describe('the color picker', () => {
  const green = hexToHsv('#2f9e6a');
  const blue = hexToHsv('#3366cc');

  it('shows a drag as it goes and sends one color when it lets go', () => {
    const during = run('#e0792f', [{ type: 'open' }, { type: 'move', to: blue }, { type: 'move', to: green }]);
    expect(during.sent).toEqual([]);
    expect(shownColor(during.picker, '#e0792f')).toBe('#2f9e6a');
    expect(run('#e0792f', [{ type: 'open' }, { type: 'move', to: blue }, { type: 'let go', to: green }]).sent).toEqual(['#2f9e6a']);
  });

  it('sends a color moved by keys when the picker closes, and nothing when it did not move', () => {
    expect(run('#e0792f', [{ type: 'open' }, { type: 'move', to: blue }, { type: 'move', to: green }, { type: 'close' }]).sent).toEqual(['#2f9e6a']);
    expect(run('#e0792f', [{ type: 'open' }, { type: 'close' }]).sent).toEqual([]);
    expect(run('#e0792f', [{ type: 'open' }, { type: 'let go', to: green }, { type: 'close' }]).sent).toEqual(['#2f9e6a']);
    // Moved back to the first color before the screen answers, it sends that color again.
    expect(run('#e0792f', [{ type: 'open' }, { type: 'let go', to: green }, { type: 'move', to: hexToHsv('#e0792f') }, { type: 'close' }]).sent).toEqual([
      '#2f9e6a',
      '#e0792f',
    ]);
  });

  it('keeps its own color while open, whatever value comes from outside', () => {
    const { picker } = run('#e0792f', [{ type: 'open' }, { type: 'move', to: green }]);
    expect(shownColor(settled(picker, '#000000'), '#000000')).toBe('#2f9e6a');
  });

  it('never undoes a change from outside when it closes with nothing new', () => {
    const untouched = run('#e0792f', [{ type: 'open' }]).picker;
    expect(run('#000000', [{ type: 'close' }], untouched).sent).toEqual([]);
    const sent = run('#e0792f', [{ type: 'open' }, { type: 'let go', to: green }]).picker;
    expect(run('#3366cc', [{ type: 'close' }], sent).sent).toEqual([]);
    // A key step that changes nothing, such as ArrowUp at full brightness, is no move.
    const still = run('#ff0000', [{ type: 'open' }, { type: 'move', to: { h: 0, s: 1, v: 1 } }]).picker;
    expect(run('#000000', [{ type: 'close' }], still).sent).toEqual([]);
  });

  it('shows the color it sent until the screen answers, then whatever value says', () => {
    const { picker } = run('#e0792f', [{ type: 'open' }, { type: 'let go', to: green }, { type: 'close' }]);
    expect(shownColor(picker, '#e0792f')).toBe('#2f9e6a');
    expect(shownColor(settled(picker, '#2f9e6a'), '#2f9e6a')).toBe('#2f9e6a');
    // A Reset back to the first color, once the answer came, shows the reset color.
    expect(shownColor(settled(settled(picker, '#2f9e6a'), '#e0792f'), '#e0792f')).toBe('#e0792f');
  });

  it('opens on the color shown, keeping the hue of a gray it was dragged to', () => {
    const opened = run('#e0792f', [{ type: 'open' }]).picker;
    expect(hsvToHex(opened.hsv)).toBe('#e0792f');
    const gray = { h: 200, s: 0, v: 0.5 };
    const { picker } = run('#e0792f', [{ type: 'open' }, { type: 'let go', to: gray }, { type: 'close' }, { type: 'open' }]);
    expect(picker.hsv).toEqual(gray);
  });

  it('sends nothing for a drag let go of after the picker closed', () => {
    expect(run('#e0792f', [{ type: 'open' }, { type: 'close' }, { type: 'let go', to: green }]).sent).toEqual([]);
  });

  it('sends a typed color, open or closed, unless it is the one kept', () => {
    expect(run('#e0792f', [{ type: 'type', color: '#2f9e6a' }]).sent).toEqual(['#2f9e6a']);
    expect(run('#e0792f', [{ type: 'type', color: '#e0792f' }]).sent).toEqual([]);
    const open = run('#e0792f', [{ type: 'open' }, { type: 'type', color: '#2f9e6a' }]);
    expect(open.sent).toEqual(['#2f9e6a']);
    expect(shownColor(open.picker, '#e0792f')).toBe('#2f9e6a');
  });
});

describe('ListField', () => {
  it('adds a trimmed item once', () => {
    expect(addItem(['BP-'], '  VND_ ')).toEqual(['BP-', 'VND_']);
    const items = ['BP-'];
    expect(addItem(items, 'BP-')).toBe(items);
    expect(addItem(items, '   ')).toBe(items);
  });

  it('names each remove button after its item', () => {
    const html = renderToStaticMarkup(h(TooltipProvider, null, h(ListField, { items: ['BP-', 'ISO'], onItemsChange: noop })));
    expect(html).toContain('aria-label="Remove BP-"');
    expect(html).toContain('aria-label="Remove ISO"');
    expect(html).toContain('placeholder="Add…"');
  });
});

describe('Input', () => {
  it('draws a leading icon inside the field, with room for it', () => {
    const html = renderToStaticMarkup(h(Input, { icon: Search, 'aria-label': 'Search' }));
    expect(html).toMatch(/<svg[^>]*aria-hidden/);
    expect(html).toMatch(/<input[^>]*class="[^"]*\bpl-7\b/);
  });

  it('is a bare input without an icon', () => {
    expect(renderToStaticMarkup(h(Input, {}))).toMatch(/^<input/);
  });

  it("takes the address bar's filled look as a variant", () => {
    expect(renderToStaticMarkup(h(Input, { variant: 'address' }))).toMatch(/class="[^"]*\bbg-field\b/);
  });
});
