import type { HostingExpectations } from '@site-doctor/core';

/**
 * Extension points for a hosting provider running Site Doctor next to its own systems.
 * Everything here is optional and read-only from Site Doctor's side: the provider tells us
 * what a domain *should* look like and hears about monitoring events. Site Doctor never asks
 * for hosting credentials and never changes DNS, accounts or files.
 *
 * See docs/integration.md for the HTTP contracts that wrap these interfaces.
 */
export interface HostingIntegration {
  /**
   * What the provider expects for a domain it hosts: server addresses, nameservers, mail
   * exchangers. Used as scan expectations so a report can say "points elsewhere than your
   * hosting". Return null for domains the provider does not know. Must answer quickly
   * (it is awaited before a scan starts) and must not throw.
   */
  expectationsFor?(domain: string): Promise<HostingExpectations | null>;

  /** Called after an incident opens or resolves, after webhooks are queued. Must not throw. */
  onMonitorEvent?(event: MonitorEvent): Promise<void>;
}

export type MonitorEventName = 'incident.opened' | 'incident.resolved' | 'certificate.expiring';

export interface MonitorEvent {
  event: MonitorEventName;
  /** ISO time the event happened. */
  at: string;
  monitor: { id: string; name: string; url: string };
  incident?: { id: string; openedAt: string; resolvedAt: string | null; error: string | null };
  certificate?: { notAfter: string; daysLeft: number };
}
