// Report model
export * from './report/types.js';
export * from './report/priority.js';

// Engine
export {
  defineCheck,
  outcome,
  type CheckDefinition,
  type CheckOutcome,
  type EvidenceInput,
} from './engine/check.js';
export {
  DEFAULT_LIMITS,
  DEFAULT_PUBLIC_RESOLVERS,
  ScanContext,
  type HostingExpectations,
  type ResolvedScanOptions,
  type ScanLimits,
  type ScanOptions,
} from './engine/context.js';
export {
  createRegistry,
  selectChecks,
  unknownSelections,
  type CheckModule,
  type CheckRegistry,
} from './engine/registry.js';
export { localizeReport, renderResult } from './engine/render.js';
export { runScan, scan, type ScanEvent } from './engine/runner.js';
export { builtinModules, builtinRegistry } from './checks/index.js';

// Network contract and destination policy
export * from './net/types.js';
export {
  observe,
  toObservationError,
  type ObservationError,
  type Observed,
} from './net/observed.js';
export {
  parseTarget,
  registrableDomain,
  publicSuffix,
  TargetError,
  type ScanTarget,
  type TargetErrorCode,
} from './net/target.js';
export {
  checkAddress,
  checkUrl,
  isIpLiteral,
  DEFAULT_URL_POLICY,
  type AddressExceptions,
  type AddressVerdict,
  type UrlPolicy,
  type UrlVerdict,
} from './net/address-policy.js';
export {
  finalResponse,
  followRedirects,
  headerValue,
  headerValues,
  isRedirect,
  type RedirectChain,
} from './net/redirects.js';
export { PRIVATE_ADDRESS_DETAIL, isTargetFailure } from './checks/shared/failures.js';

// Localization
export {
  LOCALES,
  DEFAULT_LOCALE,
  isLocale,
  type MessageBundle,
  type TranslationOf,
  type Text,
} from './i18n/catalog.js';
export { commonLabels } from './i18n/common.js';

// Parsers that are useful on their own
export { parseHtml, type PageDocument } from './parsers/html.js';
export {
  DecompressionFormatError,
  DecompressionLimitError,
  gunzipBounded,
  sniffArchive,
  unzipBounded,
  type ZipLimits,
} from './parsers/decompress.js';

export { VERSION } from './version.js';

// Snapshots and migration comparison
export * from './snapshot/index.js';

// Human-readable output
export * from './format/index.js';
