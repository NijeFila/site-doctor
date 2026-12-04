/**
 * Crawlers and robots.txt tokens Site Doctor evaluates, from each operator's own
 * documentation. Update `CRAWLER_REGISTRY_VERSION` and `verified` when entries change.
 *
 * Nothing here is used to send requests: Site Doctor always fetches as itself.
 */

export const CRAWLER_REGISTRY_VERSION = '2026-12-04';

export type CrawlerPurpose =
  /** Builds a search engine index. */
  | 'search'
  /** Indexes pages to cite or link them in AI-generated answers. */
  | 'ai-search'
  /** Fetches a page because a person asked an assistant to. */
  | 'user-fetch'
  /** Collects content that may be used to train models. */
  | 'ai-training'
  /** A robots.txt token that controls how another crawler's data is used; not a crawler itself. */
  | 'training-control';

export interface CrawlerDefinition {
  /** robots.txt product token. */
  token: string;
  name: string;
  operator: string;
  purpose: CrawlerPurpose;
  /** What the operator documents about robots.txt. */
  robots: 'obeys' | 'may-ignore' | 'not-a-crawler';
  /** Whether the operator documents honoring `<meta name="robots">` and X-Robots-Tag. */
  honorsIndexingDirectives: boolean;
  /** Token whose rules apply when this one is not named (Applebot falls back to Googlebot). */
  fallbackToken?: string;
  docs: string;
  verified: string;
  note?: string;
}

