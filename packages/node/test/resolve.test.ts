import { describe, expect, it } from 'vitest';
import { REPORT_SCHEMA } from '@site-doctor/core';

describe('workspace resolution', () => {
  it('imports core from source', () => {
    expect(REPORT_SCHEMA).toBe('site-doctor/report');
  });
});
