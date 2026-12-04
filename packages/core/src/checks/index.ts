import { createRegistry, type CheckModule } from '../engine/registry.js';
import { crawlersModule } from './crawlers/index.js';
import { dnsModule } from './dns/index.js';
import { domainModule } from './domain/index.js';
import { emailModule } from './email/index.js';
import { hostingModule } from './hosting/index.js';
import { httpModule } from './http/index.js';
import { performanceModule } from './performance/index.js';
import { securityModule } from './security/index.js';
import { seoModule } from './seo/index.js';
import { tlsModule } from './tls/index.js';

/** Built-in modules in report order. */
export const builtinModules: readonly CheckModule[] = [
  httpModule,
  tlsModule,
  dnsModule,
  domainModule,
  emailModule,
  seoModule,
  crawlersModule,
  securityModule,
  performanceModule,
  hostingModule,
];

export const builtinRegistry = createRegistry([...builtinModules]);
