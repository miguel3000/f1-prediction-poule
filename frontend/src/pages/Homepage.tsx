import { useState, useEffect, useContext } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import Banner from '../components/Banner';
import CircuitBackground from '../components/CircuitBackground';
import LogoMark from '../components/LogoMark';
import ShareButton from '../components/ShareButton';
import PredictionInterface from '../components/PredictionInterface';
import SprintPredictionInterface from '../components/SprintPredictionInterface';
import RaceTypeToggle from '../components/RaceTypeToggle';
import RaceWeekendBanner from '../components/RaceWeekendBanner';
import SeasonPodium from '../components/SeasonPodium';
import OffSeasonPanel from '../components/OffSeasonPanel';
import ChampionStrip from '../components/ChampionStrip';
import ChampionPickForm from '../components/ChampionPickForm';
import { getUpcomingRaces, getSeasonShowcase, SeasonShowcase } from '../services/api';
import { AuthContext } from '../context/AuthContext';
import { useLang } from '../i18n/LanguageContext';

interface Race {
  id: number;
  race_name: string;
  circuit_name: string;
  country: string;
  race_date: string;
  qualifying_date: string | null;
  round: number;
  race_type: 'sprint' | 'main';
  status: 'upcoming' | 'provisional' | 'completed';
}

const Homepage = () => {
  const [upcomingRaces, setUpcomingRaces] = useState<Race[]>([]);
  const [activeTab, setActiveTab] = useState<'sprint' | 'main'>('main');
  const [loading, setLoading] = useState(true);
  // True only when the server says there is no race to come; a failed request is not the end of a season.
  const [offSeason, setOffSeason] = useState(false);
  const [showcase, setShowcase] = useState<SeasonShowcase | null>(null);
  const [showcaseFailed, setShowcaseFailed] = useState(false);
  // The opening weekend: predictions wait until the champion picks are made.
  const [championNeeded, setChampionNeeded] = useState(false);
  const { user, token } = useContext(AuthContext);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { t } = useLang();

  useEffect(() => {
    fetchUpcomingRaces();
  }, []);

  // The last finished season, for the podium (or the champion strip until the next season starts)
  useEffect(() => {
    if (!token) return;
    getSeasonShowcase()
      .then((res) => setShowcase(res.data))
      .catch((error) => {
        console.error('Failed to fetch the season:', error);
        setShowcaseFailed(true);
      });
  }, [token]);

  const fetchUpcomingRaces = async () => {
    try {
      const response = await getUpcomingRaces();
      const races = response.data;
      setUpcomingRaces(races);

      // Find sprint race for this round
      const sprint = races.find((r: Race) => r.race_type === 'sprint');

      // A link (the Races page's Next race buttons) can ask for a specific tab: ?type=main|sprint
      const requested = searchParams.get('type');

      if (requested === 'main') {
        setActiveTab('main');
      } else if (requested === 'sprint' && sprint) {
        setActiveTab('sprint');
      } else if (sprint && sprint.status === 'upcoming') {
        // Default to sprint tab only if sprint exists and is still upcoming
        setActiveTab('sprint');
      } else {
        setActiveTab('main');
      }
    } catch (error: any) {
      if (error?.response?.status === 404) setOffSeason(true);
      else console.error('Failed to fetch upcoming races:', error);
    } finally {
      setLoading(false);
    }
  };

  const sprintRace = upcomingRaces.find(r => r.race_type === 'sprint');
  const mainRace = upcomingRaces.find(r => r.race_type === 'main');
  const nextRace = upcomingRaces[0] || null;
  // Keep showing the sprint tab for the whole race weekend, even after the sprint's
  // results are synced — the backend already stops returning this round entirely
  // once the main race also completes, so this doesn't need its own status check.
  const hasSprint = !!sprintRace;
  const finished = showcase && showcase.season !== null && showcase.show_on_homepage ? showcase : null;
  const blockedReason = championNeeded ? t('champ.first') : undefined;

  // Off season the podium is the page: wait for it rather than flash "No upcoming races" first.
  const awaitingPodium = offSeason && !!token && !showcase && !showcaseFailed;

  if (loading || awaitingPodium) {
    return (
      <div className="text-center py-16">
        <div className="animate-spin h-16 w-16 border-b-2 border-f1-yellow-500 mx-auto" style={{ borderRadius: 0 }}></div>
        <p className="mt-4 text-white">{t('home.loadingNextRace')}</p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="text-center py-16">
        <CircuitBackground circuitName={nextRace?.circuit_name} />
        <LogoMark className="h-16 sm:h-20 w-auto mx-auto mb-6" />
        {offSeason ? (
          <OffSeasonPanel />
        ) : (
          <Banner
            nextRaceDate={mainRace ? new Date(mainRace.race_date) : (nextRace ? new Date(nextRace.race_date) : undefined)}
            nextRaceName={nextRace?.race_name}
            qualifyingDate={mainRace?.qualifying_date ? new Date(mainRace.qualifying_date) : undefined}
          />
        )}
        <div className="mt-12 max-w-2xl mx-auto">
          <button
            onClick={() => navigate('/auth')}
            className="btn-f1-primary"
          >
            {t('home.loginRegister')}
          </button>
          <div className="mt-4 flex justify-center">
            <ShareButton />
          </div>
          <p className="mt-6">
            <Link to="/tutorial" className="text-f1-yellow-500 text-sm font-bold uppercase tracking-wider hover:underline">
              {t('tutorial.link')}
            </Link>
          </p>
        </div>
      </div>
    );
  }

  if (offSeason && finished) return <SeasonPodium data={finished} />;

  if (!nextRace) {
    return (
      <div className="text-center py-16 max-w-2xl mx-auto">
        <div className="card-f1 p-12">
          <h2 className="text-2xl font-bold mb-4">{t('home.noUpcoming')}</h2>
          <p className="text-white">{t('home.noUpcomingText')}</p>
        </div>
      </div>
    );
  }

  return (
    <div>
      <CircuitBackground circuitName={mainRace?.circuit_name ?? nextRace?.circuit_name} />

      {nextRace.round === 1 && <ChampionPickForm onNeeded={setChampionNeeded} />}
      {championNeeded && (
        <div className="flex items-stretch bg-f1-blue-dark mb-4">
          <span className="w-10 shrink-0 flex items-center justify-center bg-f1-neutral-800 text-white font-f1-badge font-bold">2</span>
          <p className="flex-1 min-w-0 px-3 py-2 font-f1 font-bold uppercase tracking-wide text-sm text-white">{t('champ.step2')}</p>
        </div>
      )}

      {/* Sprint weekends get the sprint/main toggle; regular weekends get a
          plain venue/race-name banner instead, so this slot is never empty. */}
      {hasSprint ? (
        <RaceTypeToggle value={activeTab} onChange={setActiveTab} />
      ) : (
        <RaceWeekendBanner
          raceName={mainRace?.race_name ?? nextRace.race_name}
          venue={mainRace?.circuit_name ?? nextRace.circuit_name}
          round={mainRace?.round ?? nextRace.round}
        />
      )}

      <div className="mt-4">
        {hasSprint && activeTab === 'sprint' && sprintRace ? (
          <SprintPredictionInterface raceId={sprintRace.id} mainRaceId={mainRace?.id} raceDate={sprintRace.race_date} round={sprintRace.round} blockedReason={blockedReason} />
        ) : mainRace ? (
          <PredictionInterface raceId={mainRace.id} raceDate={mainRace.race_date} round={mainRace.round} blockedReason={blockedReason} />
        ) : (
          <div className="text-center py-8 text-white">{t('home.noRaceAvailable')}</div>
        )}
      </div>

      {finished && <ChampionStrip data={finished} />}
    </div>
  );
};

export default Homepage;
