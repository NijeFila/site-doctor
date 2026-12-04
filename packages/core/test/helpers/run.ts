import { runScan } from '../../src/engine/runner.js';
import { createRegistry, type CheckModule } from '../../src/engine/registry.js';
import type { ScanOptions } from '../../src/engine/context.js';
import type { CheckResult, Report } from '../../src/report/types.js';
import { fakeNet, type FakeNet, type FakeSite } from './fake-net.js';

/** Fixed clock so expiry and date logic is deterministic. */
export const NOW = new Date('2026-12-04T12:00:00Z');

export interface ModuleRun {
  report: Report;
  net: FakeNet;
  result(id: string): CheckResult;
}

export async function runModule(
  module: CheckModule | CheckModule[],
  input: string,
  site: FakeSite,
  options: Partial<ScanOptions> = {},
): Promise<ModuleRun> {
  const net = fakeNet(site);
  const registry = createRegistry(Array.isArray(module) ? module : [module]);
  const report = await runScan(
    input,
    net,
    { profile: 'site', now: () => NOW, ...options },
    registry,
  );
  return {
    report,
    net,
    result(id) {
      const found = report.results.find((r) => r.id === id);
      if (found === undefined)
        throw new Error(`No result for ${id}. Got: ${report.results.map((r) => r.id).join(', ')}`);
      return found;
    },
  };
}
