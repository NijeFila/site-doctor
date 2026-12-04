import type { CheckModule } from '../../engine/registry.js';
import { securityChecks } from './checks.js';
import { en, sr } from './messages.js';

export const securityModule: CheckModule = {
  name: 'security',
  checks: securityChecks,
  messages: { en, sr },
};
