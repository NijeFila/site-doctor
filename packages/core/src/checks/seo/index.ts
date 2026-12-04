import type { CheckModule } from '../../engine/registry.js';
import { seoChecks } from './checks.js';
import { en, sr } from './messages.js';

export const seoModule: CheckModule = { name: 'seo', checks: seoChecks, messages: { en, sr } };
