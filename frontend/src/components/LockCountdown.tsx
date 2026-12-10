import { useEffect, useState } from 'react';
import { useLang } from '../i18n/LanguageContext';
import { formatNLDayTime } from '../utils/dateTime';
import { lockTimeOf, timeLeftUntil } from '../utils/predictionLock';

const pad = (n: number) => String(n).padStart(2, '0');

// When predictions close, on the prediction screen itself: time left, and the start in Dutch time.
// In the last hour the bar turns yellow, the site's "needs attention" colour. Gone once locked (the
// screen then shows the closed notice).
const LockCountdown = ({ raceDate, kind }: { raceDate: string; kind: 'race' | 'sprint' }) => {
  const { t, locale } = useLang();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const lock = lockTimeOf(raceDate);
  if (lock.getTime() <= now) return null;

  const { days, hours, minutes, seconds } = timeLeftUntil(lock, now);
  const urgent = lock.getTime() - now < 3_600_000;

  return (
    <div
      role="timer"
      className={`flex items-center justify-between gap-3 border-l-4 px-3 py-2 ${
        urgent ? 'bg-f1-yellow-500 border-black text-black' : 'bg-f1-neutral-900 border-f1-yellow-500 text-white'
      }`}
    >
      <div className="min-w-0">
        <p className={`text-[11px] font-bold uppercase tracking-widest ${urgent ? 'text-black' : 'text-f1-yellow-500'}`}>
          {t('predict.locksIn')}
        </p>
        <p className={`text-xs ${urgent ? 'text-black' : 'text-white/80'}`}>
          {t(kind === 'sprint' ? 'predict.sprintStart' : 'predict.raceStart', { when: formatNLDayTime(raceDate, locale) })}
        </p>
      </div>
      <p className="flex-shrink-0 font-f1-badge font-bold tabular-nums text-base sm:text-xl">
        {days > 0 && `${days}d `}
        {pad(hours)}:{pad(minutes)}:{pad(seconds)}
      </p>
    </div>
  );
};

export default LockCountdown;
