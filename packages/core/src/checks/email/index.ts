import type { CheckModule } from '../../engine/registry.js';
import { emailChecks } from './checks.js';
import { en, sr } from './messages.js';

export const emailModule: CheckModule = {
  name: 'email',
  checks: emailChecks,
  messages: { en, sr },
};
