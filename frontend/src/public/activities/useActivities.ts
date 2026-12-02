/** Public data for school activities: the listing (with filters) and one activity. */
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import type { ActivityDetail, ActivityList } from '../../lib/types';

export interface ActivityFilters {
  category?: string;
  type?: 'all' | 'photo' | 'video';
  year?: string;
}

const query = (f: ActivityFilters, page: number, limit: number) => {
  const p = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (f.category) p.set('category', f.category);
  if (f.type && f.type !== 'all') p.set('type', f.type);
  if (f.year) p.set('year', f.year);
  return `/public/activities?${p}`;
};

/** A fixed number of the newest activities (home-page strips). */
export function useLatestActivities(limit: 3 | 6, category?: string) {
  return useQuery({
    queryKey: ['public-activities', 'latest', limit, category ?? ''],
    queryFn: () => api.get<ActivityList>(query({ category }, 1, limit)),
  });
}

/** All activities, 12 per page, loaded page by page ("Show more"). */
export function useActivityPages(filters: ActivityFilters) {
  return useInfiniteQuery({
    queryKey: ['public-activities', 'all', filters],
    queryFn: ({ pageParam }) => api.get<ActivityList>(query(filters, pageParam, 12)),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page < last.pages ? last.page + 1 : undefined),
    placeholderData: keepPreviousData,
  });
}

/** One activity: by slug on the website, by id in the admin preview (drafts too). */
export function useActivityDetail(key: string, preview: boolean) {
  const byId = preview && /^\d+$/.test(key);
  return useQuery({
    queryKey: ['public-activities', 'detail', byId ? `id:${key}` : key],
    queryFn: () => api.get<ActivityDetail>(byId ? `/admin/activities/${key}/preview` : `/public/activities/${encodeURIComponent(key)}`),
    retry: false,
  });
}

export const imageUrl = (id: number, size: 'thumb' | 'large' = 'thumb') => `/api/public/images/${id}/${size}`;

/** "2026–2027" for the school year starting in 2026. */
export const schoolYearLabel = (start: number) => `${start}–${start + 1}`;

/** Intl locale for the visitor's language, falling back to English for codes Intl doesn't know. */
export function safeLocale(lang: string): string {
  try {
    return Intl.DateTimeFormat.supportedLocalesOf([lang]).length ? lang : 'en';
  } catch {
    return 'en';
  }
}

type Ui = (key: 'act_photo_one' | 'act_photo_count' | 'act_video_one' | 'act_video_count') => string;

/** "1 photo" / "9 photos", "1 video" / "2 videos" in the visitor's language. */
export function countText(ui: Ui, kind: 'photo' | 'video', n: number): string {
  if (n === 1) return ui(kind === 'photo' ? 'act_photo_one' : 'act_video_one');
  return ui(kind === 'photo' ? 'act_photo_count' : 'act_video_count').replace('{n}', String(n));
}
