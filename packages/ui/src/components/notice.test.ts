import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Empty } from './empty.tsx';
import { Notice } from './notice.tsx';

describe('Notice', () => {
  it('reads an error out at once, in the error colour', () => {
    const html = renderToStaticMarkup(h(Notice, { tone: 'error' }, 'Could not save.'));
    expect(html).toContain('role="alert"');
    expect(html).toContain('text-destructive');
    expect(html).toContain('Could not save.');
  });

  it('shows a warning with its icon, so colour is not the only sign, and reads it out only when asked', () => {
    const html = renderToStaticMarkup(h(Notice, { tone: 'warning' }, 'Turned off.'));
    expect(html).not.toContain('role=');
    expect(renderToStaticMarkup(h(Notice, { tone: 'warning', role: 'status' }, 'Turned off.'))).toContain('role="status"');
    expect(html).toContain('text-warning');
    expect(html).toMatch(/<svg[^>]*aria-hidden/);
  });
});

describe('Empty', () => {
  it('says what goes here, how it gets here, and offers the action', () => {
    const html = renderToStaticMarkup(h(Empty, { heading: 'No tabs are open', line: 'A tab holds one page.', action: h('button', null, 'New tab') }));
    expect(html).toMatch(/font-semibold[^>]*>No tabs are open</);
    expect(html).toContain('A tab holds one page.');
    expect(html).toContain('<button>New tab</button>');
  });
});
