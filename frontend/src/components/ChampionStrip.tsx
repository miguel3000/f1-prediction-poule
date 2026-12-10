import { Link } from 'react-router-dom';
import { useLang } from '../i18n/LanguageContext';
import type { SeasonShowcase } from '../services/api';

// Under the predictions while the next season's calendar is in but not yet started: last season's
// champion, and the way to your own recap.
const ChampionStrip = ({ data }: { data: Extract<SeasonShowcase, { season: number }> }) => {
  const { t } = useLang();
  const champions = data.standings.filter((s) => s.rank === 1);
  if (champions.length === 0 && !data.has_recap) return null;

  return (
    <div className="max-w-2xl mx-auto mt-8 bg-f1-neutral-900 border border-f1-yellow-500/50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      {champions.length > 0 && (
        <p className="min-w-0">
          <span className="block text-[11px] uppercase tracking-widest text-f1-yellow-500 font-bold">
            {t('recap.champion', { season: data.season })}
          </span>
          <span className="font-f1 font-black uppercase text-xl [overflow-wrap:anywhere]">{champions.map((c) => c.nickname).join(', ')}</span>
        </p>
      )}
      {data.has_recap && (
        <Link to={`/recap/${data.season}`} className="text-f1-yellow-500 text-sm font-bold uppercase tracking-wider hover:underline">
          {t('recap.yourRecap', { season: data.season })}
        </Link>
      )}
    </div>
  );
};

export default ChampionStrip;
