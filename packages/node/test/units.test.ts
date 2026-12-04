import { VERSION } from '@site-doctor/core';
import { describe, expect, it } from 'vitest';
import { parseSubjectAltNames } from '../src/certificate.js';
import { parseDnsEndpoint } from '../src/dns-endpoint.js';
import { createNodeAdapter, toNetError } from '../src/index.js';

describe('toNetError', () => {
  const coded = (code: string, message = code): Error =>
    Object.assign(new Error(message), { code });

  it.each([
    ['ECONNREFUSED', 'connect', 'connect_refused'],
    ['ETIMEDOUT', 'connect', 'connect_timeout'],
    ['ECONNRESET', 'http', 'connect_reset'],
    ['EPIPE', 'http', 'connect_reset'],
    ['ENETUNREACH', 'connect', 'unreachable'],
    ['EHOSTUNREACH', 'connect', 'unreachable'],
    ['HPE_HEADER_OVERFLOW', 'http', 'too_large'],
    ['HPE_INVALID_CONSTANT', 'http', 'protocol_error'],
    ['CERT_HAS_EXPIRED', 'http', 'tls_error'],
    ['ERR_TLS_CERT_ALTNAME_INVALID', 'http', 'tls_error'],
    ['ERR_SSL_WRONG_VERSION_NUMBER', 'http', 'tls_error'],
    ['ECONNRESET', 'tls', 'tls_error'],
    ['EWHATEVER', 'connect', 'unreachable'],
    ['EWHATEVER', 'http', 'protocol_error'],
  ] as const)('maps %s during %s to %s', (code, phase, expected) => {
    const error = toNetError(coded(code), phase);
    expect(error.code).toBe(expected);
    expect(error.detail).toBe(code);
  });

  it('maps socket hang up and AbortError', () => {
    expect(toNetError(coded('ECONNRESET', 'socket hang up')).code).toBe('connect_reset');
    expect(toNetError(new DOMException('stop', 'AbortError')).code).toBe('aborted');
  });

  it('drops Node advice from certificate messages', () => {
    const error = toNetError(
      coded(
        'DEPTH_ZERO_SELF_SIGNED_CERT',
        'self-signed certificate; if the root CA is installed locally, try ...',
      ),
    );
    expect(error.message).toBe('TLS handshake failed: self-signed certificate');
  });
});

describe('parseSubjectAltNames', () => {
  it('keeps DNS names and prefixes IP addresses', () => {
    expect(
      parseSubjectAltNames(
        'DNS:example.com, DNS:*.example.com, IP Address:192.0.2.1, IP Address:2001:DB8:0:0:0:0:0:1, email:a@b.c, URI:https://x',
      ),
    ).toEqual(['example.com', '*.example.com', 'IP:192.0.2.1', 'IP:2001:DB8:0:0:0:0:0:1']);
  });

  it('unquotes values Node escaped', () => {
    expect(parseSubjectAltNames('DNS:"weird, name.example", DNS:ok.example')).toEqual([
      'weird, name.example',
      'ok.example',
    ]);
  });

  it('handles empty input', () => {
    expect(parseSubjectAltNames(undefined)).toEqual([]);
    expect(parseSubjectAltNames('')).toEqual([]);
  });
});

describe('parseDnsEndpoint', () => {
  it.each([
    ['1.1.1.1', { address: '1.1.1.1', port: 53, family: 4, label: '1.1.1.1' }],
    ['127.0.0.1:5353', { address: '127.0.0.1', port: 5353, family: 4, label: '127.0.0.1:5353' }],
    [
      '2606:4700::1111',
      { address: '2606:4700::1111', port: 53, family: 6, label: '2606:4700::1111' },
    ],
    ['[::1]:5353', { address: '::1', port: 5353, family: 6, label: '[::1]:5353' }],
    ['[2001:db8::1]', { address: '2001:db8::1', port: 53, family: 6, label: '2001:db8::1' }],
  ])('parses %s', (input, expected) => {
    expect(parseDnsEndpoint(input)).toEqual(expected);
  });

  it('uses the canonical address form', () => {
    expect(parseDnsEndpoint('2001:DB8:0:0:0:0:0:1').address).toBe('2001:db8::1');
    expect(parseDnsEndpoint('::ffff:192.0.2.53')).toMatchObject({
      address: '192.0.2.53',
      family: 4,
    });
  });

  it.each(['resolver.example', '1.1.1.1:0', '1.1.1.1:70000', ''])('rejects %s', (input) => {
    expect(() => parseDnsEndpoint(input)).toThrow(TypeError);
  });
});

describe('adapter description', () => {
  it('describes defaults without impersonating a browser', () => {
    const adapter = createNodeAdapter({ resolvers: ['9.9.9.9', '127.0.0.1:5353'] });
    expect(adapter.describe()).toEqual({
      vantage: 'self-hosted',
      userAgent: `SiteDoctor/${VERSION} (+https://github.com/NijeFila/site-doctor)`,
      resolvers: ['9.9.9.9', '127.0.0.1:5353'],
    });
    expect(adapter.cache).toBeDefined();
  });

  it('uses system resolvers by default', () => {
    expect(createNodeAdapter().describe().resolvers.length).toBeGreaterThan(0);
  });

  it('rejects malformed configuration at construction', () => {
    expect(() => createNodeAdapter({ resolvers: ['dns.example'] })).toThrow(TypeError);
    expect(() => createNodeAdapter({ resolvers: [] })).toThrow(TypeError);
    for (const cidr of ['10.0.0.0', '10.0.0.0/33', '::1/129', 'example.com/8', '10.0.0.0/8/1']) {
      expect(() =>
        createNodeAdapter({ resolvers: ['9.9.9.9'], addressExceptions: { cidrs: [cidr] } }),
      ).toThrow(TypeError);
    }
    expect(() =>
      createNodeAdapter({
        resolvers: ['9.9.9.9'],
        connectOverrides: { 'staging.example': ['staging-lb.example'] },
      }),
    ).toThrow(TypeError);
  });
});
