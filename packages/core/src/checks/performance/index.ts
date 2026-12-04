import type { CheckModule } from '../../engine/registry.js';
import { performanceChecks } from './checks.js';
import { en, sr } from './messages.js';

export const performanceModule: CheckModule = {
  name: 'performance',
  checks: performanceChecks,
  messages: { en, sr },
};
