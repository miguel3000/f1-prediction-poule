import { useState, useEffect } from 'react';
import { getDriverStandings } from '../services/api';
import { useLang } from '../i18n/LanguageContext';
import { useSeason } from '../context/SeasonContext';
import SeasonPicker from '../components/SeasonPicker';
import PageTitle from '../components/PageTitle';

interface Driver {
  id: number;
  driver_number: number;
  name: string;
  team: string;
  nationality?: string;
  total_points: number;
  wins?: number;
  podiums?: number;
}

const DriverStandings = () => {
  const { t, locale } = useLang();
  const { season, ready } = useSeason();
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (ready) fetchDriverStandings();
  }, [ready, season]);

  const fetchDriverStandings = async () => {
    setLoading(true);
    try {
      const response = await getDriverStandings(season);
      setDrivers(response.data.drivers || response.data);
      setLastUpdated(response.data.lastUpdated || null);
    } catch (error) {
      console.error('Failed to fetch driver standings:', error);
    } finally {
      setLoading(false);
    }
  };

  const getNextUpdateTime = (): Date => {
    const now = new Date();
    const currentDay = now.getUTCDay(); // 0 = Sunday, 1 = Monday, ..., 4 = Thursday
    const currentHour = now.getUTCHours();

    let daysUntilNext = 0;

    // Sync happens on Monday (1) and Thursday (4) at 9:00 AM UTC
    if (currentDay === 1 && currentHour < 9) {
      // Today is Monday before 9 AM
      daysUntilNext = 0;
    } else if (currentDay < 4 || (currentDay === 4 && currentHour < 9)) {
      // Before Thursday or Thursday before 9 AM
      daysUntilNext = 4 - currentDay;
    } else {
      // After Thursday 9 AM, next is Monday
      daysUntilNext = (8 - currentDay) % 7;
    }

    const nextUpdate = new Date(now);
    nextUpdate.setUTCDate(now.getUTCDate() + daysUntilNext);
    nextUpdate.setUTCHours(9, 0, 0, 0);

    return nextUpdate;
  };

  const formatDateTime = (dateString: string | null): string => {
    if (!dateString) return t('ds.never');
    const date = new Date(dateString);
    return date.toLocaleString(locale, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short'
    });
  };

  const formatNextUpdate = (): string => {
    const nextUpdate = getNextUpdateTime();
    return nextUpdate.toLocaleString(locale, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short'
    });
  };

  const getPositionColor = (position: number) => {
    if (position === 1) return 'bg-yellow-500 text-black';
    if (position === 2) return 'bg-gray-300 text-black';
    if (position === 3) return 'bg-f1-yellow-500 text-black';
    return 'bg-gray-700 text-white';
  };

  const getFlagEmoji = (nationality: string | undefined): string => {
    if (!nationality) return '';

    const flagMap: Record<string, string> = {
      'British': '🇬🇧',
      'Dutch': '🇳🇱',
      'Australian': '🇦🇺',
      'Monegasque': '🇲🇨',
      'Italian': '🇮🇹',
      'Thai': '🇹🇭',
      'German': '🇩🇪',
      'French': '🇫🇷',
      'Spanish': '🇪🇸',
      'Canadian': '🇨🇦',
      'Mexican': '🇲🇽',
      'Finnish': '🇫🇮',
      'Danish': '🇩🇰',
      'Japanese': '🇯🇵',
      'Chinese': '🇨🇳',
      'American': '🇺🇸',
      'Brazilian': '🇧🇷',
      'Argentine': '🇦🇷',
      'New Zealander': '🇳🇿',
    };

    return flagMap[nationality] || '';
  };

  if (loading) {
    return (
      <div className="text-center py-16">
        <div className="animate-spin rounded-full h-16 w-16 border-b-2 border-f1-yellow-500 mx-auto"></div>
        <p className="mt-4 text-white">{t('ds.loading')}</p>
      </div>
    );
  }

  return (
    <div>
      <PageTitle className="mb-4 text-center">
        {t('ds.title', { year: season })}
      </PageTitle>
      <SeasonPicker />

      {/* Update Information - Compact */}
      <div className="max-w-4xl mx-auto mb-4">
        <div className="text-center text-sm text-white">
          {t('ds.updated')} <span className="text-white">{formatDateTime(lastUpdated)}</span>
          <span className="mx-2">•</span>
          {t('ds.next')} <span className="text-white">{formatNextUpdate()}</span>
        </div>
      </div>

      <div className="max-w-4xl mx-auto">
        {drivers.length === 0 ? (
          <div className="text-center py-16">
            <p className="text-white text-lg">{t('ds.none')}</p>
            <p className="text-sm text-white mt-2">
              {t('ds.noneSub')}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {drivers.map((driver, index) => {
              const position = index + 1;
              return (
                <div key={driver.id} className="flex items-stretch">
                  {/* Position badge — flat square, podium colors only */}
                  <div
                    className={`w-14 shrink-0 flex items-center justify-center font-f1-badge font-bold text-2xl ${getPositionColor(
                      position
                    )}`}
                  >
                    {position}
                  </div>

                  {/* Name bar — big blue block, surname as large as possible */}
                  <div className="flex-1 min-w-0 bg-f1-blue flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-f1-badge text-f1-yellow-400 text-xs">#{driver.driver_number}</span>
                        {getFlagEmoji(driver.nationality) && (
                          <span className="text-xs">{getFlagEmoji(driver.nationality)}</span>
                        )}
                      </div>
                      <h3 className="font-f1 font-bold text-white text-xl sm:text-2xl uppercase tracking-wide leading-tight truncate">
                        {driver.name}
                      </h3>
                      <p className="text-xs text-white/70 uppercase tracking-wide truncate">{driver.team}</p>
                      <p className="text-[11px] text-white/70 uppercase tracking-wider mt-0.5">
                        {t('ds.wins')} <span className="font-f1-badge text-white">{driver.wins ?? 0}</span>
                        <span className="mx-2">&middot;</span>
                        {t('ds.podiums')} <span className="font-f1-badge text-white">{driver.podiums ?? 0}</span>
                      </p>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-2xl sm:text-3xl font-f1-badge font-bold text-f1-yellow-400">{driver.total_points}</p>
                      <p className="text-[11px] text-white/70 uppercase tracking-widest">{t('ds.points')}</p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default DriverStandings;
