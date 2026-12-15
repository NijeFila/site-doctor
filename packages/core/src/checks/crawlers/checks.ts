import { defineCheck, outcome, type CheckOutcome } from '../../engine/check.js';
import type { ScanContext } from '../../engine/context.js';
import { evaluateRobots, namesAgent } from '../../parsers/robots.js';
import { getMainDocument } from '../shared/document.js';
import {
  getRobotsTxt,
  indexingDirectives,
  robotsReliability,
  type RobotsFact,
  type RobotsReliability,
} from '../shared/robots.js';
import {
  crawlersFor,
  CRAWLER_REGISTRY_VERSION,
  type CrawlerDefinition,
  type CrawlerPurpose,
} from './registry.js';

interface Access {
  crawler: CrawlerDefinition;
  /** null when robots.txt could not be read on our side. */
  allowed: boolean | null;
  rule: string;
  noindex: boolean | null;
}

function robotsDecision(
  fact: RobotsFact,
  crawler: CrawlerDefinition,
  path: string,
): Pick<Access, 'allowed' | 'rule'> {
  switch (fact.state) {
    case 'unknown':
      return { allowed: null, rule: '' };
    case 'unavailable':
      return { allowed: true, rule: `robots.txt HTTP ${fact.status}: no restrictions` };
    case 'unreachable':
      return {
        allowed: false,
        rule: `robots.txt ${fact.status === null ? 'unreachable' : `HTTP ${fact.status}`}: treated as disallow all`,
      };
    case 'ok': {
      // Applebot follows Googlebot's rules when robots.txt does not mention it.
      const token =
        crawler.fallbackToken !== undefined &&
        !namesAgent(fact.robots, crawler.token) &&
        namesAgent(fact.robots, crawler.fallbackToken)
          ? crawler.fallbackToken
          : crawler.token;
      const verdict = evaluateRobots(fact.robots, token, path);
      const rule =
        verdict.rule === null
          ? ''
          : `line ${verdict.rule.line}: ${verdict.rule.type === 'allow' ? 'Allow' : 'Disallow'}: ${verdict.rule.pattern}`;
      return {
        allowed: verdict.allowed,
        rule: token === crawler.token ? rule : `${rule} (${token} rules)`.trim(),
      };
    }
  }
}

interface Evaluation {
  accesses: Access[];
  url: string;
  robots: RobotsFact;
  reliability: RobotsReliability;
}

async function evaluate(ctx: ScanContext, purpose: CrawlerPurpose): Promise<Evaluation> {
  const page = await getMainDocument(ctx);
  const url = page.chain.hops.at(-1)?.url ?? ctx.target.url.toString();
  const parsed = new URL(url);
  const robots = await getRobotsTxt(ctx, parsed.origin);
  const reliability = robotsReliability(page, robots);
  const path = `${parsed.pathname}${parsed.search}`;
  const accesses = crawlersFor(purpose).map((crawler): Access => {
    const decision =
      reliability === 'usable'
        ? robotsDecision(robots, crawler, path)
        : { allowed: null, rule: '' };
    const noindex =
      crawler.honorsIndexingDirectives && page.ok
        ? indexingDirectives(page.doc, page.response, crawler.token.toLowerCase()).noindex
        : null;
    return { crawler, ...decision, noindex };
  });
  return { accesses, url, robots, reliability };
}

/** The outcome when robots.txt says nothing about crawlers, or null when it can be judged. */
function unjudged(evaluation: Evaluation): CheckOutcome | null {
  if (evaluation.reliability === 'site-unreachable')
    return outcome.other('no-page', 'not_applicable');
  if (evaluation.accesses.some((a) => a.allowed === null))
    return outcome.other('not-measured', 'unavailable', common(evaluation));
  return null;
}

function table(evaluation: Evaluation) {
  return {
    type: 'table' as const,
    key: 'crawler_access',
    columns: ['crawler', 'operator', 'robots_txt', 'rule', 'noindex', 'documented_behavior'],
    rows: evaluation.accesses.map((a) => ({
      crawler: a.crawler.token,
      operator: a.crawler.operator,
      robots_txt: a.allowed === null ? 'unknown' : a.allowed ? 'allowed' : 'blocked',
      rule: a.rule,
      noindex: a.noindex,
      documented_behavior: a.crawler.robots,
    })),
  };
}

function sources(evaluation: Evaluation) {
  return [
    { kind: 'http', detail: evaluation.robots.url },
    { kind: 'derived', detail: `crawler registry ${CRAWLER_REGISTRY_VERSION}` },
  ];
}

function names(accesses: Access[]): string[] {
  return accesses.map((a) => a.crawler.token);
}

function common(evaluation: Evaluation): Pick<CheckOutcome, 'evidence' | 'sources'> {
  return { evidence: [table(evaluation)], sources: sources(evaluation) };
}

