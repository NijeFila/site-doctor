import { describe, expect, it } from 'vitest';
import { evaluateRobots, parseRobots, patternMatches } from '../../src/parsers/robots.js';
import { parseSitemap } from '../../src/parsers/sitemap.js';
import { XmlRejectedError } from '../../src/parsers/xml.js';

describe('robots.txt (RFC 9309)', () => {
  const robots = parseRobots(
    [
      'User-agent: *',
      'Disallow: /private/',
      'Allow: /private/public',
      '',
      'User-agent: GPTBot',
      'User-agent: CCBot',
      'Disallow: /',
      '',
      'User-agent: googlebot',
      'Disallow: /search',
      'Disallow: /*.pdf$',
      'Sitemap: https://example.com/sitemap.xml',
      'Crawl-delay: 5',
      'Nonsense line',
    ].join('\n'),
  );

  it('groups consecutive user-agent lines', () => {
    expect(robots.groups.map((g) => g.agents)).toEqual([['*'], ['gptbot', 'ccbot'], ['googlebot']]);
    expect(robots.sitemaps).toEqual(['https://example.com/sitemap.xml']);
    expect(robots.warnings).toEqual([{ line: 14, text: 'Nonsense line', reason: 'syntax' }]);
  });

  it('uses the longest matching rule and prefers allow on ties', () => {
    expect(evaluateRobots(robots, 'SomeBot', '/private/x').allowed).toBe(false);
    expect(evaluateRobots(robots, 'SomeBot', '/private/public/page').allowed).toBe(true);
    const tie = parseRobots('User-agent: *\nDisallow: /a\nAllow: /a');
    expect(evaluateRobots(tie, 'x', '/a').allowed).toBe(true);
  });

  it('applies a named group instead of * and matches tokens case-insensitively', () => {
    expect(evaluateRobots(robots, 'Googlebot', '/private/x')).toMatchObject({
      allowed: true,
      matchedBy: 'agent',
    });
    expect(evaluateRobots(robots, 'ccbot', '/')).toMatchObject({ allowed: false });
    expect(evaluateRobots(robots, 'Googlebot', '/search?q=1').rule?.line).toBe(10);
  });

  it('supports * and $ in patterns', () => {
    expect(patternMatches('/*.pdf$', '/docs/a.pdf')).toBe(true);
    expect(patternMatches('/*.pdf$', '/docs/a.pdf?x=1')).toBe(false);
    expect(patternMatches('/fish*', '/fish.html')).toBe(true);
    expect(patternMatches('/fish', '/Fish')).toBe(false);
  });

  it.each([
    ['*', '/anything', true],
    ['/', '/', true],
    ['/$', '/', true],
    ['/$', '/a', false],
    ['/fish', '/fishheads/yummy.html', true],
    ['/fish', '/catfish', false],
    ['/fish/', '/fish', false],
    ['/*.php', '/folder/filename.php5', true],
    ['/*.php', '/filename.php?parameters', true],
    ['/*.php', '/windows.PHP', false],
    ['/*.php$', '/folder/filename.php', true],
    ['/*.php$', '/filename.php5', false],
    ['/fish*.php', '/fishheads/catfish.php?parameters', true],
    ['/fish*.php', '/Fish.PHP', false],
    ['/a*ab', '/aab', true],
    ['/a*a$', '/a', false],
    ['/a*b*$', '/axbyz', true],
    ['/a**b', '/ab', true],
    ['/a*b$', '/axbxb', true],
    ['/a*b$', '/axbx', false],
  ])('matches %s against %s as %s', (pattern, path, expected) => {
    expect(patternMatches(pattern, path)).toBe(expected);
  });

  it('matches patterns full of wildcards in linear time', () => {
    const started = performance.now();
    expect(patternMatches(`/${'*a'.repeat(14)}b`, `/${'a'.repeat(30)}`)).toBe(false);
    expect(performance.now() - started).toBeLessThan(250);
  });

  it('ignores empty disallow and always allows /robots.txt', () => {
    const open = parseRobots('User-agent: *\nDisallow:');
    expect(evaluateRobots(open, 'x', '/anything').allowed).toBe(true);
    const closed = parseRobots('User-agent: *\nDisallow: /');
    expect(evaluateRobots(closed, 'x', '/robots.txt').allowed).toBe(true);
  });

  it('flags rules outside any group', () => {
    expect(parseRobots('Disallow: /x\nUser-agent: *').warnings[0]?.reason).toBe(
      'rule-outside-group',
    );
  });
});

describe('sitemap parsing', () => {
  const urlset = (body: string) =>
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${body}</urlset>`;

  it('reads URLs and lastmod', () => {
    const map = parseSitemap(
      urlset('<url><loc>https://example.com/</loc><lastmod>2026-11-30</lastmod></url>'),
    );
    expect(map).toMatchObject({
      kind: 'urlset',
      entries: [{ loc: 'https://example.com/', lastmod: '2026-11-30' }],
      problems: [],
    });
  });

  it('reports relative locations, bad dates and a wrong namespace', () => {
    const map = parseSitemap(
      '<urlset><url><loc>/page</loc></url><url><loc>https://example.com/a</loc><lastmod>30.11.2026</lastmod></url></urlset>',
    );
    expect(map.problems).toEqual(
      expect.arrayContaining(['namespace', 'relative-loc', 'lastmod-format']),
    );
  });

  it('rejects external entities and entity expansion before parsing', () => {
    const xxe =
      '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><urlset><url><loc>&e;</loc></url></urlset>';
    expect(() => parseSitemap(xxe)).toThrow(XmlRejectedError);
    const laughs =
      '<!DOCTYPE l [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;&a;">]><urlset>&b;</urlset>';
    expect(() => parseSitemap(laughs)).toThrow(XmlRejectedError);
  });

  it('rejects malformed XML and unknown roots', () => {
    expect(() => parseSitemap('<urlset><url></urlset>')).toThrow(XmlRejectedError);
    expect(() => parseSitemap('<rss></rss>')).toThrow(/neither/);
  });
});
