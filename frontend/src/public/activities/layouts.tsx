/**
 * The four ways an activity's photos, videos and text can be arranged (chosen by staff).
 * All collapse to one column on phones; a click or Enter on any item opens the viewer.
 */
import { useRef, useState, type ReactNode } from 'react';
import { useLang } from '../../lib/i18n';
import type { ActivityDetail, ActivityItem } from '../../lib/types';
import { Html } from '../blocks/RichText';
import { imageUrl } from './useActivities';
import { itemThumb } from './Viewer';

interface LayoutProps {
  activity: ActivityDetail;
  onOpen: (index: number) => void;
}

/** A photo or video tile that opens the viewer. `size` picks thumb or large. */
function Tile({ item, index, onOpen, size = 'thumb', className = '', fill = false }: { item: ActivityItem; index: number; onOpen: (i: number) => void; size?: 'thumb' | 'large'; className?: string; fill?: boolean }) {
  const { t, ui } = useLang();
  const src = item.image ? imageUrl(item.image.id, size) : item.video?.thumb_url ?? null;
  const label = item.kind === 'video' ? ui('act_play') : ui('act_view').replace('{n}', String(index + 1));
  const w = item.image?.width ?? 16;
  const h = item.image?.height ?? 9;
  return (
    <button
      type="button"
      onClick={() => onOpen(index)}
      aria-label={`${label}${t(item.caption) ? `: ${t(item.caption)}` : ''}`}
      className={`group relative block w-full overflow-hidden rounded-xl bg-lapis-50 focus-visible:ring-4 focus-visible:ring-marigold-300 ${className}`}
    >
      {src ? (
        <img
          src={src}
          alt={t(item.alt)}
          loading="lazy"
          width={w}
          height={h}
          className={`w-full ${fill ? 'h-full object-cover' : 'h-auto'} transition-transform duration-500 group-hover:scale-[1.02] motion-reduce:transition-none motion-reduce:group-hover:scale-100`}
        />
      ) : (
        <span className="block aspect-video ruled-paper" aria-hidden="true" />
      )}
      {item.kind === 'video' && (
        <span className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
          <span className="w-16 h-16 rounded-full bg-marigold-500 text-ink flex items-center justify-center shadow-lg group-hover:scale-105 transition-transform">
            <i className="fa-solid fa-play text-xl ml-1" />
          </span>
        </span>
      )}
    </button>
  );
}

/** Many photos: a masonry grid; captions show in the viewer. */
export function GalleryLayout({ activity, onOpen }: LayoutProps) {
  return (
    <ul className="columns-1 sm:columns-2 lg:columns-3 gap-4 [&>li]:mb-4">
      {activity.items.map((item, i) => (
        <li key={item.id} className="break-inside-avoid">
          <Tile item={item} index={i} onOpen={onOpen} />
        </li>
      ))}
    </ul>
  );
}

