import type { CheckModule } from '../../engine/registry.js';
import { domainChecks } from './checks.js';
import { en, sr } from './messages.js';

export const domainModule: CheckModule = {
  name: 'domain',
  checks: domainChecks,
  messages: { en, sr },
};