export const searchEngines = defineCheck({
  id: 'crawlers.search-engines',
  category: 'crawlers',
  profiles: ['site'],
  async run(ctx) {
    const evaluation = await evaluate(ctx, 'search');
    const skip = unjudged(evaluation);
    if (skip !== null) return skip;
    const blocked = evaluation.accesses.filter((a) => a.allowed === false);
    const major = blocked.filter(
      (a) => a.crawler.token === 'Googlebot' || a.crawler.token === 'bingbot',
    );
    const params = { url: evaluation.url, blocked: names(blocked) };
    if (major.length > 0) return outcome.fail('blocked', 'high', { params, ...common(evaluation) });
    if (blocked.length > 0)
      return outcome.warn('partly-blocked', 'low', { params, ...common(evaluation) });
    return outcome.pass('allowed', { params, ...common(evaluation) });
  },
});

export const aiSearch = defineCheck({
  id: 'crawlers.ai-search',
  category: 'crawlers',
  profiles: ['site'],
  async run(ctx) {
    const evaluation = await evaluate(ctx, 'ai-search');
    const skip = unjudged(evaluation);
    if (skip !== null) return skip;
    const blocked = evaluation.accesses.filter((a) => a.allowed === false);
    const params = {
      url: evaluation.url,
      blocked: names(blocked),
      allowed: names(evaluation.accesses.filter((a) => a.allowed === true)),
    };
    // Blocking AI search is a legitimate choice; it is flagged gently so it is never a surprise.
    if (blocked.length > 0)
      return outcome.warn('blocked', 'low', { params, ...common(evaluation) });
    return outcome.pass('allowed', { params, ...common(evaluation) });
  },
});

export const aiTraining = defineCheck({
  id: 'crawlers.ai-training',
  category: 'crawlers',
  profiles: ['site'],
  async run(ctx) {
    const evaluation = await evaluate(ctx, 'ai-training');
    const controls = await evaluate(ctx, 'training-control');
    const merged = { ...evaluation, accesses: [...evaluation.accesses, ...controls.accesses] };
    const skip = unjudged(merged);
    if (skip !== null) return skip;
    const blocked = merged.accesses.filter((a) => a.allowed === false);
    const allowed = merged.accesses.filter((a) => a.allowed === true);
    const params = { blocked: names(blocked), allowed: names(allowed) };
    // A policy choice either way, so never a warning.
    if (blocked.length === 0) return outcome.pass('allowed', { params, ...common(merged) });
    if (allowed.length === 0) return outcome.pass('blocked', { params, ...common(merged) });
    return outcome.pass('mixed', { params, ...common(merged) });
  },
});

export const userFetchers = defineCheck({
  id: 'crawlers.user-fetchers',
  category: 'crawlers',
  profiles: ['site'],
  async run(ctx) {
    const evaluation = await evaluate(ctx, 'user-fetch');
    const skip = unjudged(evaluation);
    if (skip !== null) return skip;
    const blocked = evaluation.accesses.filter((a) => a.allowed === false);
    const ignoring = evaluation.accesses.filter((a) => a.crawler.robots === 'may-ignore');
    const params = { blocked: names(blocked), mayIgnore: names(ignoring) };
    return outcome.pass(blocked.length > 0 ? 'some-blocked' : 'allowed', {
      params,
      ...common(evaluation),
    });
  },
});

/** Below this many words the HTML alone says little about what the page is. */
const THIN_WORDS = 50;
const SCRIPT_HEAVY_BYTES = 50_000;

export const pageText = defineCheck({
  id: 'crawlers.page-text',
  category: 'crawlers',
  profiles: ['site'],
  async run(ctx) {
    const page = await getMainDocument(ctx);
    if (!page.ok) {
      return page.reason === 'bot-challenge'
        ? outcome.other('bot-challenge', 'inconclusive')
        : outcome.other('no-page', 'not_applicable');
    }
    const { text, scriptCount, inlineScriptBytes } = page.doc;
    const params = {
      words: text.words,
      scripts: scriptCount,
      inlineScriptKb: Math.round(inlineScriptBytes / 1024),
    };
    const extra = {
      params,
      evidence: [
        { type: 'fact' as const, key: 'words', value: text.words },
        { type: 'fact' as const, key: 'text_sample', value: text.sample },
        { type: 'fact' as const, key: 'script_tags', value: scriptCount },
      ],
      sources: [{ kind: 'html', detail: 'server-rendered HTML, no JavaScript executed' }],
    };
    const scriptHeavy = scriptCount >= 5 || inlineScriptBytes > SCRIPT_HEAVY_BYTES;
    if (text.words < THIN_WORDS && scriptHeavy)
      return outcome.warn('script-rendered', 'medium', extra);
    if (text.words < THIN_WORDS) return outcome.warn('little-text', 'low', extra);
    return outcome.pass('text-present', extra);
  },
});

export const crawlerChecks = [searchEngines, aiSearch, aiTraining, userFetchers, pageText];
