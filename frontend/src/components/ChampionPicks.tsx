import { useLang } from '../i18n/LanguageContext';

interface ChampionCardProps {
  season: number;
  driver: string;
  teamName: string;
  driverPoints: number;
  teamPoints: number;
  // The season is frozen: right is the exact-hit green, wrong the miss grey.
  scored: boolean;
}

// One player's champion picks: two rows, with the points once the season is over.
export const ChampionCard = ({ season, driver, teamName, driverPoints, teamPoints, scored }: ChampionCardProps) => {
  const { t } = useLang();
  const rows = [
    { label: t('champ.driverShort'), name: driver, points: driverPoints },
    { label: t('champ.teamShort'), name: teamName, points: teamPoints },
  ];
  return (
    <section className="mb-6">
      <h2 className="font-f1 font-bold uppercase tracking-wide text-f1-yellow-500 mb-2">{t('champ.title', { season })}</h2>
      {rows.map((row, i) => (
        <div key={row.label} className={`flex items-stretch ${i === 0 ? 'bg-f1-blue' : 'bg-f1-blue-dark'}`}>
          <span className="w-24 shrink-0 flex items-center px-3 text-[11px] font-bold uppercase tracking-wider text-white/70">{row.label}</span>
          <span className="flex-1 min-w-0 px-2 py-2.5 text-sm font-bold text-white text-left break-words">{row.name}</span>
          {scored && (
            <span className={`shrink-0 w-20 flex items-center justify-center text-sm font-bold ${row.points > 0 ? 'bg-green-800 text-green-100' : 'bg-f1-neutral-800 text-f1-neutral-400'}`}>
              {row.points > 0 ? `+${row.points}` : '0'}
            </span>
          )}
        </div>
      ))}
    </section>
  );
};
