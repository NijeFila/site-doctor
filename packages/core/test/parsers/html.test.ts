import { describe, expect, it } from 'vitest';
import { parseHtml } from '../../src/parsers/html.js';

describe('parseHtml', () => {
  it('ignores <title> and <script> elements inside inline SVG', () => {
    const doc = parseHtml(
      '<!doctype html><html><head><title>Shop</title></head><body>' +
        '<svg viewBox="0 0 10 10"><title>Logo</title><script href="x.js"></script></svg>' +
        '<math><mi>x</mi></math><h1>Welcome</h1></body></html>',
    );
    expect(doc.titles).toEqual(['Shop']);
    expect(doc.scriptCount).toBe(0);
    expect(doc.headings).toEqual([{ level: 1, text: 'Welcome' }]);
  });

  it('treats template contents as inert unless they declare a shadow root', () => {
    const doc = parseHtml(
      '<!doctype html><html><head><title>Page</title></head><body>' +
        '<template><title>Row</title><h2>Hidden</h2><img src="http://cdn.example/a.png"></template>' +
        '<div><template shadowrootmode="open"><h2>Shown</h2><p>visible words</p></template></div>' +
        '</body></html>',
    );
    expect(doc.titles).toEqual(['Page']);
    expect(doc.headings).toEqual([{ level: 2, text: 'Shown' }]);
    expect(doc.resources).toEqual([]);
    expect(doc.text.sample).toContain('visible words');
  });

  it('still reads metadata that a parser moves into the body', () => {
    const doc = parseHtml(
      '<!doctype html><html><head></head><body><p>x</p><title>Late</title>' +
        '<meta name="description" content="d"></body></html>',
    );
    expect(doc.titles).toEqual(['Late']);
    expect(doc.metas[0]).toMatchObject({ name: 'description', inHead: false });
  });
});
