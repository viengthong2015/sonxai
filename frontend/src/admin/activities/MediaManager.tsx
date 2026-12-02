/**
 * Photos and videos of an activity.
 *  - Drop many photos at once (or pick several); they upload three at a time, each with its
 *    own progress and error, and are resized on the server.
 *  - Add YouTube or Facebook videos by link.
 *  - Reorder by dragging (or Move up / Move down), write a caption or short story per item,
 *    choose the cover, delete.
 */
import { useRef, useState, type DragEvent } from 'react';
import { api, errorMessage } from '../../lib/api';
import { SOURCE_LANG } from '../../lib/i18n';
import { useToast } from '../../lib/toast';
import type { ActivityItem, AdminActivity } from '../../lib/types';
import { Modal, Spinner, useConfirm } from '../components/ui';
import { useAT } from '../i18n';
import { imageUrl, saveActivity, saveItem, useRefreshActivities } from './api';

const ACCEPT = 'image/jpeg,image/png,image/webp';
const PARALLEL = 3;

interface Upload {
  key: string;
  name: string;
  preview: string;
  progress: number;
  error?: string;
}

/** Upload one photo with progress (fetch has no upload progress, XMLHttpRequest does). */
function uploadPhoto(activityId: number, file: File, onProgress: (p: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/admin/activities/${activityId}/photos`);
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let message = `Upload failed (${xhr.status}).`;
      try {
        const body = JSON.parse(xhr.responseText);
        if (typeof body.detail === 'string') message = body.detail;
      } catch {
        /* keep the generic message */
      }
      reject(new Error(message));
    };
    xhr.onerror = () => reject(new Error('Network error. Check the connection and try again.'));
    const fd = new FormData();
    fd.append('file', file);
    xhr.send(fd);
  });
}

function ItemModal({ item, onClose, onSaved }: { item: ActivityItem | null; onClose: () => void; onSaved: () => void }) {
  const at = useAT();
  const toast = useToast();
  const [caption, setCaption] = useState(item?.caption[SOURCE_LANG] ?? '');
  const [alt, setAlt] = useState(item?.alt[SOURCE_LANG] ?? '');
  const [busy, setBusy] = useState(false);
  const thumbRef = useRef<HTMLInputElement>(null);
  if (!item) return null;
  const save = async () => {
    setBusy(true);
    try {
      await saveItem(item.id, { caption: { ...item.caption, [SOURCE_LANG]: caption }, alt: { ...item.alt, [SOURCE_LANG]: alt } });
      toast(at('Saved'));
      onSaved();
      onClose();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const uploadThumb = async (file: File) => {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      await api.put(`/admin/activity-items/${item.id}/thumbnail`, fd);
      toast(at('Thumbnail saved'));
      onSaved();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={item.kind === 'photo' ? at('Photo') : at('Video')} size="md">
      <div className="space-y-4">
        <div>
          <label className="label" htmlFor="item-caption">{at('Caption or short story')}</label>
          <textarea id="item-caption" className="input min-h-[96px]" rows={4} maxLength={1000} value={caption} onChange={(e) => setCaption(e.target.value)} placeholder={at('What is happening in this photo?')} />
          <p className="text-xs text-slate-500 mt-1">{at('Shown under the photo or in the viewer. Do not write children’s full names.')}</p>
        </div>
        {item.kind === 'photo' && (
          <div>
            <label className="label" htmlFor="item-alt">{at('Description for screen readers')}</label>
            <input id="item-alt" className="input" maxLength={300} value={alt} onChange={(e) => setAlt(e.target.value)} placeholder={at('e.g. Students running a relay race on the school field')} />
          </div>
        )}
        {item.video?.provider === 'facebook' && (
          <div>
            <span className="label">{at('Thumbnail')}</span>
            <input ref={thumbRef} type="file" accept={ACCEPT} className="hidden" onChange={(e) => e.target.files?.[0] && uploadThumb(e.target.files[0])} />
            <button type="button" className="btn-secondary !py-1.5 !text-xs" disabled={busy} onClick={() => thumbRef.current?.click()}>
              <i className="fa-solid fa-upload" /> {at('Upload thumbnail')}
            </button>
            <p className="text-xs text-slate-500 mt-1">{at('Facebook videos have no picture of their own; upload one so the video tile is not empty.')}</p>
          </div>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-secondary" onClick={onClose}>{at('Cancel')}</button>
          <button type="button" className="btn-primary" disabled={busy} onClick={save}>{busy && <Spinner className="w-4 h-4" />} {at('Save')}</button>
        </div>
      </div>
    </Modal>
  );
}

export function MediaManager({ activity }: { activity: AdminActivity }) {
  const at = useAT();
  const toast = useToast();
  const confirm = useConfirm();
  const refresh = useRefreshActivities();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [over, setOver] = useState(false);
  const [videoUrl, setVideoUrl] = useState('');
  const [videoError, setVideoError] = useState<string | null>(null);
  const [addingVideo, setAddingVideo] = useState(false);
  const [editing, setEditing] = useState<ActivityItem | null>(null);
  const [dragId, setDragId] = useState<number | null>(null);
  const [order, setOrder] = useState<number[] | null>(null); // optimistic order while saving
  const items = activity.items ?? [];
  const byId = new Map(items.map((i) => [i.id, i]));
  const shown = order ? order.map((id) => byId.get(id)).filter((i): i is ActivityItem => !!i) : items;
  const coverId = activity.cover_item_id ?? items.find((i) => i.kind === 'photo')?.id ?? null;

  const patchUpload = (key: string, patch: Partial<Upload>) => setUploads((list) => list.map((u) => (u.key === key ? { ...u, ...patch } : u)));

  const addFiles = async (files: File[]) => {
    const photos = files.filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic)$/i.test(f.name));
    if (!photos.length) return;
    const batch: (Upload & { file: File })[] = photos.map((f, i) => ({
      key: `${Date.now()}-${i}-${f.name}`,
      name: f.name,
      preview: URL.createObjectURL(f),
      progress: 0,
      file: f,
    }));
    setUploads((list) => [...list, ...batch.map(({ file: _f, ...u }) => u)]);
    let next = 0;
    const worker = async () => {
      while (next < batch.length) {
        const u = batch[next++];
        try {
          await uploadPhoto(activity.id, u.file, (p) => patchUpload(u.key, { progress: p }));
          URL.revokeObjectURL(u.preview);
          setUploads((list) => list.filter((x) => x.key !== u.key));
          refresh(activity.id);
        } catch (e) {
          patchUpload(u.key, { error: errorMessage(e), progress: 0 });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, batch.length) }, worker));
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (e.dataTransfer.files?.length) addFiles(Array.from(e.dataTransfer.files));
  };

  const addVideo = async () => {
    setAddingVideo(true);
    setVideoError(null);
    try {
      await api.post(`/admin/activities/${activity.id}/videos`, { url: videoUrl });
      setVideoUrl('');
      refresh(activity.id);
    } catch (e) {
      setVideoError(errorMessage(e));
    } finally {
      setAddingVideo(false);
    }
  };

  const saveOrder = async (ids: number[]) => {
    setOrder(ids);
    try {
      await api.post(`/admin/activities/${activity.id}/items/reorder`, { ids });
      refresh(activity.id);
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setOrder(null);
    }
  };
  const move = (index: number, d: -1 | 1) => {
    const ids = shown.map((i) => i.id);
    [ids[index], ids[index + d]] = [ids[index + d], ids[index]];
    saveOrder(ids);
  };
  const dropOn = (targetId: number) => {
    if (dragId === null || dragId === targetId) return;
    const ids = shown.map((i) => i.id).filter((id) => id !== dragId);
    ids.splice(ids.indexOf(targetId), 0, dragId);
    setDragId(null);
    saveOrder(ids);
  };

  const setCover = async (item: ActivityItem) => {
    try {
      await saveActivity(activity.id, { cover_item_id: item.id });
      refresh(activity.id);
      toast(at('Cover photo changed'));
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  const remove = async (item: ActivityItem) => {
    const ok = await confirm({
      title: item.kind === 'photo' ? at('Delete this photo?') : at('Remove this video?'),
      message: at('This cannot be undone.'),
      confirmLabel: at('Delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.del(`/admin/activity-items/${item.id}`);
      refresh(activity.id);
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  const thumbOf = (i: ActivityItem) => (i.image ? imageUrl(i.image.id) : i.video?.thumb_url ?? null);

  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <div className="flex-1 min-w-[200px]">
          <h2 className="font-bold text-slate-900">{at('Photos & videos')}</h2>
          <p className="text-sm text-slate-500">
            {at('{n} photos', { n: activity.photo_count })} · {at('{n} videos', { n: activity.video_count })} · {at('Drag to change the order. ★ marks the cover photo.')}
          </p>
        </div>
      </div>

      {/* Drop zone */}
      <input
        ref={fileRef}
        type="file"
        accept={ACCEPT}
        multiple
        className="hidden"
        onChange={(e) => {
          addFiles(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
      <button
        type="button"
        onClick={() => fileRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={`w-full rounded-2xl border-2 border-dashed px-4 py-8 text-center transition ${over ? 'border-brand-500 bg-brand-50' : 'border-slate-300 bg-slate-50 hover:border-brand-400'}`}
      >
        <i className="fa-solid fa-images text-3xl text-brand-600 mb-2" />
        <span className="block font-semibold text-slate-800">{at('Drag photos here, or click to choose (you can pick many)')}</span>
        <span className="block text-xs text-slate-500 mt-1">{at('JPEG, PNG or WebP, up to 15 MB each. Photos are made smaller and their location data is removed.')}</span>
      </button>

      {/* Video link */}
      <div className="mt-4 flex flex-col sm:flex-row gap-2">
        <input
          className="input flex-1"
          value={videoUrl}
          onChange={(e) => setVideoUrl(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && videoUrl.trim() && addVideo()}
          placeholder={at('Paste a YouTube or Facebook video link')}
          aria-label={at('Video link')}
        />
        <button type="button" className="btn-secondary" disabled={!videoUrl.trim() || addingVideo} onClick={addVideo}>
          {addingVideo ? <Spinner className="w-4 h-4" /> : <i className="fa-solid fa-video" />} {at('Add video link')}
        </button>
      </div>
      {videoError && <p className="mt-1.5 text-sm text-rose-600">{videoError}</p>}

      {/* Items and uploads */}
      {(shown.length > 0 || uploads.length > 0) && (
        <ul className="mt-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
          {shown.map((i, index) => {
            const thumb = thumbOf(i);
            const caption = i.caption[SOURCE_LANG];
            return (
              <li
                key={i.id}
                draggable
                onDragStart={() => setDragId(i.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => dropOn(i.id)}
                className={`group rounded-xl border bg-white overflow-hidden ${dragId === i.id ? 'opacity-50' : ''} ${i.id === coverId ? 'border-marigold-400 ring-2 ring-marigold-300/40' : 'border-slate-200'}`}
              >
                <div className="relative aspect-[4/3] bg-slate-100 cursor-grab active:cursor-grabbing">
                  {thumb ? <img src={thumb} alt="" className="w-full h-full object-cover" loading="lazy" draggable={false} /> : <span className="absolute inset-0 flex items-center justify-center text-slate-400"><i className="fa-brands fa-facebook text-3xl" /></span>}
                  {i.kind === 'video' && (
                    <span className="absolute inset-0 flex items-center justify-center pointer-events-none">
                      <span className="w-10 h-10 rounded-full bg-slate-900/70 text-white flex items-center justify-center"><i className="fa-solid fa-play text-sm ml-0.5" /></span>
                    </span>
                  )}
                  {i.id === coverId && <span className="absolute top-1.5 left-1.5 rounded-md bg-marigold-400 text-slate-900 text-[11px] font-bold px-1.5 py-0.5"><i className="fa-solid fa-star mr-1" />{at('Cover')}</span>}
                  <span className="absolute top-1.5 right-1.5 rounded-md bg-white/90 text-slate-600 text-[11px] font-bold px-1.5 py-0.5 tabular-nums">{index + 1}</span>
                </div>
                <div className="p-2">
                  <p className={`text-xs truncate ${caption ? 'text-slate-700' : 'text-slate-400 italic'}`} title={caption}>{caption || at('No caption')}</p>
                  <div className="flex items-center gap-0.5 mt-1">
                    <button type="button" className="icon-btn !w-7 !h-7" onClick={() => setEditing(i)} aria-label={at('Edit caption')} title={at('Edit caption')}><i className="fa-solid fa-pen text-xs" /></button>
                    {i.image && i.kind === 'photo' && i.id !== coverId && (
                      <button type="button" className="icon-btn !w-7 !h-7" onClick={() => setCover(i)} aria-label={at('Use as cover')} title={at('Use as cover')}><i className="fa-regular fa-star text-xs" /></button>
                    )}
                    <span className="flex-1" />
                    <button type="button" className="icon-btn !w-7 !h-7" disabled={index === 0} onClick={() => move(index, -1)} aria-label={at('Move up')} title={at('Move up')}><i className="fa-solid fa-arrow-left text-xs" /></button>
                    <button type="button" className="icon-btn !w-7 !h-7" disabled={index === shown.length - 1} onClick={() => move(index, 1)} aria-label={at('Move down')} title={at('Move down')}><i className="fa-solid fa-arrow-right text-xs" /></button>
                    <button type="button" className="icon-btn !w-7 !h-7 hover:!text-rose-600" onClick={() => remove(i)} aria-label={at('Delete')} title={at('Delete')}><i className="fa-solid fa-trash text-xs" /></button>
                  </div>
                </div>
              </li>
            );
          })}
          {uploads.map((u) => (
            <li key={u.key} className={`rounded-xl border overflow-hidden ${u.error ? 'border-rose-300 bg-rose-50' : 'border-slate-200 bg-white'}`}>
              <div className="relative aspect-[4/3] bg-slate-100">
                <img src={u.preview} alt="" className={`w-full h-full object-cover ${u.error ? 'opacity-40' : 'opacity-60'}`} />
                {!u.error && (
                  <span className="absolute inset-x-2 bottom-2 h-1.5 rounded-full bg-white/70 overflow-hidden">
                    <span className="block h-full bg-brand-600 transition-all" style={{ width: `${u.progress}%` }} />
                  </span>
                )}
              </div>
              <div className="p-2 text-xs">
                <p className="truncate text-slate-600" title={u.name}>{u.name}</p>
                {u.error ? (
                  <p className="text-rose-700 mt-0.5">
                    {u.error}{' '}
                    <button type="button" className="underline" onClick={() => setUploads((l) => l.filter((x) => x.key !== u.key))}>{at('Dismiss')}</button>
                  </p>
                ) : (
                  <p className="text-slate-500 mt-0.5 tabular-nums">{u.progress < 100 ? `${u.progress}%` : at('Processing…')}</p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <ItemModal key={editing?.id ?? 'none'} item={editing} onClose={() => setEditing(null)} onSaved={() => refresh(activity.id)} />
    </section>
  );
}
