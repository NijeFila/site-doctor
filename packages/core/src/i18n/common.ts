import type { Category, Locale, Severity, Status } from '../report/types.js';

interface CommonLabels {
  categories: Record<Category, string>;
  statuses: Record<Status, string>;
  severities: Record<Severity, string>;
  /** Evidence labels shared by several modules. Module-specific labels live with the module. */
  evidence: Record<string, string>;
}

const en: CommonLabels = {
  categories: {
    availability: 'Availability',
    dns: 'DNS',
    domain: 'Domain registration',
    tls: 'HTTPS certificate',
    email: 'Email',
    seo: 'Search engines',
    crawlers: 'Crawler access',
    security: 'Security headers',
    performance: 'Speed',
    hosting: 'Hosting setup',
  },
  statuses: {
    pass: 'OK',
    warn: 'Warning',
    fail: 'Problem',
    not_applicable: 'Not applicable',
    unsupported: 'Not checked',
    inconclusive: 'Inconclusive',
    unavailable: 'Temporarily unavailable',
  },
  severities: {
    critical: 'Critical',
    high: 'High',
    medium: 'Medium',
    low: 'Low',
    info: 'Information',
  },
  evidence: {
    url: 'URL',
    final_url: 'Final URL',
    status: 'HTTP status',
    error: 'Error',
    error_code: 'Error code',
    resolver: 'Resolver',
    name: 'Name',
    type: 'Type',
    value: 'Value',
    ttl: 'TTL (seconds)',
    records: 'Records',
    remote_address: 'Connected to',
    redirect_chain: 'Redirect chain',
    response_headers: 'Response headers',
    header: 'Header',
    duration_ms: 'Duration (ms)',
  },
};

const sr: CommonLabels = {
  categories: {
    availability: 'Dostupnost',
    dns: 'DNS',
    domain: 'Registracija domena',
    tls: 'HTTPS sertifikat',
    email: 'Email',
    seo: 'Pretraživači',
    crawlers: 'Pristup crawlera',
    security: 'Sigurnosna zaglavlja',
    performance: 'Brzina',
    hosting: 'Podešavanje hostinga',
  },
  statuses: {
    pass: 'U redu',
    warn: 'Upozorenje',
    fail: 'Problem',
    not_applicable: 'Ne primenjuje se',
    unsupported: 'Nije provereno',
    inconclusive: 'Bez zaključka',
    unavailable: 'Privremeno nedostupno',
  },
  severities: {
    critical: 'Kritično',
    high: 'Visoko',
    medium: 'Srednje',
    low: 'Nisko',
    info: 'Informacija',
  },
  evidence: {
    url: 'URL',
    final_url: 'Konačni URL',
    status: 'HTTP status',
    error: 'Greška',
    error_code: 'Kôd greške',
    resolver: 'Resolver',
    name: 'Ime',
    type: 'Tip',
    value: 'Vrednost',
    ttl: 'TTL (sekunde)',
    records: 'Zapisi',
    remote_address: 'Povezano sa',
    redirect_chain: 'Lanac preusmerenja',
    response_headers: 'Zaglavlja odgovora',
    header: 'Zaglavlje',
    duration_ms: 'Trajanje (ms)',
  },
};

export const commonLabels: Record<Locale, CommonLabels> = { en, sr };
