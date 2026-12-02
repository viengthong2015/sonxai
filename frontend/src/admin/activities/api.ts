/** Data access for the Activities admin screens. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import type { ActivityCategory, ActivityItem, AdminActivity } from '../../lib/types';

export const imageUrl = (id: number, size: 'thumb' | 'large' = 'thumb') => `/api/public/images/${id}/${size}`;

export function useActivities() {
  return useQuery({ queryKey: ['activities'], queryFn: () => api.get<AdminActivity[]>('/admin/activities') });
}

export function useActivity(id: number) {
  return useQuery({
    queryKey: ['activity', id],
    queryFn: () => api.get<AdminActivity>(`/admin/activities/${id}`),
    enabled: Number.isFinite(id),
  });
}

export function useCategories() {
  return useQuery({ queryKey: ['activity-categories'], queryFn: () => api.get<ActivityCategory[]>('/admin/activity-categories') });
}

/** Refresh everything that shows activity data after a change. */
export function useRefreshActivities() {
  const qc = useQueryClient();
  return (id?: number) => {
    qc.invalidateQueries({ queryKey: ['activities'] });
    if (id !== undefined) qc.invalidateQueries({ queryKey: ['activity', id] });
    qc.invalidateQueries({ queryKey: ['public-activities'] });
  };
}

export const saveActivity = (id: number, patch: Partial<AdminActivity>) => api.put<AdminActivity>(`/admin/activities/${id}`, patch);
export const createActivity = (title: string) => api.post<AdminActivity>('/admin/activities', { title: { en: title } });
export const deleteActivity = (id: number) => api.del(`/admin/activities/${id}`);
export const saveItem = (id: number, patch: Pick<ActivityItem, 'caption' | 'alt'>) => api.put<ActivityItem>(`/admin/activity-items/${id}`, patch);
