import type { ScanContext } from '../../engine/context.js';
import { parseHtml, type PageDocument } from '../../parsers/html.js';
import type { RedirectChain } from '../../net/redirects.js';
import type { HttpResponse } from '../../net/types.js';
import { decodeBody, getMainPage, getPage, isBotChallenge, isHtml } from './page.js';

export type DocumentFact =
  | { ok: true; chain: RedirectChain; response: HttpResponse; doc: PageDocument; html: string }
  | {
      ok: false;
      chain: RedirectChain;
      /**
       * - `no-page`: the request failed or redirects broke (http.reachability explains why).
       * - `error-status`: the final response was not 2xx.
       * - `bot-challenge`: a bot-protection page answered instead of the site.
       * - `not-html`: the final response is not an HTML document.
       */
      reason: 'no-page' | 'error-status' | 'bot-challenge' | 'not-html';
      response?: HttpResponse;
    };

function toDocument(chain: RedirectChain): DocumentFact {
  const response = chain.outcome === 'ok' ? chain.hops.at(-1) : undefined;
  if (response === undefined) return { ok: false, chain, reason: 'no-page' };
  if (isBotChallenge(response)) return { ok: false, chain, reason: 'bot-challenge', response };
  if (response.status < 200 || response.status >= 300)
    return { ok: false, chain, reason: 'error-status', response };
  if (!isHtml(response)) return { ok: false, chain, reason: 'not-html', response };
  const html = decodeBody(response);
  return { ok: true, chain, response, doc: parseHtml(html), html };
}

/** The parsed start page. Parsed once per scan however many checks ask. */
export function getMainDocument(ctx: ScanContext): Promise<DocumentFact> {
  return ctx.memo('document:main', async () => toDocument(await getMainPage(ctx)));
}

export function getDocument(ctx: ScanContext, url: string): Promise<DocumentFact> {
  return ctx.memo(`document:${url}`, async () => toDocument(await getPage(ctx, url)));
}
