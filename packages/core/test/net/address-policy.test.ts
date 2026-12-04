import { describe, expect, it } from 'vitest';
import { checkAddress, checkUrl, isIpLiteral } from '../../src/net/address-policy.js';

describe('address policy', () => {
  it.each([
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '127.255.255.254',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.0.0.170',
    '192.168.1.1',
    '198.18.0.1',
    '224.0.0.251',
    '255.255.255.255',
    '168.63.129.16',
    '::',
    '::1',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    'ff02::1',
    '64:ff9b::7f00:1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::ffff:169.254.169.254',
    '2001::1',
    '2001:db8::1',
    '2002:7f00:1::1',
  ])('blocks %s', (address) => {
    expect(checkAddress(address).allowed).toBe(false);
  });

  it.each(['0177.0.0.1', '127.1', '2130706433', '0x7f000001', 'fe80::1%eth0', '1.2.3.4.5', ''])(
    'refuses the ambiguous or invalid spelling %j',
    (address) => {
      expect(checkAddress(address)).toMatchObject({
        allowed: false,
        reason: 'not a valid IP address',
      });
    },
  );

  it('allows public addresses and unwraps IPv4-mapped IPv6', () => {
    expect(checkAddress('93.184.215.14')).toEqual({
      allowed: true,
      address: '93.184.215.14',
      family: 4,
    });
    expect(checkAddress('2606:4700::1111')).toMatchObject({ allowed: true, family: 6 });
    expect(checkAddress('::ffff:93.184.215.14')).toEqual({
      allowed: true,
      address: '93.184.215.14',
      family: 4,
    });
  });

  it('allows private ranges only when the operator lists them', () => {
    expect(checkAddress('10.0.0.5', { cidrs: ['10.0.0.0/24'] }).allowed).toBe(true);
    expect(checkAddress('10.0.1.5', { cidrs: ['10.0.0.0/24'] }).allowed).toBe(false);
  });
});

describe('URL policy', () => {
  it('allows http and https on ports 80 and 443 only', () => {
    expect(checkUrl('https://example.com/')).toMatchObject({
      allowed: true,
      port: 443,
      isIp: false,
    });
    expect(checkUrl('http://example.com:80/x')).toMatchObject({ allowed: true, port: 80 });
    expect(checkUrl('https://example.com:8443/').allowed).toBe(false);
    expect(checkUrl('gopher://example.com/').allowed).toBe(false);
    expect(checkUrl('file:///etc/passwd').allowed).toBe(false);
    expect(checkUrl('https://a:b@example.com/').allowed).toBe(false);
  });

  it('rejects local names and leaves IP literals to the address check', () => {
    expect(checkUrl('http://localhost/').allowed).toBe(false);
    expect(checkUrl('http://app.localhost/').allowed).toBe(false);
    expect(checkUrl('http://intranet/').allowed).toBe(false);
    expect(checkUrl('http://0x7f.0.0.1/')).toMatchObject({
      allowed: true,
      hostname: '127.0.0.1',
      isIp: true,
    });
    expect(isIpLiteral('[::1]')).toBe(true);
    expect(isIpLiteral('example.com')).toBe(false);
  });
});
