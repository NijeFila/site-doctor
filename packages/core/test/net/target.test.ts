import { describe, expect, it } from 'vitest';
import { parseTarget, TargetError, type TargetErrorCode } from '../../src/net/target.js';

function rejection(input: string, profile: 'site' | 'email' = 'site'): TargetErrorCode | null {
  try {
    parseTarget(input, profile);
    return null;
  } catch (error) {
    if (error instanceof TargetError) return error.code;
    throw error;
  }
}

describe('parseTarget', () => {
  it('accepts domains and URLs and normalises them', () => {
    expect(parseTarget('Example.COM', 'site')).toMatchObject({
      hostname: 'example.com',
      domain: 'example.com',
      isApex: true,
    });
    expect(parseTarget('https://www.example.co.uk/shop?x=1#top', 'site')).toMatchObject({
      hostname: 'www.example.co.uk',
      domain: 'example.co.uk',
      isApex: false,
    });
    expect(parseTarget('https://www.example.co.uk/shop#top', 'site').url.toString()).toBe(
      'https://www.example.co.uk/shop',
    );
    expect(parseTarget('example.com.', 'site').hostname).toBe('example.com');
    expect(parseTarget('münchen.de', 'site').hostname).toBe('xn--mnchen-3ya.de');
    expect(parseTarget('https://example.com:443/', 'site').url.port).toBe('');
    expect(parseTarget('office@example.rs', 'email').domain).toBe('example.rs');
  });

  it('rejects what is not a public domain on a standard port', () => {
    expect(rejection('')).toBe('empty');
    expect(rejection('ftp://example.com/')).toBe('unsupported_scheme');
    expect(rejection('https://user:pw@example.com/')).toBe('credentials');
    expect(rejection('93.184.215.14')).toBe('ip_literal');
    expect(rejection('http://[2606:4700::1111]/')).toBe('ip_literal');
    // The URL parser turns these spellings into 127.0.0.1 before we look at them.
    expect(rejection('http://0x7f.1/')).toBe('ip_literal');
    expect(rejection('http://2130706433/')).toBe('ip_literal');
    expect(rejection('localhost')).toBe('not_public_domain');
    expect(rejection('intranet')).toBe('not_public_domain');
    expect(rejection('printer.local')).toBe('not_public_domain');
    expect(rejection('example.notarealtld')).toBe('not_public_domain');
    expect(rejection('https://example.com:8443/')).toBe('port');
    expect(rejection('http://example.com:22/')).toBe('port');
    expect(rejection('x'.repeat(3000))).toBe('invalid');
  });
});
