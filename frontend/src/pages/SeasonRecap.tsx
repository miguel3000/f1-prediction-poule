import { ReactNode, useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import RecapCard, { CardTone, TONES } from '../components/RecapCard';
import ClimbChart from '../components/ClimbChart';
import { drawRecapImage } from '../utils/recapImage';
import { getMyRecap, MyRecap } from '../services/api';
import { useLang } from '../i18n/LanguageContext';

// /recap/:season: a player's own season, one screen at a time. Tap the right side for the next card,
// the left third to go back. A card with nothing to say is not shown.

interface Card {
  key: string;
  tone: CardTone;
  title: string;
  body: ReactNode;
}

type Plural =
  | 'recap.gp'
  | 'recap.sprint'
  | 'recap.pointsLong'
  | 'recap.precision.near'
  | 'recap.precision.winners'
  | 'recap.drivers.picked';

const Big = ({ tone, children }: { tone: CardTone; children: ReactNode }) => (
  <p className={`font-f1-badge font-bold text-6xl sm:text-7xl leading-none ${TONES[tone].strong}`}>{children}</p>
);

const Name = ({ tone, children }: { tone: CardTone; children: ReactNode }) => (
  <p className={`font-f1 font-black uppercase text-4xl sm:text-5xl leading-none ${TONES[tone].strong}`}>{children}</p>
);

const Line = ({ children }: { children: ReactNode }) => <p className="text-lg font-semibold">{children}</p>;

const useCards = (recap: MyRecap | null) => {
  const { t, locale } = useLang();
  const count = (base: Plural, n: number) => t(`${base}.${n === 1 ? 'one' : 'many'}`, { n: n.toLocaleString(locale) });
  const raceName = (race: { race_name: string; race_type: 'main' | 'sprint' }) =>
    race.race_type === 'sprint' && !/sprint/i.test(race.race_name) ? `${race.race_name} Sprint` : race.race_name;

  if (!recap) return { cards: [] as Card[], count, raceName };

  const s = recap.stats;
  const cards: Card[] = [];

  const gp = s.predictions.main ? count('recap.gp', s.predictions.main) : '';
  const sprint = s.predictions.sprint ? count('recap.sprint', s.predictions.sprint) : '';
  const predicted = gp && sprint ? t('recap.and', { a: gp, b: sprint }) : gp || sprint;
  cards.push({
    key: 'numbers',
    tone: 'yellow',
    title: t('recap.numbers.title'),
    body: (
      <>
        {recap.rank !== null && (
          <div className="space-y-2">
            <Line>{t('recap.numbers.finished')}</Line>
            <Big tone="yellow">P{recap.rank}</Big>
            <Line>{t('recap.numbers.of', { players: recap.players })}</Line>
          </div>
        )}
        <Name tone="yellow">{count('recap.pointsLong', recap.points)}</Name>
        {/* someone who only picked champions predicted no race */}
        {predicted && <Line>{t('recap.numbers.predicted', { what: predicted })}</Line>}
      </>
    ),
  });

  if (recap.rank !== null && s.climb.length >= 2) {
    cards.push({
      key: 'climb',
      tone: 'black',
      title: t('recap.climb.title'),
      body: (
        <>
          <Line>{t('recap.climb.summary', { from: s.climb[0].rank, to: s.climb[s.climb.length - 1].rank })}</Line>
          <ClimbChart climb={s.climb} players={recap.players} />
          <Line>{t('recap.climb.best', { best: Math.min(...s.climb.map((c) => c.rank)) })}</Line>
        </>
      ),
    });
  }

  if (s.best_race && s.best_race.points > 0) {
    cards.push({
      key: 'best',
      tone: 'navy',
      title: t('recap.best.title'),
      body: (
        <>
          <Name tone="navy">{raceName(s.best_race)}</Name>
          <Big tone="navy">{s.best_race.points}</Big>
          <Line>{t(s.best_race.points === 1 ? 'recap.unit.point' : 'recap.unit.points')}</Line>
          <Line>{t('recap.best.round', { round: s.best_race.round })}</Line>
        </>
      ),
    });
  }

  if (s.exact + s.near + s.winners + s.first_retirement.races > 0) {
    cards.push({
      key: 'precision',
      tone: 'blue',
      title: t('recap.precision.title'),
      body: (
        <>
          <div className="space-y-2">
            <Big tone="blue">{s.exact}</Big>
            <Line>{t(s.exact === 1 ? 'recap.precision.exact.one' : 'recap.precision.exact.many')}</Line>
          </div>
          <Name tone="blue">{count('recap.precision.winners', s.winners)}</Name>
          <Line>{count('recap.precision.near', s.near)}</Line>
          {s.first_retirement.races > 0 && <Line>{t('recap.precision.dnf', { ...s.first_retirement })}</Line>}
        </>
      ),
    });
  }

  const favourite = s.favourite_winner;
  if (favourite || s.money_driver) {
    const won = favourite
      ? favourite.right === 0
        ? t('recap.drivers.right.none')
        : t(favourite.right === 1 ? 'recap.drivers.right.one' : 'recap.drivers.right.many', { n: favourite.right })
      : '';
    cards.push({
      key: 'drivers',
      tone: 'yellow',
      title: t('recap.drivers.title'),
      body: (
        <>
          {favourite && (
            <div className="space-y-2">
              <Line>{t('recap.drivers.favourite')}</Line>
              <Name tone="yellow">{favourite.driver}</Name>
              <Line>{`${count('recap.drivers.picked', favourite.picked)}, ${won}.`}</Line>
            </div>
          )}
          {s.money_driver && (
            <div className="space-y-2 border-t-4 border-black pt-5">
              <Line>{t('recap.drivers.money')}</Line>
              <Name tone="yellow">{s.money_driver.driver}</Name>
              <Line>{count('recap.pointsLong', s.money_driver.points)}</Line>
            </div>
          )}
        </>
      ),
    });
  }

  if (s.autopilot.count > 0) {
    cards.push({
      key: 'autopilot',
      tone: 'black',
      title: t('recap.auto.title'),
      body: (
        <>
          <div className="space-y-2">
            <Big tone="black">{s.autopilot.count}</Big>
            <Line>{t(s.autopilot.count === 1 ? 'recap.auto.count.one' : 'recap.auto.count.many')}</Line>
          </div>
          <Line>{t('recap.auto.why')}</Line>
          <Name tone="black">{t('recap.auto.points', { points: count('recap.pointsLong', s.autopilot.points) })}</Name>
        </>
      ),
    });
  }

  const champion = s.champion;
  if (champion) {
    cards.push({
      key: 'champion',
      tone: 'navy',
      title: t('recap.champion.title'),
      body: (
        <>
          {[
            { label: t('champ.driverShort'), name: champion.driver, points: champion.driverPoints },
            { label: t('champ.teamShort'), name: champion.team, points: champion.teamPoints },
          ].map((row) => (
            <div key={row.label} className="space-y-2">
              <Line>{row.label}</Line>
              <Name tone="navy">{row.name}</Name>
              <Line>{count('recap.pointsLong', row.points)}</Line>
            </div>
          ))}
        </>
      ),
    });
  }

  if (recap.awards.length > 0) {
    cards.push({
      key: 'award',
      tone: 'navy',
      title: t(recap.awards.length === 1 ? 'recap.myAward.one' : 'recap.myAward.many'),
      body: (
        <>
          {recap.awards.map((a) => (
            <div key={a.award} className="space-y-1">
              <Name tone="navy">{t(`recap.award.${a.award}`)}</Name>
              <Line>
                {t(`recap.award.${a.award}.value`, { value: a.value.toLocaleString(locale), race: a.detail.race_name ?? '' })}
              </Line>
            </div>
          ))}
        </>
      ),
    });
  }

  if (recap.groups.length > 0) {
    cards.push({
      key: 'group',
      tone: 'blue',
      title: t(recap.groups.length === 1 ? 'recap.group.one' : 'recap.group.many'),
      body: (
        <>
          {recap.groups.map((g) => (
            <div key={g.name} className="space-y-2">
              <Name tone="blue">{g.name}</Name>
              <Line>{t('recap.group.place', { rank: g.rank, size: g.size })}</Line>
            </div>
          ))}
        </>
      ),
    });
  }

  return { cards, count, raceName };
};

const SeasonRecap = () => {
  const season = Number(useParams().season);
  const { t, lang, locale } = useLang();
  const [recap, setRecap] = useState<MyRecap | null>(null);
  const [status, setStatus] = useState<'loading' | 'none' | 'failed' | 'ready'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [index, setIndex] = useState(0);
  const [image, setImage] = useState<{ url: string; file: File } | null>(null);
  const [imageFailed, setImageFailed] = useState(false);
  const { cards, raceName } = useCards(recap);
  const total = cards.length + 1; // plus the share card

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setIndex(0);
    getMyRecap(season)
      .then((res) => {
        if (cancelled) return;
        setRecap(res.data);
        setStatus('ready');
      })
      .catch((error) => {
        if (!cancelled) setStatus(error?.response?.status === 404 ? 'none' : 'failed');
      });
    return () => {
      cancelled = true;
    };
  }, [season, attempt]);

  // Drawn as soon as the numbers are in, so the share button has a file ready when it is tapped
  // (iOS only opens the share sheet straight from a tap).
  useEffect(() => {
    if (!recap) return;
    let cancelled = false;
    let url = '';
    setImage(null);
    setImageFailed(false);
    const best = recap.stats.best_race;
    drawRecapImage({
      heading: t('recap.image.heading', { season: recap.season }),
      nickname: recap.nickname,
      position: recap.rank === null ? null : `P${recap.rank}`,
      positionNote: recap.rank === null ? null : t('recap.numbers.of', { players: recap.players }),
      points: recap.points.toLocaleString(locale),
      pointsLabel: t('recap.image.points'),
      rows: [
        { value: String(recap.stats.exact), label: t('recap.image.exact') },
        { value: String(recap.stats.winners), label: t('recap.image.winners') },
        ...(best && best.points > 0
          ? [{ value: String(best.points), label: `${t('recap.image.best')}: ${raceName(best)}` }]
          : []),
      ],
      awards: recap.awards.map((a) => t(`recap.award.${a.award}`)),
      site: 'pouleposition.nl',
    })
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setImage({ url, file: new File([blob], `poule-position-${recap.season}.png`, { type: 'image/png' }) });
      })
      .catch(() => {
        if (!cancelled) setImageFailed(true);
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
    // t and raceName change with the language, which is what lang stands for here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recap, lang]);

  const go = useCallback((step: number) => setIndex((i) => Math.max(0, Math.min(total - 1, i + step))), [total]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  const tap = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('a, button, [data-no-advance]')) return;
    const box = e.currentTarget.getBoundingClientRect();
    go(e.clientX - box.left < box.width / 3 ? -1 : 1);
  };

  if (status === 'loading') return <p className="text-center py-16">{t('recap.loading')}</p>;

  if (status !== 'ready' || !recap) {
    return (
      <div className="max-w-md mx-auto text-center py-16 space-y-5">
        <p>{status === 'none' ? t('recap.none', { season }) : t('recap.loadFailed')}</p>
        {status === 'failed' && (
          <button className="btn-f1-primary" onClick={() => setAttempt((a) => a + 1)}>
            {t('recap.retry')}
          </button>
        )}
        <p>
          <Link to="/" className="text-f1-yellow-500 font-bold uppercase tracking-wider text-sm hover:underline">
            {t('recap.toPodium')}
          </Link>
        </p>
      </div>
    );
  }

  const current = Math.min(index, total - 1);
  const card = cards[current];
  const canShare = Boolean(image && navigator.canShare?.({ files: [image.file] }));

  return (
    <div className="max-w-md mx-auto">
      <div className="flex gap-1 mb-2" role="img" aria-label={t('recap.progress', { n: current + 1, total })}>
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={`h-1 flex-1 ${i <= current ? 'bg-f1-yellow-500' : 'bg-f1-neutral-700'}`} />
        ))}
      </div>

      <div onClick={tap} className="select-none cursor-pointer" aria-live="polite">
        {card ? (
          <RecapCard key={card.key} tone={card.tone} title={card.title}>
            {card.body}
          </RecapCard>
        ) : (
          <RecapCard tone="black" title={t('recap.share.title')}>
            {image ? (
              <img src={image.url} alt={t('recap.share.alt')} className="mx-auto w-auto max-h-96 border border-f1-neutral-700" />
            ) : (
              <Line>{t(imageFailed ? 'recap.share.failed' : 'recap.share.making')}</Line>
            )}
            <p className="text-sm text-white/80 text-center">{t('recap.share.note')}</p>
            {image && (
              <div className="flex flex-col gap-2 text-center">
                {canShare && (
                  <button
                    className="btn-f1-primary"
                    // Closing the share sheet rejects; there is nothing to tell the player then.
                    onClick={() => navigator.share({ files: [image.file] }).catch(() => undefined)}
                  >
                    {t('recap.share.button')}
                  </button>
                )}
                <a href={image.url} download={image.file.name} className={canShare ? 'btn-f1-secondary' : 'btn-f1-primary'}>
                  {t('recap.share.download')}
                </a>
              </div>
            )}
          </RecapCard>
        )}
      </div>

      <div className="flex justify-between gap-2 mt-2">
        <button className="btn-f1-secondary !px-5 disabled:opacity-30" onClick={() => go(-1)} disabled={current === 0}>
          {t('recap.previous')}
        </button>
        {current === total - 1 ? (
          <Link to="/" className="btn-f1-primary !px-5">
            {t('recap.toPodium')}
          </Link>
        ) : (
          <button className="btn-f1-primary !px-5" onClick={() => go(1)}>
            {t('recap.next')}
          </button>
        )}
      </div>
    </div>
  );
};

export default SeasonRecap;
