#!/usr/bin/env node
// Measures the parts of Site Doctor that run on our side: the engine with a network that
// answers instantly, and the local email tools on generated input. Network time to real
// sites is not measured here; it depends on the site. Run after `pnpm build`:
//   node bench/run.mjs
import os from 'node:os';
import { gzipSync } from 'node:zlib';
import { builtinRegistry, compareSnapshots, runScan, takeSnapshot } from '@site-doctor/core';
import { analyzeDmarcReports, analyzeHeaders } from '@site-doctor/core/mail';
import { instantNetwork } from './instant-network.mjs';

function time(label, runs, work) {
  return async () => {
    await work(); // warm-up
    const samples = [];
    for (let i = 0; i < runs; i += 1) {
      const start = performance.now();
      await work();
      samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    const median = samples[Math.floor(samples.length / 2)];
    const p95 = samples[Math.floor(samples.length * 0.95)];
    print(`| ${label} | ${runs} | ${median.toFixed(1)} ms | ${p95.toFixed(1)} ms |`);
  };
}

const print = (line) => process.stdout.write(`${line}\n`);
const net = instantNetwork();

const headers = [
  ...Array.from(
    { length: 12 },
    (_, i) =>
      `Received: from relay${i}.example.net by relay${i + 1}.example.net with ESMTPS id ${i}; Wed, 03 Dec 2026 08:${String(10 + i).padStart(2, '0')}:00 +0000`,
  ),
  'Authentication-Results: mx.example.net; spf=pass smtp.mailfrom=bounce@example.com; dkim=pass header.d=example.com; dmarc=pass header.from=example.com',
  'DKIM-Signature: v=1; a=rsa-sha256; d=example.com; s=s1; h=from:to:subject:date; bh=abc=; b=xyz=',
  'From: Example <news@example.com>',
  'Date: Wed, 03 Dec 2026 08:00:00 +0000',
  'Message-ID: <1@example.com>',
  '',
].join('\r\n');

function dmarcXml(records) {
  const rows = Array.from(
    { length: records },
    (_, i) =>
      `<record><row><source_ip>203.0.${Math.floor(i / 250)}.${i % 250}</source_ip><count>${(i % 7) + 1}</count><policy_evaluated><disposition>none</disposition><dkim>${i % 5 === 0 ? 'fail' : 'pass'}</dkim><spf>pass</spf></policy_evaluated></row><identifiers><header_from>example.com</header_from></identifiers><auth_results><dkim><domain>example.com</domain><selector>s1</selector><result>pass</result></dkim><spf><domain>example.com</domain><result>pass</result></spf></auth_results></record>`,
  ).join('');
  return `<?xml version="1.0"?><feedback><report_metadata><org_name>bench</org_name><report_id>r${records}</report_id><date_range><begin>1764720000</begin><end>1764806399</end></date_range></report_metadata><policy_published><domain>example.com</domain><p>reject</p></policy_published>${rows}</feedback>`;
}
const dmarc1k = gzipSync(dmarcXml(1_000));
const dmarc20k = gzipSync(dmarcXml(20_000));

const snapshotA = await takeSnapshot('example.com', net, { urls: ['/a', '/b', '/c'] });
const snapshotB = await takeSnapshot('example.com', net, { urls: ['/a', '/b', '/c'] });

print(
  `Node ${process.version}, ${os.cpus()[0]?.model.trim() ?? 'unknown CPU'}, ${os.cpus().length} threads, ${os.platform()} ${os.arch()}\n`,
);
print('| Task | Runs | Median | 95th percentile |');
print('| --- | --- | --- | --- |');
for (const task of [
  time('Website scan, all checks, instant network', 50, () =>
    runScan('example.com', net, { profile: 'site', publicResolvers: [] }, builtinRegistry),
  ),
  time('Email-domain scan, instant network', 50, () =>
    runScan(
      'example.com',
      net,
      { profile: 'email', dkimSelectors: ['s1'], publicResolvers: [] },
      builtinRegistry,
    ),
  ),
  time('Snapshot, 4 pages, instant network', 50, () =>
    takeSnapshot('example.com', net, { urls: ['/a', '/b', '/c'] }),
  ),
  time('Snapshot comparison', 200, () => compareSnapshots(snapshotA, snapshotB)),
  time('Header analysis, 12 hops', 500, () => analyzeHeaders(headers)),
  time(`DMARC report, 1 000 records (${Math.round(dmarc1k.length / 1024)} KiB gzip)`, 50, () =>
    analyzeDmarcReports([{ name: 'a.xml.gz', data: dmarc1k }]),
  ),
  time(`DMARC report, 20 000 records (${Math.round(dmarc20k.length / 1024)} KiB gzip)`, 10, () =>
    analyzeDmarcReports([{ name: 'b.xml.gz', data: dmarc20k }]),
  ),
]) {
  await task();
}
