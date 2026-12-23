import { useMemo, useSyncExternalStore } from 'react';
import type { AnchorHTMLAttributes, MouseEvent } from 'react';
import { url } from './http';

const subscribe = (listener: () => void) => {
  window.addEventListener('popstate', listener);
  return () => window.removeEventListener('popstate', listener);
};
const snapshot = () => window.location.pathname + window.location.search;

export function useLocation() {
  const href = useSyncExternalStore(subscribe, snapshot);
  return useMemo(() => new URL(href, window.location.origin), [href]);
}

export function navigate(href: string, replace = false) {
  if (href === snapshot()) return;
  window.history[replace ? 'replaceState' : 'pushState'](null, '', href);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function withQuery(href: string, changes: Record<string, unknown>) {
  const target = new URL(href, window.location.origin);
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined || value === null || value === '') target.searchParams.delete(key);
    else target.searchParams.set(key, String(value));
  }
  return target.pathname + (target.searchParams.size ? '?' + target.searchParams : '');
}

export function followLink(event: MouseEvent<HTMLAnchorElement>) {
  const anchor = event.currentTarget;
  // Let the browser handle new tabs, windows, downloads and external links.
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
    || (anchor.target && anchor.target !== '_self') || anchor.hasAttribute('download') || anchor.origin !== window.location.origin) return;
  event.preventDefault();
  navigate(anchor.pathname + anchor.search);
}

export function AppLink({ onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a {...props} onClick={event => { onClick?.(event); followLink(event); }}/>;
}

export function factorExperimentsPath(factorId: string) {
  return `/factors/${encodeURIComponent(factorId)}/experiments`;
}

export function factorPath(factorId: string, experimentId?: string, options: Record<string, unknown> = {}) {
  return url(experimentId ? `${factorExperimentsPath(factorId)}/${encodeURIComponent(experimentId)}`
    : `/factors/${encodeURIComponent(factorId)}`, options);
}

export type View = 'factors' | 'factor' | 'factorExperiments' | 'experiments' | 'mining' | 'allocation' | 'compare' | 'favorites' | 'missing';
export function readRoute(location: URL): { view: View; factorId?: string; experimentId?: string } {
  const path = location.pathname.replace(/\/$/, '') || '/';
  if (path === '/' || path === '/factors') return { view: 'factors' };
  if (['/experiments', '/mining', '/allocation', '/compare', '/favorites'].includes(path)) return { view: path.slice(1) as View };
  const match = path.match(/^\/factors\/([^/]+)(\/experiments(?:\/([^/]+))?)?$/);
  if (match) {
    try { return { view: match[2] && !match[3] ? 'factorExperiments' : 'factor',
      factorId: decodeURIComponent(match[1]), experimentId: match[3] ? decodeURIComponent(match[3]) : undefined }; }
    catch { /* A malformed URL is shown as an unavailable page. */ }
  }
  return { view: 'missing' };
}

export function comparisonIds(value: string | null) {
  return [...new Set((value || '').split(',').filter(Boolean))].slice(0, 20);
}
