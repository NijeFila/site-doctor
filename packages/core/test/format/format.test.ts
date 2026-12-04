import { describe, expect, it } from 'vitest';
import { httpModule } from '../../src/checks/http/index.js';
import { localizeReport } from '../../src/engine/render.js';
import { createRegistry } from '../../src/engine/registry.js';
import {
  formatReportHtml,
  formatReportMarkdown,
  formatReportText,
} from '../../src/format/index.js';
import { runModule } from '../helpers/run.js';

const hostile = '<script>alert(1)</script>';

async function report() {
  const run = await runModule(httpModule, 'example.com', {
    http: {
      'https://example.com/': {
        status: 500,
        headers: { 'content-type': 'text/html', server: hostile },
      },
      'http://example.com/': {
        status: 301,
        headers: { location: `https://example.com/?q=${hostile}` },
      },
    },
  });
  return run.report;
}

describe('report formatting', () => {
  it('puts problems first in text output and keeps non-verdicts apart', async () => {
    const text = formatReportText(await report());
    const fixFirst = text.indexOf('Fix first');
    expect(fixFirst).toBeGreaterThan(-1);
    expect(text.indexOf('Website responds')).toBeGreaterThan(fixFirst);
    expect(text).toContain('Could not be judged');
    expect(text).not.toContain('\u001b[');
  });

  it('escapes untrusted content in HTML exports', async () => {
    const html = formatReportHtml(await report());
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<meta name="robots" content="noindex">');
  });

  it('renders Markdown and localizes a stored report without rescanning', async () => {
    const original = await report();
    const serbian = localizeReport(original, 'sr', createRegistry([httpModule]));
    expect(serbian.results[0]?.title).toBe('Sajt odgovara');
    const md = formatReportMarkdown(serbian);
    expect(md).toContain('# Site Doctor izveštaj');
    expect(md).toContain('Prvo popravite');
    expect(md).toContain('ne računa ukupnu ocenu');
  });
});
