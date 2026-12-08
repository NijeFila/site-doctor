import { describe, expect, it } from 'vitest';
import { parseStatusCodes } from '../src/status-codes.js';

describe('parseStatusCodes', () => {
  it('reads comma and space separated codes, and an empty input as no codes', () => {
    expect(parseStatusCodes('')).toEqual({ codes: [] });
    expect(parseStatusCodes('  ')).toEqual({ codes: [] });
    expect(parseStatusCodes('401')).toEqual({ codes: [401] });
    expect(parseStatusCodes('401, 403')).toEqual({ codes: [401, 403] });
    expect(parseStatusCodes('401,403 429,')).toEqual({ codes: [401, 403, 429] });
  });

  it('refuses what the server refuses', () => {
    expect(parseStatusCodes('abc')).toEqual({ error: 'format' });
    expect(parseStatusCodes('401.5')).toEqual({ error: 'format' });
    expect(parseStatusCodes('-401')).toEqual({ error: 'format' });
    expect(parseStatusCodes('4o1')).toEqual({ error: 'format' });
    expect(parseStatusCodes('399')).toEqual({ error: 'range' });
    expect(parseStatusCodes('500')).toEqual({ error: 'range' });
    expect(parseStatusCodes('401, 403, 401')).toEqual({ error: 'duplicate' });
    expect(parseStatusCodes('400, 401, 402, 403, 404, 405, 406, 407, 408, 409')).toEqual({
      codes: [400, 401, 402, 403, 404, 405, 406, 407, 408, 409],
    });
    expect(parseStatusCodes('400, 401, 402, 403, 404, 405, 406, 407, 408, 409, 410')).toEqual({
      error: 'count',
    });
  });
});
