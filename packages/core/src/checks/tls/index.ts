import type { CheckModule } from '../../engine/registry.js';
import { tlsChecks } from './checks.js';
import { en, sr } from './messages.js';

export const tlsModule: CheckModule = { name: 'tls', checks: tlsChecks, messages: { en, sr } };
