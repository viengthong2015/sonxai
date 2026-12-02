/**
 * Full-screen viewer for an activity's photos and videos.
 * Chalkboard-blue backdrop, the photo fitted to the screen, its caption and "5 / 24" below.
 * ← → keys, swipe, Esc; a thumbnail strip on wide screens. Videos load only when their slide
 * is open (YouTube no-cookie player or Facebook's video plugin). Focus stays inside.
 */
import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { useLang } from '../../lib/i18n';
import type { ActivityItem } from '../../lib/types';
import { imageUrl } from './useActivities';

export function videoEmbedUrl(item: ActivityItem): string | null {
  if (!item.video) return null;
  if (item.video.provider === 'youtube') return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(item.video.ref)}?autoplay=1&rel=0`;
  return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(item.video.ref)}&show_text=false&autoplay=true`;
}

export function itemThumb(item: ActivityItem): string | null {
  if (item.image) return imageUrl(item.image.id, 'thumb');
  return item.video?.thumb_url ?? null;
}

export function Viewer({ items, index, title, onIndex, onClose }: { items: ActivityItem[]; index: number; title: string; onIndex: (i: number) => void; onClose: () => void }) {
  const { t, ui } = useLang();
  const dialog = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const item = items[index];
  const go = (d: number) => onIndex((index + d + items.length) % items.length);

  useEffect(() => {
    closeBtn.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'Tab' && dialog.current) {
        // Keep focus inside the viewer.
        const f = Array.from(dialog.current.querySelectorAll<HTMLElement>('button, iframe, [href]')).filter((el) => !el.hasAttribute('disabled'));
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  // Load the neighbours' large photos ahead of time.
  useEffect(() => {
    for (const d of [1, -1]) {
      const n = items[(index + d + items.length) % items.length];
      if (n?.image) new Image().src = imageUrl(n.image.id, 'large');
    }
  }, [index, items]);

  if (!item) return null;
  const onPointerDown = (e: ReactPointerEvent) => {
    start.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: ReactPointerEvent) => {
    const s = start.current;
    start.current = null;
    if (!s) return;
    const dx = e.clientX - s.x;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(e.clientY - s.y)) go(dx < 0 ? 1 : -1);
  };
  const caption = t(item.caption);
  const embed = videoEmbedUrl(item);

  return (
    <div ref={dialog} role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[80] flex flex-col bg-brand-dark/[.97] text-white font-sans">
      <div className="flex items-center gap-3 px-4 sm:px-6 h-14 shrink-0">
        <span className="text-sm text-lapis-100 tabular-nums" aria-live="polite">
          {index + 1} / {items.length}
        </span>
        <span className="flex-1 truncate text-sm text-lapis-100/80">{title}</span>
        <button ref={closeBtn} type="button" onClick={onClose} className="w-10 h-10 rounded-full hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-marigold-300" aria-label={ui('act_close')}>
          <i className="fa-solid fa-xmark text-xl" aria-hidden="true" />
        </button>
      </div>

      <div className="relative flex-1 min-h-0 flex items-center justify-center px-2 sm:px-16 select-none touch-pan-y" onPointerDown={onPointerDown} onPointerUp={onPointerUp}>
        {item.kind === 'video' && embed ? (
          <iframe
            key={item.id}
            src={embed}
            title={caption || ui('act_play')}
            className="w-full max-w-5xl aspect-video rounded-lg bg-black"
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
          />
        ) : item.image ? (
          <img key={item.id} src={imageUrl(item.image.id, 'large')} alt={t(item.alt) || caption} className="max-w-full max-h-full object-contain rounded-sm shadow-2xl" draggable={false} />
        ) : null}
        {items.length > 1 && (
          <>
            <button type="button" onClick={() => go(-1)} className="hidden sm:flex absolute left-3 top-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-white/10 hover:bg-white/20 items-center justify-center focus-visible:ring-2 focus-visible:ring-marigold-300" aria-label={ui('act_prev')}>
              <i className="fa-solid fa-chevron-left" aria-hidden="true" />
            </button>
            <button type="button" onClick={() => go(1)} className="hidden sm:flex absolute right-3 top-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-white/10 hover:bg-white/20 items-center justify-center focus-visible:ring-2 focus-visible:ring-marigold-300" aria-label={ui('act_next')}>
              <i className="fa-solid fa-chevron-right" aria-hidden="true" />
            </button>
          </>
        )}
      </div>

      <div className="shrink-0 px-4 sm:px-6 py-3 text-center min-h-[3.5rem]">
        {caption && <p className="max-w-3xl mx-auto text-base leading-relaxed text-white/95">{caption}</p>}
      </div>

      {items.length > 1 && (
        <div className="hidden lg:flex shrink-0 justify-center gap-1.5 px-6 pb-4 overflow-x-auto">
          {items.map((it, i) => {
            const thumb = itemThumb(it);
            return (
              <button
                key={it.id}
                type="button"
                onClick={() => onIndex(i)}
                aria-label={ui('act_view').replace('{n}', String(i + 1))}
                aria-current={i === index ? 'true' : undefined}
                className={`relative w-16 h-12 shrink-0 rounded overflow-hidden ${i === index ? 'ring-2 ring-marigold-400' : 'opacity-60 hover:opacity-100'}`}
              >
                {thumb ? <img src={thumb} alt="" className="w-full h-full object-cover" /> : <span className="absolute inset-0 bg-white/10" />}
                {it.kind === 'video' && <i className="fa-solid fa-play absolute inset-0 m-auto w-3 h-3 text-[10px] text-white" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
