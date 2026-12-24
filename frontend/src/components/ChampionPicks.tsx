import { useEffect, useState } from 'react';
import { ChampionPoulePick, getChampionPoule } from '../services/api';
import { useLang } from '../i18n/LanguageContext';

// Once the season is frozen: right is the exact-hit green, wrong the miss grey.
const tone = (scored: boolean, points: number) =>
  !scored ? '' : points > 0 ? 'bg-green-800 text-green-100' : 'bg-f1-neutral-800 text-f1-neutral-400';

const Pick = ({ name, points, scored }: { name: string; points: number; scored: boolean }) => (
  <span className={`min-w-0 flex items-center justify-between gap-2 px-3 py-2 text-sm font-bold ${tone(scored, points)}`}>
    <span className="min-w-0 break-words">{name}</span>
    {scored && <span className="shrink-0 font-f1-badge tabular-nums">{points > 0 ? `+${points}` : '0'}</span>}
  </span>
);

interface ChampionCardProps {
  season: number;
  driver: string;
  teamName: string;
  driverPoints: number;
  teamPoints: number;
  scored: boolean;
  // false on another player's page, where "your champions" would be wrong
  mine?: boolean;
}

// One player's champion picks: a row for the driver and one for the team.
export const ChampionCard = ({ season, driver, teamName, driverPoints, teamPoints, scored, mine = true }: ChampionCardProps) => {
  const { t } = useLang();
  const rows = [
    { label: t('champ.driverShort'), name: driver, points: driverPoints },
    { label: t('champ.teamShort'), name: teamName, points: teamPoints },
  ];
  return (
    <section className="mb-6 text-left text-white">
      <h2 className="font-f1 font-bold uppercase tracking-wide text-f1-yellow-500 mb-2">{t(mine ? 'champ.title' : 'champ.titleOther', { season })}</h2>
      {rows.map((row, i) => (
        <div key={row.label} className={`flex items-stretch ${i === 0 ? 'bg-f1-blue' : 'bg-f1-blue-dark'}`}>
          <span className="w-24 shrink-0 flex items-center px-3 text-[11px] font-bold uppercase tracking-wider text-white/70">{row.label}</span>
          <span className="flex-1 min-w-0 grid">
            <Pick name={row.name} points={row.points} scored={scored} />
          </span>
        </div>
      ))}
    </section>
  );
};

/**
 * What the poule picked, once the deadline has passed (before it the server sends nothing). With
 * `userId` only that player's card. Renders nothing when there is nothing to show.
 */
const ChampionPicks = ({ poule, season, userId, mine }: { poule: string | undefined; season: number; userId?: number; mine?: boolean }) => {
  const { t } = useLang();
  const [data, setData] = useState<{ revealed: boolean; scored: boolean; picks: ChampionPoulePick[] } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    getChampionPoule(poule, season)
      .then((res) => { if (!cancelled) setData(res.data); })
      .catch(() => { if (!cancelled) setData(null); });
    return () => { cancelled = true; };
  }, [poule, season]);

  if (!data?.revealed) return null;

  if (userId !== undefined) {
    const own = data.picks.find((p) => p.userId === userId);
    return own ? <ChampionCard season={season} scored={data.scored} mine={mine} {...own} /> : null;
  }

  if (data.picks.length === 0) return null;

  return (
    <div className="max-w-5xl mx-auto mt-10">
      <h2 className="text-2xl font-bold mb-6 racing-stripe pl-6">{t('lb.champions.title')}</h2>
      <div className="text-white">
        <div className="hidden sm:grid grid-cols-3 bg-f1-yellow-500 text-black text-[11px] font-bold uppercase tracking-wider">
          <span className="px-3 py-2">{t('lb.champions.player')}</span>
          <span className="px-3 py-2">{t('champ.driverShort')}</span>
          <span className="px-3 py-2">{t('champ.teamShort')}</span>
        </div>
        {data.picks.map((pick, i) => (
          <div key={pick.userId} className={`grid grid-cols-2 sm:grid-cols-3 ${i % 2 === 0 ? 'bg-f1-blue' : 'bg-f1-blue-dark'}`}>
            <span className="col-span-2 sm:col-span-1 min-w-0 px-3 pt-2 sm:py-2 font-f1 font-bold uppercase tracking-wide truncate">
              {pick.nickname}
            </span>
            <Pick name={pick.driver} points={pick.driverPoints} scored={data.scored} />
            <Pick name={pick.teamName} points={pick.teamPoints} scored={data.scored} />
          </div>
        ))}
      </div>
    </div>
  );
};

export default ChampionPicks;
