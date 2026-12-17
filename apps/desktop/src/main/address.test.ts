import { describe, expect, it } from 'vitest';
import { addressFor, pageAddress } from './address.ts';

describe('addressFor', () => {
  it('goes to a full address as it is', () => {
    expect(addressFor('https://cad.onshape.com/documents', 'google')).toBe('https://cad.onshape.com/documents');
    expect(addressFor('  http://example.com/a?b=c  ', 'google')).toBe('http://example.com/a?b=c');
  });

  it('adds https to a bare host, and http to this computer', () => {
    expect(addressFor('example.com', 'google')).toBe('https://example.com/');
    expect(addressFor('en.wikipedia.org/wiki/Gear', 'google')).toBe('https://en.wikipedia.org/wiki/Gear');
    expect(addressFor('localhost:5173', 'google')).toBe('http://localhost:5173/');
    expect(addressFor('127.0.0.1:8080/x', 'google')).toBe('http://127.0.0.1:8080/x');
  });

  it('searches for words, with the chosen search engine', () => {
    expect(addressFor('spur gear module', 'google')).toBe('https://www.google.com/search?q=spur%20gear%20module');
    expect(addressFor('M3 bolt', 'duckduckgo')).toBe('https://duckduckgo.com/?q=M3%20bolt');
    expect(addressFor('fillet', 'bing')).toBe('https://www.bing.com/search?q=fillet');
  });

  it('searches for anything that is not a web address, such as javascript: or file:', () => {
    expect(addressFor('javascript:alert(1)', 'google')).toBe('https://www.google.com/search?q=javascript%3Aalert(1)');
    expect(addressFor('file:///C:/secret.txt', 'google')).toMatch(/^https:\/\/www\.google\.com\/search\?q=/);
  });
});

describe('pageAddress', () => {
  const document = 'https://cad.onshape.com/documents/0123456789abcdef01234567/w/0123456789abcdef01234567/e/0123456789abcdef01234567';
  it('is the address of a page that loaded', () => {
    expect(pageAddress({ getURL: () => document, mainFrame: { origin: 'https://cad.onshape.com' } })).toBe(document);
  });

  it('is none for the error page of a load that failed, which Chromium shows under the address it tried', () => {
    expect(pageAddress({ getURL: () => document, mainFrame: { origin: 'null' } })).toBe('');
  });

  it('is still the address of a crashed tab, whose frame is disposed until it loads again', () => {
    const dropped = {
      getURL: () => document,
      get mainFrame(): { origin: string } {
        throw new Error('Render frame was disposed before WebFrameMain could be accessed');
      },
    };
    expect(pageAddress(dropped)).toBe(document);
  });
});
