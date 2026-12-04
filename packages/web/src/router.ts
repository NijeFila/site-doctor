import { useEffect, useState } from 'preact/hooks';

/**
 * Hash routes, so the UI works from any static host and the server needs no route list.
 * `#/report/<id>` style paths; the part after the first segment is the parameter.
 */
export interface Route {
  name: string;
  param: string | null;
}

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#\/?/, '');
  const [name = '', ...rest] = path.split('/');
  return {
    name: name || 'site',
    param: rest.length > 0 ? decodeURIComponent(rest.join('/')) : null,
  };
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
