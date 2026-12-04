import type { CheckModule } from '../../engine/registry.js';
import { hostingChecks } from './checks.js';
import { en, sr } from './messages.js';

export const hostingModule: CheckModule = {
  name: 'hosting',
  checks: hostingChecks,
  messages: { en, sr },
};
