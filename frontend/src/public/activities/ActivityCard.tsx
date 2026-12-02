/**
 * One activity in a listing: an exercise-book page with a coloured spine for its category
 * (the same device as the programme cards), the cover photo with a tear-off calendar date,
 * the title, a two-line summary and how many photos and videos it holds.
 */
import { Link } from 'react-router-dom';
import { accentTextClass, spineClass } from '../../lib/colors';
import { useLang } from '../../lib/i18n';
import type { ActivityCard as Card } from '../../lib/types';
import { useSite } from '../SiteContext';
import { countText, imageUrl, safeLocale } from './useActivities';

function DateTab({ date, locale }: { date: string; locale: string }) {
  const d = new Date(`${date}T00:00:00`);
  return (
    <span className="absolute -top-2 left-4 z-10 w-14 rounded-lg bg-white shadow-md border border-rule text-center overflow-hidden" aria-hidden="true">
      <span className="block bg-marigold-500 text-ink text-[11px] font-bold leading-5">{new Intl.DateTimeFormat(locale, { month: 'short' }).format(d)}</span>
      <span className="block text-2xl font-bold leading-9 text-ink">{d.getDate()}</span>
    </span>
  );
}

export function ActivityCard({ activity }: { activity: Card }) {
  const { t, ui, lang } = useLang();
  const { resolvePath } = useSite();
  const locale = safeLocale(lang);
  const c = activity.category;
  const cover = activity.cover;
  const dateText = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${activity.date}T00:00:00`));

  return (
    <article className="relative h-full">
      <Link
        to={resolvePath(`/activities/${activity.slug}`)}
        className="group relative flex flex-col h-full bg-white border border-rule rounded-r-2xl rounded-l-[4px] pl-2.5 overflow-visible focus-visible:ring-4 focus-visible:ring-marigold-300"
      >
        <span className={`absolute left-0 inset-y-0 w-2.5 rounded-l-[4px] ${spineClass(c?.color)}`} aria-hidden="true" />
        <DateTab date={activity.date} locale={locale} />
        <span className="relative block aspect-[3/2] overflow-hidden rounded-tr-2xl bg-mist">
          {cover ? (
            <img
              src={imageUrl(cover.id)}
              alt=""
              loading="lazy"
              width={480}
              height={Math.round((480 * cover.height) / cover.width)}
              className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
            />
          ) : (
            <span className="ruled-paper absolute inset-0 flex items-center justify-center" aria-hidden="true">
              <i className={`${c?.icon || 'fa-solid fa-camera-retro'} text-5xl ${accentTextClass(c?.color)}`} />
            </span>
          )}
        </span>
        <span className="flex flex-col flex-1 px-5 pt-4 pb-5">
          {c && <span className={`text-sm font-bold ${accentTextClass(c.color)}`}>{t(c.name)}</span>}
          <h3 className="text-xl text-ink leading-snug mt-1 group-hover:underline decoration-2 underline-offset-4">{t(activity.title)}</h3>
          <span className="sr-only">{dateText}</span>
          {t(activity.summary) && <p className="text-ink-soft mt-2 line-clamp-2 flex-1">{t(activity.summary)}</p>}
          <span className="mt-3 flex gap-4 text-sm text-ink-muted">
            {activity.photo_count > 0 && (
              <span><i className="fa-regular fa-image mr-1.5" aria-hidden="true" />{countText(ui, 'photo', activity.photo_count)}</span>
            )}
            {activity.video_count > 0 && (
              <span><i className="fa-solid fa-video mr-1.5" aria-hidden="true" />{countText(ui, 'video', activity.video_count)}</span>
            )}
          </span>
        </span>
      </Link>
    </article>
  );
}
