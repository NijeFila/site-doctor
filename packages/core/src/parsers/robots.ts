/**
 * robots.txt as specified by RFC 9309: groups, longest-match rule precedence, `*` and `$`
 * in patterns, and merging of groups that name the same crawler. Line numbers are kept so
 * a verdict can point at the line that caused it.
 */

export interface RobotsRule {
  type: 'allow' | 'disallow';
  pattern: string;
  line: number;
}

export interface RobotsGroup {
  /** Product tokens as written, lower-cased. */
  agents: string[];
  rules: RobotsRule[];
  line: number;
}

export interface RobotsTxt {
  groups: RobotsGroup[];
  sitemaps: string[];
  /** Lines a crawler would skip or misread. */
  warnings: {
    line: number;
    text: string;
    reason: 'syntax' | 'rule-outside-group' | 'unknown-directive';
  }[];
  /** True when the file was longer than the parse limit and the rest was ignored. */
  truncated: boolean;
}

export interface RobotsVerdict {
  allowed: boolean;
  /** The rule that decided, or null when nothing matched (allowed by default). */
  rule: RobotsRule | null;
  /** Which group applied: one naming the crawler, the `*` group, or none. */
  matchedBy: 'agent' | 'wildcard' | 'none';
}

/** RFC 9309 section 2.5: crawlers must parse at least 500 KiB. */
export const ROBOTS_PARSE_LIMIT = 500 * 1024;

const KNOWN = new Set([
  'user-agent',
  'allow',
  'disallow',
  'sitemap',
  'crawl-delay',
  'host',
  'clean-param',
  'request-rate',
  'visit-time',
  'noindex',
]);

export function parseRobots(text: string): RobotsTxt {
  const truncated = text.length > ROBOTS_PARSE_LIMIT;
  const body = truncated ? text.slice(0, ROBOTS_PARSE_LIMIT) : text;
  const result: RobotsTxt = { groups: [], sitemaps: [], warnings: [], truncated };
  let current: RobotsGroup | null = null;
  let collectingAgents = false;

  body.split(/\r\n|\r|\n/).forEach((rawLine, index) => {
    const line = index + 1;
    const content =
      rawLine
        .replace(/^\uFEFF/, '')
        .split('#')[0]
        ?.trim() ?? '';
    if (content === '') return;
    const colon = content.indexOf(':');
    if (colon <= 0) {
      result.warnings.push({ line, text: rawLine.trim(), reason: 'syntax' });
      return;
    }
    const key = content.slice(0, colon).trim().toLowerCase();
    const value = content.slice(colon + 1).trim();

    if (key === 'user-agent') {
      if (!collectingAgents || current === null) {
        current = { agents: [], rules: [], line };
        result.groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      collectingAgents = true;
      return;
    }
    if (key === 'sitemap') {
      if (value !== '') result.sitemaps.push(value);
      return;
    }
    if (key === 'allow' || key === 'disallow') {
      collectingAgents = false;
      if (current === null) {
        result.warnings.push({ line, text: rawLine.trim(), reason: 'rule-outside-group' });
        return;
      }
      // An empty Disallow allows everything; it matches nothing as a pattern.
      if (value !== '') current.rules.push({ type: key, pattern: value, line });
      return;
    }
    collectingAgents = false;
    if (!KNOWN.has(key))
      result.warnings.push({ line, text: rawLine.trim(), reason: 'unknown-directive' });
  });
  return result;
}

/** The product token of a user-agent line: "Googlebot/2.1" -> "googlebot". */
function productToken(agent: string): string {
  return /^[a-z_-]+|\*/.exec(agent)?.[0] ?? agent;
}

/** Percent-encodes characters that URLs never carry raw, so patterns and paths compare alike. */
function normalizePattern(pattern: string): string {
  return pattern.replace(/[^\x21-\x7e]/gu, (ch) => encodeURIComponent(ch));
}

/**
 * Patterns have only `*` and a final `$`, so they are matched segment by segment in linear
 * time. A regular expression built from a pattern full of wildcards can backtrack for hours,
 * and robots.txt is written by the site being checked.
 */
export function patternMatches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$');
  const body = normalizePattern(anchored ? pattern.slice(0, -1) : pattern);
  const [head = '', ...rest] = body.split('*');
  if (!path.startsWith(head)) return false;
  const tail = rest.pop();
  if (tail === undefined) return !anchored || path.length === head.length;
  let position = head.length;
  for (const segment of rest) {
    const found = path.indexOf(segment, position);
    if (found === -1) return false;
    position = found + segment.length;
  }
  return anchored
    ? path.length - tail.length >= position && path.endsWith(tail)
    : path.includes(tail, position);
}

/**
 * Whether `token` may fetch `pathWithQuery` (e.g. "/shop?id=1").
 * Groups naming the token are merged; without one, `*` groups apply.
 */
export function evaluateRobots(
  robots: RobotsTxt,
  token: string,
  pathWithQuery: string,
): RobotsVerdict {
  if (pathWithQuery === '/robots.txt') return { allowed: true, rule: null, matchedBy: 'none' };
  const wanted = token.toLowerCase();
  let groups = robots.groups.filter((g) =>
    g.agents.some((agent) => productToken(agent) === wanted),
  );
  let matchedBy: RobotsVerdict['matchedBy'] = 'agent';
  if (groups.length === 0) {
    groups = robots.groups.filter((g) => g.agents.includes('*'));
    matchedBy = groups.length > 0 ? 'wildcard' : 'none';
  }

  let best: RobotsRule | null = null;
  for (const rule of groups.flatMap((g) => g.rules)) {
    if (!patternMatches(rule.pattern, pathWithQuery)) continue;
    const longer = best === null || rule.pattern.length > best.pattern.length;
    const tieGoesToAllow =
      best !== null && rule.pattern.length === best.pattern.length && rule.type === 'allow';
    if (longer || tieGoesToAllow) best = rule;
  }
  return { allowed: best === null || best.type === 'allow', rule: best, matchedBy };
}

/** Whether the file names this token in any group (as opposed to relying on `*`). */
export function namesAgent(robots: RobotsTxt, token: string): boolean {
  const wanted = token.toLowerCase();
  return robots.groups.some((g) => g.agents.some((agent) => productToken(agent) === wanted));
}