/** A few photos, each with its own story, alternating left and right. */
export function StoryLayout({ activity, onOpen }: LayoutProps) {
  const { t } = useLang();
  return (
    <ol className="space-y-12 lg:space-y-20">
      {activity.items.map((item, i) => (
        <li key={item.id} className="grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-12 items-center">
          <div className={i % 2 ? 'md:order-2' : ''}>
            <Tile item={item} index={i} onOpen={onOpen} size="large" />
          </div>
          <div className={i % 2 ? 'md:order-1' : ''}>
            {t(item.caption) ? <p className="text-lg leading-relaxed text-ink-soft whitespace-pre-line">{t(item.caption)}</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** One large photo beside the story, the rest as a grid below. The story lives here. */
export function HighlightLayout({ activity, onOpen, story }: LayoutProps & { story: ReactNode }) {
  const [first, ...rest] = activity.items;
  return (
    <>
      <div className="grid grid-cols-1 lg:grid-cols-[3fr_2fr] gap-8 lg:gap-12 items-start">
        {first ? <Tile item={first} index={0} onOpen={onOpen} size="large" /> : <div />}
        <div>{story}</div>
      </div>
      {rest.length > 0 && (
        <ul className="mt-8 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {rest.map((item, i) => (
            <li key={item.id} className="aspect-[4/3]">
              <Tile item={item} index={i + 1} onOpen={onOpen} className="h-full" fill />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** A sequence: one big slide with its caption, swipe or use the arrows, thumbnails below. */
export function SlideshowLayout({ activity, onOpen }: LayoutProps) {
  const { t, ui } = useLang();
  const [index, setIndex] = useState(0);
  const start = useRef<number | null>(null);
  const items = activity.items;
  if (!items.length) return null;
  const current = Math.min(index, items.length - 1); // never past the end if the items change
  const item = items[current];
  const go = (d: number) => setIndex((current + d + items.length) % items.length);
  const src = item.image ? imageUrl(item.image.id, 'large') : item.video?.thumb_url ?? null;
  return (
    <div>
      <div
        className="relative rounded-2xl overflow-hidden bg-brand-dark aspect-[4/3] sm:aspect-[16/10] touch-pan-y"
        onPointerDown={(e) => (start.current = e.clientX)}
        onPointerUp={(e) => {
          if (start.current !== null && Math.abs(e.clientX - start.current) > 50) go(e.clientX < start.current ? 1 : -1);
          start.current = null;
        }}
      >
        <button type="button" onClick={() => onOpen(current)} className="absolute inset-0 w-full h-full focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-marigold-300" aria-label={item.kind === 'video' ? ui('act_play') : ui('act_view').replace('{n}', String(current + 1))}>
          {src && <img src={src} alt={t(item.alt)} className="w-full h-full object-contain" draggable={false} />}
          {item.kind === 'video' && (
            <span className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
              <span className="w-16 h-16 rounded-full bg-marigold-500 text-ink flex items-center justify-center shadow-lg"><i className="fa-solid fa-play text-xl ml-1" /></span>
            </span>
          )}
        </button>
        {items.length > 1 && (
          <>
            <button type="button" onClick={() => go(-1)} className="absolute left-3 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-white/90 text-ink shadow flex items-center justify-center focus-visible:ring-4 focus-visible:ring-marigold-300" aria-label={ui('act_prev')}>
              <i className="fa-solid fa-chevron-left" aria-hidden="true" />
            </button>
            <button type="button" onClick={() => go(1)} className="absolute right-3 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-white/90 text-ink shadow flex items-center justify-center focus-visible:ring-4 focus-visible:ring-marigold-300" aria-label={ui('act_next')}>
              <i className="fa-solid fa-chevron-right" aria-hidden="true" />
            </button>
          </>
        )}
        <span className="absolute bottom-3 right-3 rounded-full bg-white/90 text-ink text-sm font-bold px-3 py-0.5 tabular-nums" aria-live="polite">
          {current + 1} / {items.length}
        </span>
      </div>
      <p className="mt-4 min-h-[1.75rem] text-lg leading-relaxed text-ink-soft max-w-3xl">{t(item.caption)}</p>
      {items.length > 1 && (
        <div className="mt-4 flex gap-2 overflow-x-auto pb-2">
          {items.map((it, i) => {
            const thumb = itemThumb(it);
            return (
              <button
                key={it.id}
                type="button"
                onClick={() => setIndex(i)}
                aria-label={ui('act_view').replace('{n}', String(i + 1))}
                aria-current={i === current ? 'true' : undefined}
                className={`w-20 h-14 shrink-0 rounded-lg overflow-hidden bg-lapis-50 ${i === current ? 'ring-[3px] ring-marigold-500' : 'opacity-70 hover:opacity-100'}`}
              >
                {thumb && <img src={thumb} alt="" className="w-full h-full object-cover" loading="lazy" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** The story text as rich text, readable line length. */
export function Story({ html }: { html: string }) {
  // A wrapper sets the line length: the shared prose style says max-w-none.
  return html ? (
    <div className="max-w-[65ch]">
      <Html html={html} className="prose-lg" />
    </div>
  ) : null;
}
