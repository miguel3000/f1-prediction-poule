import { useState, useEffect, useContext } from 'react';
import { useNavigate } from 'react-router-dom';
import { getUserPredictions, getUserSprintPredictions, getChampion, ChampionInfo } from '../services/api';
import { ChampionCard } from '../components/ChampionPicks';
import { AuthContext } from '../context/AuthContext';
import { useLang } from '../i18n/LanguageContext';
import PageTitle from '../components/PageTitle';

interface Driver {
  id: number;
  name: string;
  team: string;
  driver_number: number;
}

interface PositionPoint {
  pointsEarned: number;
  hasBonus: boolean;
  actualPosition: number | null;
}

interface Prediction {
  id: number;
  race_id: number;
  race_name: string;
  race_date: string;
  status: 'upcoming' | 'in_progress' | 'completed';
  positions: Driver[];
  points?: number;
  positionPoints?: PositionPoint[];
  race_type?: 'sprint' | 'main';
  dnfPick?: { name: string } | null;
  dnfBonusPoints?: number;
  firstOutDriverName?: string | null;
}

const MyPredictions = () => {
  const [predictions, setPredictions] = useState<Prediction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const { user } = useContext(AuthContext);
  const navigate = useNavigate();
  const { t, locale } = useLang();
  const [champion, setChampion] = useState<ChampionInfo | null>(null);

  useEffect(() => {
    if (!user) return;
    getChampion()
      .then((res) => setChampion(res.data))
      .catch(() => setChampion(null)); // 404: there are no champion picks
  }, [user]);

  useEffect(() => {
    if (user) {
      fetchPredictions();
    } else {
      setLoading(false);
    }
  }, [user]);

  const fetchPredictions = async () => {
    try {
      // Fetch both main and sprint predictions
      const [mainResponse, sprintResponse] = await Promise.all([
        getUserPredictions(),
        getUserSprintPredictions()
      ]);

      // Add race_type to each prediction
      const mainPredictions = mainResponse.data.map((p: Prediction) => ({ ...p, race_type: 'main' as const }));
      const sprintPredictions = sprintResponse.data.map((p: Prediction) => ({ ...p, race_type: 'sprint' as const }));

      // Combine and sort by date (newest first)
      const allPredictions = [...mainPredictions, ...sprintPredictions].sort(
        (a, b) => new Date(b.race_date).getTime() - new Date(a.race_date).getTime()
      );

      setPredictions(allPredictions);
    } catch (error: any) {
      console.error('Failed to fetch predictions:', error);
      setError(t('mypred.loadFailed'));
    } finally {
      setLoading(false);
    }
  };

  if (!user) {
    return (
      <div className="text-center py-16">
        <div className="max-w-2xl mx-auto">
          <PageTitle className="mb-4">{t('mypred.title')}</PageTitle>
          <p className="text-white mb-8 text-lg">
            {t('mypred.loginPrompt')}
          </p>
          <button
            onClick={() => navigate('/auth')}
            className="btn-f1-primary"
          >
            {t('home.loginRegister')}
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="text-center py-16">
        <div className="animate-spin rounded-full h-16 w-16 border-b-2 border-f1-yellow-500 mx-auto"></div>
        <p className="mt-4 text-white">{t('mypred.loading')}</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-center py-16">
        <div className="card-f1 p-8 max-w-2xl mx-auto">
          <h2 className="text-2xl font-bold mb-4 text-red-500">{t('mypred.errorTitle')}</h2>
          <p className="text-white">{error}</p>
          <button
            onClick={() => navigate('/')}
            className="btn-f1-primary mt-6"
          >
            {t('mypred.backHome')}
          </button>
        </div>
      </div>
    );
  }

  const championCard = champion?.pick ? (
    <ChampionCard season={champion.season} scored={champion.scored} {...champion.pick} />
  ) : null;

  // Someone who has only picked champions so far sees them above the "no predictions yet" card.
  if (predictions.length === 0) {
    return (
      <div className="text-center py-16">
        <div className="max-w-2xl mx-auto">{championCard}</div>
        <div className="card-f1 p-12 max-w-2xl mx-auto">
          <PageTitle className="mb-4">{t('mypred.title')}</PageTitle>
          <p className="text-white mb-8 text-lg">
            {t('mypred.none')}
          </p>
          <button
            onClick={() => navigate('/')}
            className="btn-f1-primary"
          >
            {t('mypred.first')}
          </button>
        </div>
      </div>
    );
  }

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'completed':
        return (
          <span className="text-xs px-3 py-1 bg-green-600 text-white font-semibold uppercase">
            {t('status.completed')}
          </span>
        );
      case 'in_progress':
        return (
          <span className="text-xs px-3 py-1 bg-yellow-600 text-white font-semibold uppercase">
            {t('status.in_progress')}
          </span>
        );
      default:
        return (
          <span className="text-xs px-3 py-1 bg-gray-600 text-white font-semibold uppercase">
            {t('status.upcoming')}
          </span>
        );
    }
  };

  return (
    <div className="max-w-6xl mx-auto">
      <div className="mb-8">
        <PageTitle>
          {t('mypred.title')}
        </PageTitle>
      </div>

      {championCard}

      <div className="space-y-6">
        {predictions.map((prediction) => {
          const isSprint = prediction.race_type === 'sprint';
          return (
            <div
              key={`${prediction.race_type}-${prediction.id}`}
              className={`p-6 transition-all ${
                isSprint
                  ? 'bg-f1-yellow-900/20 border border-f1-yellow-500/50 hover:bg-f1-yellow-400/30'
                  : 'card-f1 hover:shadow-f1-glow'
              }`}
            >
              <div className="flex justify-between items-start mb-4">
                <div>
                  <div className="flex items-center gap-3 mb-2">
                    <h2 className={`text-2xl font-bold ${isSprint ? 'text-f1-blue' : 'text-f1-yellow-500'}`}>
                      {prediction.race_name}
                    </h2>
                    {isSprint && (
                      <span className="text-xs px-2 py-1 bg-f1-blue text-white font-bold">
                        {t('mypred.sprintBadge')}
                      </span>
                    )}
                  </div>
                  <p className="text-white">
                    {new Date(prediction.race_date).toLocaleDateString(locale, {
                      weekday: 'long',
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric',
                    })}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-2">
                  {getStatusBadge(prediction.status)}
                  {prediction.points !== undefined && (
                    <div className={`text-2xl font-bold ${isSprint ? 'text-f1-yellow-400' : 'text-f1-yellow-500'}`}>
                      {prediction.points} {t('races.pts')}
                    </div>
                  )}
                </div>
              </div>

              <div className="border border-f1-neutral-700">
                {prediction.positions.map((driver, index) => {
                  const pts = prediction.positionPoints?.[index];
                  const isEven = index % 2 === 0;
                  return (
                    <div
                      key={index}
                      className={`flex items-center gap-3 px-3 py-2.5 ${isEven ? 'bg-f1-blue' : 'bg-f1-blue-dark'}`}
                    >
                      <span className="font-f1-badge font-bold text-white/80 text-sm w-7 flex-shrink-0">
                        P{index + 1}
                      </span>
                      <div className="flex-1 min-w-0">
                        <p className="font-bold text-sm text-white truncate">{driver.name}</p>
                        <p className="text-xs text-white/70 truncate">{driver.team}</p>
                      </div>
                      {pts !== undefined && (
                        <div className="text-right flex-shrink-0">
                          <p className="text-xs text-white/80">
                            {pts.actualPosition ? `→ P${pts.actualPosition}` : t('mypred.dnf')}
                          </p>
                          <p className={`font-bold text-sm ${pts.pointsEarned > 0 ? 'text-f1-yellow-400' : 'text-white/60'}`}>
                            {pts.pointsEarned > 0 ? `+${pts.pointsEarned}${pts.hasBonus ? ' ★' : ''}` : '0'}
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {!isSprint && prediction.dnfPick && (
                <div className="mt-4 pt-4 border-t border-f1-neutral-700 flex items-center justify-between text-sm">
                  <span className="text-white">
                    {t('mypred.firstRetirementPick')} <span className="font-semibold">{prediction.dnfPick.name}</span>
                    {prediction.status === 'completed' && prediction.firstOutDriverName && (
                      <span className="text-white"> {t('mypred.actual', { name: prediction.firstOutDriverName })}</span>
                    )}
                  </span>
                  {prediction.status === 'completed' && (
                    <span className={`font-bold ${prediction.dnfBonusPoints ? 'text-yellow-400' : 'text-white'}`}>
                      {prediction.dnfBonusPoints ? `+${prediction.dnfBonusPoints} ★` : '0'}
                    </span>
                  )}
                </div>
              )}

              {prediction.status === 'upcoming' && (
                <div className="mt-4 pt-4 border-t border-f1-neutral-700">
                  <button
                    onClick={() => navigate('/')}
                    className={`w-full py-3 font-bold transition-all ${
                      isSprint
                        ? 'bg-f1-blue hover:brightness-110 text-white'
                        : 'btn-f1-primary'
                    }`}
                  >
                    {isSprint ? t('mypred.editSprint') : t('mypred.edit')}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default MyPredictions;
