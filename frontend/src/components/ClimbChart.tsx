import { useState } from 'react';
import { useLang } from '../i18n/LanguageContext';

// A player's place after each Grand Prix, first place at the top. One line, so no legend; the readout
// under it names whichever point is touched, and a hidden table carries the same numbers.

const W = 320;
const H = 190;
const LEFT = 34;
const RIGHT = 10;
const TOP = 10;
const BOTTOM = 22;

type Step = { round: number; race_name: string; rank: number; champions?: true };

const ClimbChart = ({ climb, players }: { climb: Step[]; players: number }) => {
  const { t } = useLang();
  // The last step of a season with champion points is not a Grand Prix.
  const axisName = (c: Step) => (c.champions ? t('recap.champion.step') : t('recap.best.round', { round: c.round }));
  const stepName = (c: Step) => (c.champions ? t('recap.champion.step') : c.race_name);
  const [picked, setPicked] = useState(climb.length - 1);

  const lowest = Math.max(players, ...climb.map((c) => c.rank), 2);
  const x = (i: number) => LEFT + (i * (W - LEFT - RIGHT)) / Math.max(climb.length - 1, 1);
  const y = (rank: number) => TOP + ((rank - 1) * (H - TOP - BOTTOM)) / (lowest - 1);
  const ticks = [...new Set([1, Math.round((1 + lowest) / 2), lowest])];
  const current = climb[Math.min(picked, climb.length - 1)];

  const pickNearest = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const at = ((e.clientX - box.left) / box.width) * W;
    const i = Math.round(((at - LEFT) / (W - LEFT - RIGHT)) * (climb.length - 1));
    setPicked(Math.max(0, Math.min(climb.length - 1, i)));
  };

  return (
    // Touching the chart reads it; it must not turn the card.
    <div data-no-advance>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto touch-none cursor-crosshair"
        role="img"
        aria-label={t('recap.climb.table')}
        onPointerMove={pickNearest}
        onPointerDown={pickNearest}
      >
        {ticks.map((rank) => (
          <g key={rank}>
            <line x1={LEFT} x2={W - RIGHT} y1={y(rank)} y2={y(rank)} stroke="#413E44" strokeWidth={1} />
            <text x={0} y={y(rank) + 4} fill="#AAAAAA" fontSize={11}>{`P${rank}`}</text>
          </g>
        ))}
        <text x={LEFT} y={H - 4} fill="#AAAAAA" fontSize={11}>{axisName(climb[0])}</text>
        <text x={W - RIGHT} y={H - 4} fill="#AAAAAA" fontSize={11} textAnchor="end">
          {axisName(climb[climb.length - 1])}
        </text>
        <line x1={x(picked)} x2={x(picked)} y1={TOP} y2={H - BOTTOM} stroke="#AAAAAA" strokeWidth={1} strokeDasharray="3 3" />
        <polyline
          points={climb.map((c, i) => `${x(i)},${y(c.rank)}`).join(' ')}
          fill="none"
          stroke="#FFD81A"
          strokeWidth={2.5}
          strokeLinejoin="round"
        />
        <rect x={x(picked) - 5} y={y(current.rank) - 5} width={10} height={10} fill="#FFD81A" stroke="#191517" strokeWidth={2} />
      </svg>
      <p className="mt-2 font-f1 font-bold uppercase text-lg text-white" aria-live="polite">
        {t('recap.climb.point', { race: stepName(current), rank: current.rank })}
      </p>
      <table className="sr-only">
        <caption>{t('recap.climb.table')}</caption>
        <thead>
          <tr><th>{t('recap.climb.race')}</th><th>{t('recap.climb.place')}</th></tr>
        </thead>
        <tbody>
          {climb.map((c) => (
            <tr key={`${c.round}${c.champions ? 'c' : ''}`}><td>{stepName(c)}</td><td>{c.rank}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export default ClimbChart;
