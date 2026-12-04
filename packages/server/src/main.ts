import { createNodeAdapter } from '@site-doctor/node';
import { buildApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { openDatabase } from './db.js';

/** Starts the server from environment variables. Used by the bin script and the Docker image. */
export async function start(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`Configuration error: ${error.message}\n`);
      process.exitCode = 2;
      return;
    }
    throw error;
  }
  const db = openDatabase(config.dataDir);
  const adapter = createNodeAdapter({ vantage: config.vantage, performance: config.performance });
  // Probes must see every failure as it is; see AppDeps.monitorAdapter.
  const monitorAdapter = createNodeAdapter({
    vantage: config.vantage,
    circuitBreaker: { failureThreshold: Number.MAX_SAFE_INTEGER },
    limits: { perHostPerMinute: 10_000 },
  });
  const { app, runner } = await buildApp({ config, db, adapter, monitorAdapter });

  const shutdown = async () => {
    await app.close();
    adapter.close();
    monitorAdapter.close();
    db.close();
  };
  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());

  await app.listen({ host: config.host, port: config.port });
  runner?.start();
  if (
    config.scanAccess === 'public' &&
    config.host !== '127.0.0.1' &&
    config.host !== '::1' &&
    config.host !== 'localhost'
  ) {
    app.log.warn(
      'Scans are open to anyone who can reach this server. Rate limits apply; set SITE_DOCTOR_SCAN_ACCESS=token to require the admin token.',
    );
  }
}
