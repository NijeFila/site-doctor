import { describe, expect, it } from 'vitest';
import { clientKey, QueueFullError, Semaphore } from '../src/limits.js';

describe('clientKey', () => {
  it('keeps IPv4 addresses and unwraps IPv4-mapped IPv6', () => {
    expect(clientKey('203.0.113.7')).toBe('203.0.113.7');
    expect(clientKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
  });

  it('groups IPv6 addresses by /64 whatever their spelling', () => {
    const key = clientKey('2001:db8:1:2::1');
    expect(key).toBe('2001:db8:1:2::/64');
    expect(clientKey('2001:0DB8:0001:0002:ffff:eeee:dddd:cccc')).toBe(key);
    expect(clientKey('2001:db8:1:2:0:0:0:9')).toBe(key);
    expect(clientKey('2001:db8:1:3::1')).not.toBe(key);
    expect(clientKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(clientKey('::1')).toBe('0:0:0:0::/64');
  });
});

describe('Semaphore', () => {
  it('refuses a request that waited too long for a slot', async () => {
    const slots = new Semaphore(1, 5, 20);
    const release = await slots.acquire(new AbortController().signal);
    await expect(slots.acquire(new AbortController().signal)).rejects.toBeInstanceOf(
      QueueFullError,
    );
    release();
    // The slot is free again and the timed-out waiter left no trace in the queue.
    const again = await slots.acquire(new AbortController().signal);
    again();
  });

  it('hands the slot to a waiter that is still within its time', async () => {
    const slots = new Semaphore(1, 5, 1_000);
    const release = await slots.acquire(new AbortController().signal);
    const waiting = slots.acquire(new AbortController().signal);
    release();
    const next = await waiting;
    next();
  });
});
