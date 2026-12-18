import { XMLParser, XMLValidator } from 'fast-xml-parser';

/**
 * XML parsing for untrusted input (sitemaps, DMARC reports). Documents with a DOCTYPE are
 * rejected before parsing: neither format needs one, and refusing them removes external
 * entity (XXE) and entity-expansion attacks entirely instead of relying on parser settings.
 * Entity processing is disabled as a second layer.
 */

export class XmlRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XmlRejectedError';
  }
}

export interface ParseXmlOptions {
  /** Element names that must always be arrays, even when they appear once. */
  arrays?: readonly string[];
}

export function parseUntrustedXml(
  text: string,
  options: ParseXmlOptions = {},
): Record<string, unknown> {
  if (/<!DOCTYPE|<!ENTITY/i.test(text))
    throw new XmlRejectedError('Documents with a DOCTYPE or entity declarations are not accepted.');
  const valid = XMLValidator.validate(text);
  if (valid !== true)
    throw new XmlRejectedError(`Invalid XML at line ${valid.err.line}: ${valid.err.msg}`);
  const arrays = new Set(options.arrays ?? []);
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@',
    removeNSPrefix: true,
    processEntities: false,
    ignoreDeclaration: true,
    ignorePiTags: true,
    parseTagValue: false,
    trimValues: true,
    isArray: (name) => arrays.has(name),
  });
  let parsed: unknown;
  try {
    parsed = parser.parse(text);
  } catch (error) {
    // The validator accepts some documents the parser then refuses, such as deep nesting.
    throw new XmlRejectedError(error instanceof Error ? error.message : String(error));
  }
  if (typeof parsed !== 'object' || parsed === null)
    throw new XmlRejectedError('Empty XML document');
  return parsed as Record<string, unknown>;
}

/** Text content of a parsed element that may be a string or an object with #text. */
export function textOf(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'object' && value !== null && '#text' in value) {
    const text = (value as Record<string, unknown>)['#text'];
    return typeof text === 'string' || typeof text === 'number' ? String(text) : null;
  }
  return null;
}
