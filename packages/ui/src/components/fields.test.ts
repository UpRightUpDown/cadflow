import { Search } from 'lucide-react';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Checkbox } from './checkbox.tsx';
import { ColorField, hexToHsv, hsvToHex, parseColor } from './color-field.tsx';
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

  it("keeps the unit when the screen points the field at its own note too", () => {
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

  it('turns a colour into hue, saturation and brightness and back without drifting', () => {
    expect(hexToHsv('#ff0000')).toEqual({ h: 0, s: 1, v: 1 });
    expect(hexToHsv('#000000')).toEqual({ h: 0, s: 0, v: 0 });
    expect(hsvToHex({ h: 120, s: 1, v: 1 })).toBe('#00ff00');
    expect(hsvToHex({ h: 240, s: 0.5, v: 0.5 })).toBe('#404080');
    for (const hex of ['#e0792f', '#3366cc', '#ffffff', '#123456', '#808080']) expect(hsvToHex(hexToHsv(hex))).toBe(hex);
  });

  it('reads a colour in any form the hex box takes, and anything else as black', () => {
    expect(hexToHsv('#f80')).toEqual(hexToHsv('#ff8800'));
    expect(hexToHsv('#E0792F')).toEqual(hexToHsv('#e0792f'));
    expect(hexToHsv('red')).toEqual({ h: 0, s: 0, v: 0 });
  });

  it("opens cadflow's own picker from a swatch and shows the hex beside it", () => {
    const html = renderToStaticMarkup(h(ColorField, { id: 'mark', value: '#e0792f', onValueChange: noop }));
    expect(html).not.toContain('type="color"');
    expect(html).toMatch(/<button[^>]*aria-label="Pick a colour"[^>]*aria-haspopup="dialog"|<button[^>]*aria-haspopup="dialog"[^>]*aria-label="Pick a colour"/);
    expect(html).toMatch(/id="mark"[^>]*value="#e0792f"|value="#e0792f"[^>]*id="mark"/);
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
