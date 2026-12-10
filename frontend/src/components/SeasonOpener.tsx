import { useEffect, useState } from 'react';
import Banner from './Banner';
import { getSeasonOpener, type SeasonOpener as Opener } from '../services/api';
import { useLang } from '../i18n/LanguageContext';

// "Thu 11 Mar" / "do 11 mrt" and "16.00", in Dutch time like the rest of the race times
const dutchDay = (date: Date, lang: string): string =>
  new Intl.DateTimeFormat(lang === 'nl' ? 'nl-NL' : 'en-GB', {
    timeZone: 'Europe/Amsterdam',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(date).replace(/[.,]/g, '');

const dutchTime = (date: Date): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit', hour12: false })
    .format(date)
    .replace(':', '.');

// Countdown to lights out of the season's first race, the same signage stack as the race weekend
// countdown, with the moment predictions open under it (3 days before the race). Shown between seasons,
// from the end of the last one until predictions open. Renders nothing when the server has no opener (404)
// or the request fails: the page is complete without it.
const SeasonOpener = () => {
  const [opener, setOpener] = useState<Opener | null>(null);
  const { t, lang } = useLang();

  useEffect(() => {
    getSeasonOpener()
      .then((res) => setOpener(res.data))
      .catch(() => {});
  }, []);

  if (!opener) return null;

  const opens = new Date(opener.predictions_open);

  return (
    <div className="mt-8" data-testid="season-opener">
      <Banner
        nextRaceDate={new Date(opener.race_start)}
        nextRaceName={opener.race_name}
        season={opener.season}
      />
      <p className="mt-5 px-4 text-white text-base sm:text-lg font-bold [text-wrap:balance]" data-testid="predictions-open">
        {t('home.predictionsOpen', { day: dutchDay(opens, lang), time: dutchTime(opens) })}
      </p>
    </div>
  );
};

export default SeasonOpener;
