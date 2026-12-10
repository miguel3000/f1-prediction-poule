import { useEffect, useState } from 'react';
import { getLatestFrozenSeason } from '../services/api';
import { useLang } from '../i18n/LanguageContext';
import SeasonOpener from './SeasonOpener';

// The logged-out homepage when there is no race to come. It names the finished season, never a player.
const OffSeasonPanel = () => {
  const { t } = useLang();
  const [season, setSeason] = useState<number | null>(null);

  useEffect(() => {
    getLatestFrozenSeason()
      .then((res) => setSeason(res.data.season))
      .catch(() => {});
  }, []);

  return (
    <div className="max-w-2xl mx-auto">
      <h1 className="font-brand text-3xl sm:text-5xl uppercase tracking-wide text-f1-yellow-500">
        {season ? t('recap.loggedOutTitle', { season }) : t('recap.offSeasonTitle')}
      </h1>
      <img src="/email-checkers.png" alt="" className="w-full h-auto mt-3" />
      <p className="mt-4 text-white">{season ? t('recap.loggedOutText') : t('recap.offSeasonText')}</p>
      <SeasonOpener />
    </div>
  );
};

export default OffSeasonPanel;
