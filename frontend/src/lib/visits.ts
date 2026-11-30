/**
 * Reports a page view of the public website for the visitor statistics.
 * Nothing personal is sent: only the page path. The server turns the request into an
 * anonymous daily visitor code (see backend/app/visits.py). Visitors who ask not to be
 * tracked (Do Not Track / Global Privacy Control) are not counted.
 */
import { api } from './api';

let last = { path: '', at: 0 };

export function reportVisit(path: string) {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  if (nav.doNotTrack === '1' || nav.globalPrivacyControl) return;
  const now = Date.now();
  // The same page reported twice within a few seconds (re-renders, double effects) counts once.
  if (path === last.path && now - last.at < 3000) return;
  last = { path, at: now };
  api.post('/public/visit', { path }).catch(() => {
    /* statistics must never disturb the visitor */
  });
}
