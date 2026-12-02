/**
 * One activity's page (/activities/<slug>; /admin/preview/activities/<id> shows drafts).
 * Chalkboard-blue header with the cover photo in a white frame, then the story and the photos
 * and videos in the layout staff chose, and links to the newer and older activity.
 * The viewer's state lives in the address (#photo-5): links can be shared and Back closes it.
 */
import { useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../../lib/api';
import { accentTextClass, onBoardClass } from '../../lib/colors';
import { useLang } from '../../lib/i18n';
import { reportVisit } from '../../lib/visits';
import { NotFound } from '../PageView';
import { useSite } from '../SiteContext';
import { GalleryLayout, HighlightLayout, SlideshowLayout, Story, StoryLayout } from './layouts';
import { countText, imageUrl, safeLocale, useActivityDetail } from './useActivities';
import { Viewer } from './Viewer';

export function ActivityPage() {
  const { slug = '' } = useParams();
  const { mode, site, resolvePath } = useSite();
  const { t, ui, lang } = useLang();
  const location = useLocation();
  const navigate = useNavigate();
  const q = useActivityDetail(slug, mode === 'preview');
  const openedHere = useRef(false);
  const a = q.data;

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [slug]);

  useEffect(() => {
    if (!a) return;
    const siteName = `${t(site.settings.site_name)} ${t(site.settings.site_tagline)}`.trim();
    document.title = `${t(a.title)} | ${siteName}`;
    if (mode === 'live') reportVisit(location.pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a, lang]);

  if (q.isPending) {
    return (
      <div className="py-40 flex justify-center">
        <div className="w-10 h-10 rounded-full border-4 border-lapis-100 border-t-lapis-700 animate-spin motion-reduce:animate-none" role="status" aria-label="Loading" />
      </div>
    );
  }
  if (q.isError || !a) {
    if (q.error instanceof ApiError && q.error.status === 404) return <NotFound />;
    return (
      <div className="py-32 text-center space-y-4">
        <p className="text-ink-soft">{ui('load_error')}</p>
        <button onClick={() => q.refetch()} className="btn-apply">{ui('retry')}</button>
      </div>
    );
  }

  const items = a.items;
  const match = /^#photo-(\d+)$/.exec(location.hash);
  const viewerIndex = match && Number(match[1]) >= 1 && Number(match[1]) <= items.length ? Number(match[1]) - 1 : null;
  const at = (i: number) => ({ pathname: location.pathname, search: location.search, hash: `#photo-${i + 1}` });
  const open = (i: number) => {
    openedHere.current = true;
    navigate(at(i));
  };
  const close = () => {
    if (openedHere.current) {
      openedHere.current = false;
      navigate(-1);
    } else navigate({ pathname: location.pathname, search: location.search }, { replace: true });
  };
  // Go back only within this website (React Router counts its own entries in history.state.idx);
  // a visitor who arrived from Facebook or a shared link goes to the home page instead.
  const back = () => (((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0 ? navigate(-1) : navigate(resolvePath('/')));

  const locale = safeLocale(lang);
  const dateText = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${a.date}T00:00:00`));
  const c = a.category;
  const coverIndex = a.cover ? items.findIndex((i) => i.image?.id === a.cover!.id) : -1;
  const storyHtml = t(a.story_html);
  const story = <Story html={storyHtml} />;

  return (
    <>
      <section className="board text-white">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 pt-8 pb-14 lg:pb-20">
          <button type="button" onClick={back} className="inline-flex items-center gap-2 font-bold text-lapis-100 hover:text-white">
            <i className="fa-solid fa-arrow-left" aria-hidden="true" /> {ui('act_back')}
          </button>
          <div className="mt-8 grid grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-10 lg:gap-16 items-center">
            <figure className="bg-white p-3 pb-4 rounded-[3px] shadow-2xl -rotate-[1.5deg] motion-reduce:rotate-0 max-w-2xl">
              {a.cover ? (
                coverIndex >= 0 ? (
                  <button type="button" onClick={() => open(coverIndex)} className="block w-full focus-visible:ring-4 focus-visible:ring-marigold-300" aria-label={ui('act_view').replace('{n}', String(coverIndex + 1))}>
                    <img src={imageUrl(a.cover.id, 'large')} alt="" width={a.cover.width} height={a.cover.height} className="w-full aspect-[4/3] object-cover" />
                  </button>
                ) : (
                  <img src={imageUrl(a.cover.id, 'large')} alt="" width={a.cover.width} height={a.cover.height} className="w-full aspect-[4/3] object-cover" />
                )
              ) : (
                <span className="ruled-paper flex aspect-[4/3] items-center justify-center" aria-hidden="true">
                  <i className={`${c?.icon || 'fa-solid fa-camera-retro'} text-7xl ${accentTextClass(c?.color)}`} />
                </span>
              )}
            </figure>
            <div>
              <p className="font-bold">
                {c && <span className={onBoardClass(c.color)}>{t(c.name)}</span>}
                {c && <span className="text-lapis-200" aria-hidden="true"> · </span>}
                <time dateTime={a.date} className="text-lapis-100">{dateText}</time>
              </p>
              <h1 className="mt-3 text-4xl sm:text-5xl leading-[1.15] text-white">{t(a.title)}</h1>
              {t(a.summary) && <p className="mt-5 text-lg sm:text-xl leading-relaxed text-lapis-100 max-w-xl">{t(a.summary)}</p>}
              {(a.photo_count > 0 || a.video_count > 0) && (
                <p className="mt-6 flex flex-wrap gap-5 text-lapis-100">
                  {a.photo_count > 0 && <span><i className="fa-regular fa-image mr-2" aria-hidden="true" />{countText(ui, 'photo', a.photo_count)}</span>}
                  {a.video_count > 0 && <span><i className="fa-solid fa-video mr-2" aria-hidden="true" />{countText(ui, 'video', a.video_count)}</span>}
                </p>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="bg-white py-14 lg:py-20">
        <div className="max-w-7xl mx-auto px-5 sm:px-8">
          {a.layout !== 'highlight' && storyHtml && <div className="mb-12 lg:mb-16">{story}</div>}
          {a.layout === 'story' ? (
            <StoryLayout activity={a} onOpen={open} />
          ) : a.layout === 'highlight' ? (
            <HighlightLayout activity={a} onOpen={open} story={story} />
          ) : a.layout === 'slideshow' ? (
            <SlideshowLayout key={a.slug} activity={a} onOpen={open} />
          ) : (
            <GalleryLayout activity={a} onOpen={open} />
          )}

          {(a.newer || a.older) && (
            <nav className="mt-16 pt-8 border-t border-rule grid grid-cols-1 sm:grid-cols-2 gap-4" aria-label={ui('act_back')}>
              {a.newer ? (
                <Link to={resolvePath(`/activities/${a.newer.slug}`)} className="group rounded-2xl border border-rule p-5 hover:border-lapis-300">
                  <span className="text-sm font-bold text-ink-muted"><i className="fa-solid fa-arrow-left mr-2" aria-hidden="true" />{ui('act_newer')}</span>
                  <span className="block mt-1 text-lg text-ink group-hover:underline">{t(a.newer.title)}</span>
                </Link>
              ) : (
                <span />
              )}
              {a.older && (
                <Link to={resolvePath(`/activities/${a.older.slug}`)} className="group rounded-2xl border border-rule p-5 hover:border-lapis-300 sm:text-right">
                  <span className="text-sm font-bold text-ink-muted">{ui('act_older')}<i className="fa-solid fa-arrow-right ml-2" aria-hidden="true" /></span>
                  <span className="block mt-1 text-lg text-ink group-hover:underline">{t(a.older.title)}</span>
                </Link>
              )}
            </nav>
          )}
        </div>
      </section>

      {viewerIndex !== null && (
        <Viewer items={items} index={viewerIndex} title={t(a.title)} onIndex={(i) => navigate(at(i), { replace: true })} onClose={close} />
      )}
    </>
  );
}
