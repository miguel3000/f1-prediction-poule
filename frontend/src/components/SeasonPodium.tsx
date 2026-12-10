import { Link } from 'react-router-dom';
import Avatar from './Avatar';
import { useLang } from '../i18n/LanguageContext';
import SeasonOpener from './SeasonOpener';
import type { SeasonAward, SeasonShowcase, SeasonStanding } from '../services/api';

// The end of the season on the homepage: the podium, the four season awards and the final standings.
// Everything comes from the frozen snapshot, so it does not move when the next season starts.

type Frozen = Extract<SeasonShowcase, { season: number }>;

// Second, first, third: the order they stand on a real podium.
const STEPS = [
  { rank: 2, block: 'h-20 sm:h-28 bg-f1-blue text-white' },
  { rank: 1, block: 'h-32 sm:h-44 bg-f1-yellow-500 text-black' },
  { rank: 3, block: 'h-14 sm:h-20 bg-f1-blue-dark text-white' },
];

const Step = ({ rank, block, players }: { rank: number; block: string; players: SeasonStanding[] }) => {
  const { t } = useLang();
  return (
    <div className="flex flex-col justify-end min-w-0">
      {players.map((p) => (
        <div key={p.user_id} className="flex flex-col items-center text-center mb-2 px-1">
          <Avatar url={p.avatar_url} name={p.nickname} className={rank === 1 ? 'w-20 h-20 sm:w-28 sm:h-28 text-4xl' : 'w-14 h-14 sm:w-20 sm:h-20 text-2xl'} />
          <p className="mt-2 font-f1 font-black uppercase leading-tight text-base sm:text-2xl [overflow-wrap:anywhere]">{p.nickname}</p>
          <p className="font-f1-badge font-bold text-f1-yellow-500 text-xs sm:text-base">{t('recap.points', { n: p.points })}</p>
        </div>
      ))}
      <div className={`flex items-center justify-center font-f1-badge font-bold text-3xl sm:text-5xl ${block}`}>{rank}</div>
    </div>
  );
};

const AwardCard = ({ award }: { award: SeasonAward }) => {
  const { t, lang } = useLang();
  const value = award.value.toLocaleString(lang === 'nl' ? 'nl-NL' : 'en-GB');
  return (
    <div className="bg-f1-neutral-900">
      <p className="bg-f1-yellow-500 text-black font-f1 font-black uppercase tracking-wide px-3 py-1.5">{t(`recap.award.${award.award}`)}</p>
      <div className="flex items-center gap-3 px-3 py-3">
        <Avatar url={award.avatar_url} name={award.nickname} className="w-12 h-12 text-xl" />
        <div className="min-w-0">
          <p className="font-f1 font-black uppercase text-xl leading-tight [overflow-wrap:anywhere]">{award.nickname}</p>
          <p className="text-sm text-white/80">{t(`recap.award.${award.award}.value`, { value, race: award.detail.race_name ?? '' })}</p>
        </div>
      </div>
    </div>
  );
};

const SeasonPodium = ({ data }: { data: Frozen }) => {
  const { t } = useLang();
  const onStep = (rank: number) => data.standings.filter((s) => s.rank === rank);

  return (
    <div className="max-w-2xl mx-auto space-y-8">
      <header className="text-center">
        <h1 className="font-brand text-4xl sm:text-6xl uppercase tracking-wide text-f1-yellow-500">
          {t('recap.seasonOver', { season: data.season })}
        </h1>
        <img src="/email-checkers.png" alt="" className="w-full h-auto mt-3" />
        <p className="mt-3 text-white">{t('recap.thanks')}</p>
        <SeasonOpener />
      </header>

      {data.has_recap && (
        <div className="text-center">
          <Link to={`/recap/${data.season}`} className="btn-f1-primary inline-block">
            {t('recap.yourRecap', { season: data.season })}
          </Link>
        </div>
      )}

      {data.standings.length > 0 && (
        <section aria-label={t('recap.finalPodium')}>
          <h2 className="font-brand text-2xl uppercase tracking-widest mb-4 text-center">{t('recap.finalPodium')}</h2>
          <div className="grid grid-cols-3 gap-1 items-end">
            {STEPS.map((step) => (
              <Step key={step.rank} rank={step.rank} block={step.block} players={onStep(step.rank)} />
            ))}
          </div>
        </section>
      )}

      {data.awards.length > 0 && (
        <section>
          <h2 className="font-brand text-2xl uppercase tracking-widest mb-3">{t('recap.awards')}</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {data.awards.map((a) => (
              <AwardCard key={`${a.award}-${a.user_id}`} award={a} />
            ))}
          </div>
        </section>
      )}

      {data.standings.length > 0 && (
        <section>
          <h2 className="font-brand text-2xl uppercase tracking-widest mb-3">{t('recap.standings')}</h2>
          <ol className="space-y-1">
            {data.standings.map((s, i) => (
              <li key={s.user_id} className="flex items-stretch">
                <span className="w-11 shrink-0 flex items-center justify-center bg-f1-yellow-500 text-black font-f1-badge font-bold">{s.rank}</span>
                <span className={`flex-1 min-w-0 flex items-center justify-between gap-3 px-3 py-2 ${i % 2 ? 'bg-f1-blue-dark' : 'bg-f1-blue'}`}>
                  <span className="min-w-0 flex items-center gap-2">
                    <Avatar url={s.avatar_url} name={s.nickname} className="w-7 h-7 text-sm" />
                    <span className="font-f1 font-bold uppercase text-lg truncate">{s.nickname}</span>
                  </span>
                  <span className="font-f1-badge font-bold">{s.points}</span>
                </span>
              </li>
            ))}
          </ol>
          <p className="mt-3 text-center">
            <Link to="/leaderboard" className="text-f1-yellow-500 text-sm font-bold uppercase tracking-wider hover:underline">
              {t('recap.moreStandings')}
            </Link>
          </p>
        </section>
      )}
    </div>
  );
};

export default SeasonPodium;
