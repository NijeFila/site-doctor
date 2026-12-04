import { describe, expect, it } from 'vitest';
import { MemoryCache } from '../src/index.js';

describe('MemoryCache', () => {
  it('returns values until their TTL expires', () => {
    let now = 0;
    const cache = new MemoryCache({ now: () => now });
    cache.set('bootstrap', { services: [] }, 1000);
    expect(cache.get('bootstrap')).toEqual({ services: [] });
    now = 999;
    expect(cache.get('bootstrap')).toEqual({ services: [] });
    now = 1000;
    expect(cache.get('bootstrap')).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it('treats a non-positive TTL as a delete', () => {
    const cache = new MemoryCache();
    cache.set('key', 1, 1000);
    cache.set('key', 2, 0);
    expect(cache.get('key')).toBeUndefined();
  });

  it('evicts the least recently used entries beyond maxEntries', () => {
    const cache = new MemoryCache({ maxEntries: 3 });
    cache.set('a', 1, 60_000);
    cache.set('b', 2, 60_000);
    cache.set('c', 3, 60_000);
    expect(cache.get('a')).toBe(1); // a is now the most recently used
    cache.set('d', 4, 60_000);
    expect(cache.size).toBe(3);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe(1);
    expect(cache.get('c')).toBe(3);
    expect(cache.get('d')).toBe(4);
  });

  it('drops expired entries before evicting live ones', () => {
    let now = 0;
    const cache = new MemoryCache({ maxEntries: 2, now: () => now });
    cache.set('old', 1, 10);
    cache.set('live', 2, 1000);
    now = 20;
    cache.set('new', 3, 1000);
    expect(cache.get('live')).toBe(2);
    expect(cache.get('new')).toBe(3);
  });
});