export const CRAWLERS: readonly CrawlerDefinition[] = [
  {
    token: 'Googlebot',
    name: 'Googlebot',
    operator: 'Google',
    purpose: 'search',
    robots: 'obeys',
    honorsIndexingDirectives: true,
    docs: 'https://developers.google.com/search/docs/crawling-indexing/google-common-crawlers',
    verified: '2026-12-04',
  },
  {
    token: 'bingbot',
    name: 'Bingbot',
    operator: 'Microsoft',
    purpose: 'search',
    robots: 'obeys',
    honorsIndexingDirectives: true,
    docs: 'https://www.bing.com/webmasters/help/which-crawlers-does-bing-use-8c184ec0',
    verified: '2026-12-04',
    note: 'The Bing help page renders with JavaScript and could not be re-read automatically; the token is unchanged in Bing Webmaster Guidelines.',
  },
  {
    token: 'Applebot',
    name: 'Applebot',
    operator: 'Apple',
    purpose: 'search',
    robots: 'obeys',
    honorsIndexingDirectives: false,
    fallbackToken: 'Googlebot',
    docs: 'https://support.apple.com/en-us/119829',
    verified: '2026-12-04',
    note: 'Used for Siri, Spotlight and Safari suggestions. Follows Googlebot rules when robots.txt does not name Applebot.',
  },
  {
    token: 'OAI-SearchBot',
    name: 'OAI-SearchBot',
    operator: 'OpenAI',
    purpose: 'ai-search',
    robots: 'obeys',
    honorsIndexingDirectives: false,
    docs: 'https://developers.openai.com/api/docs/bots',
    verified: '2026-12-04',
    note: 'Surfaces sites in ChatGPT search results.',
  },
  {
    token: 'Claude-SearchBot',
    name: 'Claude-SearchBot',
    operator: 'Anthropic',
    purpose: 'ai-search',
    robots: 'obeys',
    honorsIndexingDirectives: false,
    docs: 'https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler',
    verified: '2026-12-04',
  },
  {
    token: 'PerplexityBot',
    name: 'PerplexityBot',
    operator: 'Perplexity',
    purpose: 'ai-search',
    robots: 'obeys',
    honorsIndexingDirectives: false,
    docs: 'https://docs.perplexity.ai/guides/bots',
    verified: '2026-12-04',
    note: 'Perplexity states it is not used to train foundation models.',
  },
  {
    token: 'GPTBot',
    name: 'GPTBot',
    operator: 'OpenAI',
    purpose: 'ai-training',
    robots: 'obeys',
    honorsIndexingDirectives: false,
    docs: 'https://developers.openai.com/api/docs/bots',
    verified: '2026-12-04',
  },
  {
    token: 'ClaudeBot',
    name: 'ClaudeBot',
    operator: 'Anthropic',
    purpose: 'ai-training',
    robots: 'obeys',
    honorsIndexingDirectives: false,
    docs: 'https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler',
    verified: '2026-12-04',
  },
  {
    token: 'CCBot',
    name: 'CCBot',
    operator: 'Common Crawl',
    purpose: 'ai-training',
    robots: 'obeys',
    honorsIndexingDirectives: false,
    docs: 'https://commoncrawl.org/ccbot',
    verified: '2026-12-04',
    note: 'Builds an open web archive that many organizations use, including for model training.',
  },
  {
    token: 'meta-externalagent',
    name: 'Meta-ExternalAgent',
    operator: 'Meta',
    purpose: 'ai-training',
    robots: 'obeys',
    honorsIndexingDirectives: false,
    docs: 'https://developers.facebook.com/docs/sharing/webmasters/web-crawlers',
    verified: '2026-12-04',
    note: 'Meta lists training AI models and indexing content as its uses.',
  },
  {
    token: 'Google-Extended',
    name: 'Google-Extended',
    operator: 'Google',
    purpose: 'training-control',
    robots: 'not-a-crawler',
    honorsIndexingDirectives: false,
    docs: 'https://developers.google.com/search/docs/crawling-indexing/google-common-crawlers',
    verified: '2026-12-04',
    note: 'Controls use for Gemini training and grounding outside Search. Does not affect Google Search or AI Overviews.',
  },
  {
    token: 'Applebot-Extended',
    name: 'Applebot-Extended',
    operator: 'Apple',
    purpose: 'training-control',
    robots: 'not-a-crawler',
    honorsIndexingDirectives: false,
    docs: 'https://support.apple.com/en-us/119829',
    verified: '2026-12-04',
    note: 'Controls use of Applebot data for Apple’s foundation models. Does not affect search.',
  },
  {
    token: 'ChatGPT-User',
    name: 'ChatGPT-User',
    operator: 'OpenAI',
    purpose: 'user-fetch',
    robots: 'may-ignore',
    honorsIndexingDirectives: false,
    docs: 'https://developers.openai.com/api/docs/bots',
    verified: '2026-12-04',
    note: 'OpenAI: “Because these actions are initiated by a user, robots.txt rules may not apply.”',
  },
  {
    token: 'Claude-User',
    name: 'Claude-User',
    operator: 'Anthropic',
    purpose: 'user-fetch',
    robots: 'obeys',
    honorsIndexingDirectives: false,
    docs: 'https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler',
    verified: '2026-12-04',
  },
  {
    token: 'Perplexity-User',
    name: 'Perplexity-User',
    operator: 'Perplexity',
    purpose: 'user-fetch',
    robots: 'may-ignore',
    honorsIndexingDirectives: false,
    docs: 'https://docs.perplexity.ai/guides/bots',
    verified: '2026-12-04',
    note: 'Perplexity: “this fetcher generally ignores robots.txt rules.”',
  },
  {
    token: 'meta-externalfetcher',
    name: 'Meta-ExternalFetcher',
    operator: 'Meta',
    purpose: 'user-fetch',
    robots: 'may-ignore',
    honorsIndexingDirectives: false,
    docs: 'https://developers.facebook.com/docs/sharing/webmasters/web-crawlers',
    verified: '2026-12-04',
    note: 'Meta: it “may bypass robots.txt because it performs fetches that were requested by the user.”',
  },
];

export function crawlersFor(purpose: CrawlerPurpose): CrawlerDefinition[] {
  return CRAWLERS.filter((crawler) => crawler.purpose === purpose);
}
