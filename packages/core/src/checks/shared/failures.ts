import type { ObservationError } from '../../net/observed.js';

/** NetError detail used by adapters when a hostname resolved to a non-public address. */
export const PRIVATE_ADDRESS_DETAIL = 'private-address';

/**
 * Whether a failed observation tells us something about the target (the site is down,
 * the name does not exist) or only about our ability to measure (our resolver timed out,
 * the scan ran out of budget). Only the first kind may produce `fail` or `warn`.
 */
export function isTargetFailure(error: ObservationError): boolean {
  switch (error.code) {
    case 'dns_nxdomain':
    case 'dns_nodata':
    case 'dns_servfail':
    case 'connect_refused':
    case 'connect_timeout':
    case 'connect_reset':
    case 'tls_error':
    case 'timeout':
    case 'protocol_error':
    case 'too_large':
      return true;
    case 'blocked':
      return error.detail === PRIVATE_ADDRESS_DETAIL;
    default:
      return false;
  }
}

/** Evidence entries every module uses to show a failed observation. */
export function errorEvidence(error: ObservationError) {
  const items: { type: 'fact'; key: string; value: string }[] = [
    {
      type: 'fact',
      key: 'error_code',
      value: error.detail === undefined ? error.code : `${error.code} (${error.detail})`,
    },
    { type: 'fact', key: 'error', value: error.message },
  ];
  return items;
}
