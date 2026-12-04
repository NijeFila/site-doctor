import type { CheckModule } from '../../engine/registry.js';
import { httpChecks } from './checks.js';
import { en, sr } from './messages.js';

export const httpModule: CheckModule = { name: 'http', checks: httpChecks, messages: { en, sr } };
