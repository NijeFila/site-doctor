// Local email tools. Browser-safe: no network access, no platform APIs.
export {
  analyzeHeaders,
  decodeEncodedWords,
  parseAuthResults,
  parseHeaderFields,
  parseMailbox,
  HEADER_LIMITS,
  type Alignment,
  type AuthResult,
  type AuthResultsHeader,
  type DkimSignatureInfo,
  type HeaderAnalysis,
  type HeaderField,
  type Mailbox,
  type MailFinding,
  type ReceivedHop,
} from './headers.js';
export {
  analyzeDmarcReports,
  parseDmarcReport,
  DEFAULT_DMARC_LIMITS,
  type DmarcAnalysis,
  type DmarcInput,
  type DmarcLimits,
  type DmarcReport,
  type DmarcRow,
  type FileOutcome,
  type SourceSummary,
} from './dmarc-reports.js';
export { describeFinding, mailFindingCodes } from './messages.js';
