import type { CheckModule } from '../../engine/registry.js';
import { crawlerChecks } from './checks.js';
import { en, sr } from './messages.js';

export const crawlersModule: CheckModule = {
  name: 'crawlers',
  checks: crawlerChecks,
  messages: { en, sr },
};
