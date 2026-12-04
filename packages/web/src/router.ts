import { useEffect, useState } from 'preact/hooks';

/**
 * Hash routes, so the UI works from any static host and the server needs no route list.
 * `#/report/<id>` style paths; the part after the first segment is the parameter.
 */
export interface Route {
  name: string;
  param: string | null;
}

/**
 * Report and monitor IDs are base64url. Anything else in the parameter is ignored: it ends up
 * in API paths, and a crafted link must not be able to point an admin's authorised requests
 * at another endpoint (`#/monitoring/..%2F..%2Fapi%2F…`).
 */
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#\/?/, '');
  const [name = '', ...rest] = path.split('/');
  const param = rest.join('/');
  return { name: name || 'site', param: ID.test(param) ? param : null };
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  useEffect(() => {
    const update = () => setRoute(parseRoute(location.hash));
    addEventListener('hashchange', update);
    return () => removeEventListener('hashchange', update);
  }, []);
  return route;
}

export function href(name: string, param?: string): string {
  return param === undefined ? `#/${name}` : `#/${name}/${encodeURIComponent(param)}`;
}
