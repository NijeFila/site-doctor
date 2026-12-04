export { createNodeAdapter, type NodeAdapter } from './adapter.js';
export {
  DEFAULT_ADAPTER_LIMITS,
  DEFAULT_CIRCUIT_BREAKER,
  type CircuitBreakerOptions,
  type NodeAdapterLimits,
  type NodeAdapterOptions,
} from './options.js';
export { MemoryCache, type MemoryCacheOptions } from './cache.js';
export { createDnsClient, type DnsClient, type DnsClientOptions } from './dns-client.js';
export { toNetError, type FailurePhase } from './errors.js';
