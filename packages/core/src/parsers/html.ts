import { parse, type DefaultTreeAdapterMap } from 'parse5';

type Node = DefaultTreeAdapterMap['node'];
type Element = DefaultTreeAdapterMap['element'];

/**
 * What Site Doctor reads from server-rendered HTML. The page is parsed with a spec-compliant
 * parser (the same tree-building rules browsers and Google use), but no script runs, so
 * anything a page adds with JavaScript is absent here.
 */
export interface PageDocument {
  lang: string | null;
  /** Contents of every <title>; browsers use the first. */
  titles: string[];
  metas: MetaTag[];
  links: LinkTag[];
  headings: { level: number; text: string }[];
  /** Raw contents of <script type="application/ld+json">. */
  jsonLd: string[];
  hasMicrodata: boolean;
  hasRdfa: boolean;
  /** Subresource URLs as written in the HTML (not resolved). */
  resources: Resource[];
  forms: { action: string; method: string }[];
  baseHref: string | null;
  text: { characters: number; words: number; sample: string };
  /** Inline script bytes, a rough signal of client-side rendering. */
  inlineScriptBytes: number;
  scriptCount: number;
}

export interface MetaTag {
  name: string | null;
  property: string | null;
  httpEquiv: string | null;
  content: string;
  /** False when the parser placed the tag in <body>, where search engines may ignore it. */
  inHead: boolean;
}

export interface LinkTag {
  rel: string[];
  href: string;
  hreflang: string | null;
  inHead: boolean;
}

export interface Resource {
  tag: string;
  attribute: string;
  url: string;
  /**
   * Browsers block "active" mixed content (scripts, styles, frames) outright and upgrade or
   * warn about "passive" content (images, media).
   */
  kind: 'active' | 'passive';
}

const SKIP_TEXT = new Set(['script', 'style', 'noscript', 'template', 'svg', 'head']);
const ACTIVE: Record<string, string[]> = {
  script: ['src'],
  iframe: ['src'],
  frame: ['src'],
  object: ['data'],
  embed: ['src'],
};
const PASSIVE: Record<string, string[]> = {
  img: ['src'],
  audio: ['src'],
  video: ['src', 'poster'],
  source: ['src'],
  track: ['src'],
};

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

function attr(element: Element, name: string): string | null {
  return element.attrs.find((a) => a.name === name)?.value ?? null;
}

function textOf(node: Node): string {
  if (node.nodeName === '#text') return (node as DefaultTreeAdapterMap['textNode']).value;
  if (!('childNodes' in node)) return '';
  return node.childNodes.map(textOf).join('');
}

function collapse(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function isInsideHead(element: Element): boolean {
  let parent = element.parentNode;
  while (parent !== null && parent !== undefined) {
    if (parent.nodeName === 'head') return true;
    parent = 'parentNode' in parent ? parent.parentNode : null;
  }
  return false;
}

export function parseHtml(html: string): PageDocument {
  const document = parse(html);
  const result: PageDocument = {
    lang: null,
    titles: [],
    metas: [],
    links: [],
    headings: [],
    jsonLd: [],
    hasMicrodata: false,
    hasRdfa: false,
    resources: [],
    forms: [],
    baseHref: null,
    text: { characters: 0, words: 0, sample: '' },
    inlineScriptBytes: 0,
    scriptCount: 0,
  };
  const textParts: string[] = [];

  const visit = (node: Node, skipText: boolean): void => {
    if (node.nodeName === '#text') {
      if (!skipText) textParts.push((node as DefaultTreeAdapterMap['textNode']).value);
      return;
    }
    if (!('tagName' in node)) {
      if ('childNodes' in node) for (const child of node.childNodes) visit(child, skipText);
      return;
    }
    const element = node as Element;
    const tag = element.tagName;
    // Inline SVG and MathML have elements with HTML names (<title>, <script>, <a>) that are
    // not part of the document: an SVG <title> is an image caption, not a page title.
    const foreign = element.namespaceURI !== HTML_NAMESPACE;

    switch (foreign ? '' : tag) {
      case 'html':
        result.lang = attr(element, 'lang');
        break;
      case 'title':
        result.titles.push(collapse(textOf(element)));
        break;
      case 'base':
        result.baseHref ??= attr(element, 'href');
        break;
      case 'meta': {
        const content = attr(element, 'content');
        if (content !== null) {
          result.metas.push({
            name: attr(element, 'name')?.toLowerCase() ?? null,
            property: attr(element, 'property')?.toLowerCase() ?? null,
            httpEquiv: attr(element, 'http-equiv')?.toLowerCase() ?? null,
            content,
            inHead: isInsideHead(element),
          });
        }
        break;
      }
      case 'link': {
        const href = attr(element, 'href');
        const rel = (attr(element, 'rel') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
        if (href !== null) {
          result.links.push({
            rel,
            href,
            hreflang: attr(element, 'hreflang'),
            inHead: isInsideHead(element),
          });
          if (rel.includes('stylesheet'))
            result.resources.push({ tag, attribute: 'href', url: href, kind: 'active' });
        }
        break;
      }
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6':
        result.headings.push({ level: Number(tag.slice(1)), text: collapse(textOf(element)) });
        break;
      case 'script': {
        result.scriptCount += 1;
        const type = (attr(element, 'type') ?? '').toLowerCase();
        const body = textOf(element);
        if (type === 'application/ld+json') result.jsonLd.push(body);
        else if (attr(element, 'src') === null) result.inlineScriptBytes += body.length;
        break;
      }
      case 'form':
        result.forms.push({
          action: attr(element, 'action') ?? '',
          method: (attr(element, 'method') ?? 'get').toLowerCase(),
        });
        break;
    }

    if (attr(element, 'itemscope') !== null) result.hasMicrodata = true;
    if (attr(element, 'vocab') !== null || attr(element, 'typeof') !== null) result.hasRdfa = true;
    for (const [kind, table] of [
      ['active', ACTIVE],
      ['passive', PASSIVE],
    ] as const) {
      for (const name of foreign ? [] : (table[tag] ?? [])) {
        const url = attr(element, name);
        if (url !== null && url.trim() !== '')
          result.resources.push({ tag, attribute: name, url: url.trim(), kind });
      }
    }

    // Template contents are inert: nothing in them is shown, loaded or read as metadata until
    // a script clones them. Declarative shadow roots are the exception; browsers render those.
    if (tag === 'template' && !foreign) {
      const template = element as DefaultTreeAdapterMap['template'];
      if (attr(element, 'shadowrootmode') === null) return;
      for (const child of template.content.childNodes) visit(child, skipText);
      return;
    }
    for (const child of element.childNodes) visit(child, skipText || SKIP_TEXT.has(tag));
  };

  visit(document, false);

  const text = collapse(textParts.join(' '));
  result.text = {
    characters: text.length,
    words: text === '' ? 0 : text.split(' ').length,
    sample: text.slice(0, 280),
  };
  return result;
}

/** Content of the first meta tag matching `name` (case-insensitive), in head or body. */
export function metaContent(doc: PageDocument, name: string): string | null {
  const lower = name.toLowerCase();
  return doc.metas.find((meta) => meta.name === lower)?.content ?? null;
}

export function metaProperty(doc: PageDocument, property: string): string | null {
  const lower = property.toLowerCase();
  return doc.metas.find((meta) => meta.property === lower)?.content ?? null;
}

export function linksWithRel(doc: PageDocument, rel: string): LinkTag[] {
  return doc.links.filter((link) => link.rel.includes(rel));
}
