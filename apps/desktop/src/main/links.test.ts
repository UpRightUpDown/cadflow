import { describe, expect, it } from 'vitest';
import { bookmarklet, desktopEntry, linkIn, readLink } from './links.ts';

const doc = 'https://cad.onshape.com/documents/0123456789abcdef01234567/w/0123456789abcdef01234567/e/0123456789abcdef01234567';
const link = (url: string) => `cadflow://open?url=${encodeURIComponent(url)}`;

describe('readLink', () => {
  it('opens the Onshape address a link carries', () => {
    expect(readLink(link(doc))).toEqual({ url: doc });
    expect(readLink(link('https://acme.onshape.com/documents'))).toEqual({ url: 'https://acme.onshape.com/documents' });
    expect(readLink(link('https://onshape.com/'))).toEqual({ url: 'https://onshape.com/' });
  });

  it('refuses any address that is not Onshape over https', () => {
    for (const url of ['https://example.com/', 'http://cad.onshape.com/documents', 'https://cad.onshape.com.example.com/', 'https://evilonshape.com/', 'javascript:alert(1)', 'file:///etc/passwd', 'not an address']) {
      expect(readLink(link(url))).toHaveProperty('problem');
    }
  });

  it('refuses a link that carries no address', () => {
    expect(readLink('cadflow://open')).toHaveProperty('problem');
    expect(readLink('cadflow://somethingelse?url=x')).toHaveProperty('problem');
    expect(readLink(`https://open/?url=${encodeURIComponent(doc)}`)).toHaveProperty('problem');
  });

  it('reads the link whatever its case', () => {
    expect(readLink(`CADFLOW://OPEN?url=${encodeURIComponent(doc)}`)).toEqual({ url: doc });
  });
});

describe('linkIn', () => {
  it('finds the cadflow link among the arguments a start was given', () => {
    expect(linkIn(['C:\\cadflow\\cadflow.exe', '--allow-file-access-from-files', link(doc)])).toBe(link(doc));
    expect(linkIn(['/usr/bin/cadflow', 'CADFLOW://open?url=x'])).toBe('CADFLOW://open?url=x');
    expect(linkIn(['C:\\cadflow\\cadflow.exe', '--', link(doc), '--gpu-launcher=calc.exe'])).toBe(link(doc));
    expect(linkIn(['/usr/bin/cadflow'])).toBeUndefined();
  });
});

describe('bookmarklet', () => {
  it('sends the page it is clicked on as a cadflow link', () => {
    let sent = '';
    const location = {
      get href() {
        return doc;
      },
      set href(value: string) {
        sent = value;
      },
    };
    new Function('location', decodeURIComponent(bookmarklet.slice('javascript:'.length)))(location);
    expect(readLink(sent)).toEqual({ url: doc });
  });
});

describe('desktopEntry', () => {
  it('starts cadflow with the link, quoting the path as the desktop entry rules ask', () => {
    const entry = desktopEntry('/home/a b/cad"flow$%.AppImage');
    expect(entry).toContain('Exec="/home/a b/cad\\\\"flow\\\\$%%.AppImage" %u\n');
    expect(entry).toContain('MimeType=x-scheme-handler/cadflow;\n');
    expect(entry).toContain('NoDisplay=true\n');
  });
});
