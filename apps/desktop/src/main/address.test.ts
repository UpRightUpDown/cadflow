import { describe, expect, it } from 'vitest';
import { addressFor } from './address.ts';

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
