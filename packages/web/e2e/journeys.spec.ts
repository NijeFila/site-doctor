import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
}

async function noHorizontalScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('site-doctor:lang', 'en'));
});

test('checks a website and shows problems first, with exports and a share link', async ({
  page,
}) => {
  await page.goto('/#/site');
  await expectAccessible(page);
  await page.getByLabel('Website address').fill('example.com');
  await page.getByRole('button', { name: 'Check website' }).click();
  const report = page.getByRole('heading', { name: 'Report for https://example.com/' });
  await expect(report).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Fix first' })).toBeVisible();
  // The fixture sends no HSTS header, so that warning must be listed.
  await expect(page.locator('.fix-list')).toContainText('HTTPS enforcement (HSTS)');
  await expect(page.getByRole('button', { name: 'Copy link to this report' })).toBeVisible();

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Markdown' }).click();
  expect((await download).suggestedFilename()).toBe('site-doctor-example.com.md');
  await expectAccessible(page);
  await noHorizontalScroll(page);
});

test('switches the interface and a stored report to Serbian', async ({ page }) => {
  await page.goto('/#/site');
  await page.getByLabel('Website address').fill('example.com');
  await page.getByRole('button', { name: 'Check website' }).click();
  await expect(page.getByRole('heading', { name: /Report for/ })).toBeVisible();
  await page.getByRole('button', { name: 'Srpski' }).click();
  await expect(page.getByRole('heading', { name: 'Provera sajta' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Izveštaj za/ })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'sr-Latn');
});

test('rejects private addresses with a clear message', async ({ page }) => {
  await page.goto('/#/site');
  await page.getByLabel('Website address').fill('http://192.168.1.1/');
  await page.getByRole('button', { name: 'Check website' }).click();
  await expect(page.getByRole('alert')).toHaveText('Enter a domain name, not an IP address.');
  await expect(page.getByLabel('Website address')).toHaveAttribute('aria-invalid', 'true');
});

test('analyses email headers without sending them anywhere', async ({ page }) => {
  const apiCalls: string[] = [];
  page.on('request', (request) => {
    if (
      new URL(request.url()).pathname.startsWith('/api/') &&
      !request.url().endsWith('/api/config')
    )
      apiCalls.push(request.url());
  });
  await page.goto('/#/headers');
  await page
    .getByLabel('Message headers')
    .fill(
      [
        'Authentication-Results: mx.example.net; spf=pass smtp.mailfrom=bounce@esp.example.net; dkim=pass header.d=esp.example.net; dmarc=fail header.from=example.com',
        'DKIM-Signature: v=1; a=rsa-sha256; d=esp.example.net; s=s1; h=from:subject; bh=x=; b=y=',
        'From: "Example" <news@example.com>',
        'Date: Thu, 03 Dec 2026 08:00:00 +0000',
        '',
      ].join('\n'),
    );
  await page.getByRole('button', { name: 'Analyse headers' }).click();
  await expect(page.locator('.findings')).toContainText('mx.example.net reports that DMARC failed');
  await expect(page.locator('.findings')).toContainText(
    'DKIM-signed by esp.example.net, not by example.com',
  );
  expect(apiCalls).toEqual([]);
  await expectAccessible(page);
});

test('reads a DMARC report locally', async ({ page }) => {
  await page.goto('/#/dmarc');
  const xml = `<?xml version="1.0"?><feedback><report_metadata><org_name>receiver.example</org_name><report_id>r1</report_id><date_range><begin>1764720000</begin><end>1764806399</end></date_range></report_metadata><policy_published><domain>example.com</domain><p>none</p></policy_published><record><row><source_ip>198.51.100.20</source_ip><count>12</count><policy_evaluated><disposition>none</disposition><dkim>fail</dkim><spf>fail</spf></policy_evaluated></row><identifiers><header_from>example.com</header_from></identifiers><auth_results><dkim><domain>crm.example.net</domain><result>pass</result></dkim></auth_results></record></feedback>`;
  await page
    .getByLabel('Report files')
    .setInputFiles({ name: 'report.xml', mimeType: 'application/xml', buffer: Buffer.from(xml) });
  await expect(page.locator('.findings')).toContainText('12 messages from 198.51.100.20');
  await expect(page.getByRole('cell', { name: '198.51.100.20' })).toBeVisible();
  await expectAccessible(page);
});

test('compares two snapshots in the browser', async ({ page, request }) => {
  const take = async () =>
    (await request.post('/api/snapshots', { data: { target: 'example.com' } })).json();
  const before = await take();
  const after = {
    ...(await take()),
    dns: {
      ...before.dns,
      'example.com': {
        ...before.dns['example.com'],
        MX: { state: 'answer', values: ['10 mx.elsewhere.example.net'], ttl: 300 },
      },
    },
  };
  await page.goto('/#/migration');
  await page.getByLabel('Before (older snapshot)').setInputFiles({
    name: 'before.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(before)),
  });
  await page.getByLabel('After (newer snapshot)').setInputFiles({
    name: 'after.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(after)),
  });
  await page.getByRole('button', { name: 'Compare' }).click();
  await expect(page.getByRole('heading', { name: 'Risky changes (1)' })).toBeVisible();
  await expect(page.locator('.changes')).toContainText(
    'Mail servers changed from 10 mx.example.net to 10 mx.elsewhere.example.net',
  );

  await page.getByLabel('Mail setup (MX, SPF, DKIM, DMARC)').check();
  await page.getByRole('button', { name: 'Compare' }).click();
  await expect(page.getByRole('heading', { name: 'Intended changes (1)' })).toBeVisible();
  await expectAccessible(page);
});

test('opens monitoring with the admin token and adds a monitor', async ({ page }) => {
  await page.goto('/#/monitoring');
  await page.getByLabel('Admin token').fill('wrong-token');
  await page.getByRole('button', { name: 'Open monitoring' }).click();
  await expect(page.getByRole('alert')).toHaveText('The token was not accepted.');
  await page.getByLabel('Admin token').fill('e2e-admin-token-0123456789abcdef0123456789');
  await page.getByRole('button', { name: 'Open monitoring' }).click();
  await page.getByLabel('Name').fill(`Shop ${test.info().project.name}`);
  await page.getByLabel('Address to check').fill('https://example.com/');
  await page.getByLabel('Accepted status codes (optional)').fill('401, 500');
  await page.getByRole('button', { name: 'Add monitor' }).click();
  await expect(page.getByRole('alert')).toHaveText('Each code must be between 400 and 499.');
  await page.getByLabel('Accepted status codes (optional)').fill('401, 403');
  await page.getByRole('button', { name: 'Add monitor' }).click();
  const link = page.getByRole('link', { name: new RegExp(`Shop ${test.info().project.name}`) });
  await expect(link).toBeVisible();
  await link.click();
  await expect(
    page.getByRole('heading', { name: `Shop ${test.info().project.name}` }),
  ).toBeVisible();
  await expect(page.getByText('Accepted status codes: 401, 403')).toBeVisible();
  await expect(page.getByRole('img', { name: /Availability 7 days/ })).toBeVisible();
  await expectAccessible(page);
  await noHorizontalScroll(page);
});

test('keyboard users can skip to the content and reach the form', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Keyboard navigation is a desktop concern');
  await page.goto('/#/site');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
});
