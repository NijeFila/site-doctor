import type { CheckModule } from '../../engine/registry.js';
import { dnsChecks } from './checks.js';
import { en, sr } from './messages.js';

export const dnsModule: CheckModule = { name: 'dns', checks: dnsChecks, messages: { en, sr } };
