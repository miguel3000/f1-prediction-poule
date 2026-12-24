import { useState, useRef, useEffect, useContext } from 'react';
import api from '../services/api';
import { getRaces, getNextRace } from '../services/api';
import { AuthContext } from '../context/AuthContext';
import ResultsCheckPanel from '../components/ResultsCheckPanel';
import { useSeason } from '../context/SeasonContext';
import PageTitle from '../components/PageTitle';
import { CheckeredFlagIcon } from '../components/icons';

interface User {
  id: number;
  nickname: string;
  email: string;
  avatar_url?: string;
  total_points: number;
  is_admin?: boolean;
  pitwall_access?: boolean;
  can_start_groups?: boolean;
  created_at: string;
}

interface AdminGroup {
  id: number;
  name: string;
  ownerId: number | null;
  ownerNickname: string | null;
  members: { id: number; nickname: string }[];
}

interface PitwallIdea {
  id: number;
  kind: 'idea' | 'implementation' | 'message';
  title: string;
  description: string;
  status: 'pending' | 'approved' | 'declined' | 'handled';
  admin_note: string | null;
  created_at: string;
  decided_at: string | null;
  nickname: string;
}

interface DriverExclusionOptions {
  weekends: { round: number; name: string }[];
  drivers: { id: number; name: string; driverNumber: number }[];
  exclusions: { round: number; driverId: number; driverName: string; replacedByName: string | null }[];
}

interface FlagDocument {
  id: number;
  title: string;
  kind: string | null;
  severity: 'flag' | 'seen' | null;
  status: string;
  summary: string | null;
  publishedAt: string;
  url: string;
  emailed: boolean;
  source: 'fia' | 'feed';
}

interface FlagsData {
  window: { raceName: string; start: string; end: string } | null;
  lastCheck: { ranAt: string; ok: boolean; found: number; added: number; error: string | null } | null;
  documents: FlagDocument[];
}

interface RacePreviewStatus {
  autoOn: boolean;
  weekend: { raceName: string; raceStart: string; sprint: boolean } | null;
  waiting: number;
  alreadySent: number;
  problem?: string;
}

interface ChampionStatus {
  season: number | null;
  on: boolean;
  hasTeamList: boolean;
  opensAt: string | null;
  closesAt: string | null;
  picked: number;
  missing: string[];
}

interface EmailLogRow {
  id: number;
  kind: 'welcome' | 'member_joined' | 'member_left';
  status: 'pending' | 'sent' | 'failed' | 'skipped';
  attempts: number;
  last_error: string | null;
  created_at: string;
  nickname: string | null;
}

const EMAIL_KIND_LABEL: Record<EmailLogRow['kind'], string> = {
  welcome: 'Welcome mail to player',
  member_joined: 'New member notice to you',
  member_left: 'Member left notice to you',
};

interface SyncJobState {
  lastRun: string | null;
  lastStatus: 'success' | 'error' | 'running' | null;
  lastMessage: string | null;
  isRunning: boolean;
}

interface RaceOption {
  id: number;
  round: number;
  race_name: string;
  race_type: 'main' | 'sprint';
}

interface PredictionStatusUser {
  id: number;
  nickname: string;
  email: string;
  hasPredicted: boolean;
}

interface DiagnosisResult {
  pendingSync: Array<{ id: number; round: number; race_name: string; race_type: string; status: string; race_date: string }>;
  syncedRaces: Array<{ id: number; round: number; race_name: string; race_type: string; status: string; main_result_count: number; sprint_result_count: number }>;
  apiTests: Array<{ race: string; round: number; type: string; apiReturned: number; status: string; error?: string }>;
  cacheStats: { size: number; keys: string[] };
  lastSyncStatus: SyncJobState;
}

// The system reference lists. Cron times are UTC and copied from /crontab: change both together.
const CRON_JOBS = [
  { name: 'Driver standings sync', cron: '0 9 * * 1,4', when: 'Monday and Thursday at 09:00. Covers Sunday races and Saturday sprints.' },
  { name: 'Race results sync', cron: '0 3 * * 1', when: 'Monday at 03:00. Syncs the race results.' },
  { name: 'Qualifying results sync', cron: '*/10 * * * 5,6,0', when: 'Friday to Sunday, every 10 minutes. Does nothing once a session is stored; emails you if one is still missing hours later.' },
  { name: 'Starting grid', cron: '*/5 * * * *', when: 'Every 5 minutes, all week. Every 15th minute it reads formula1.com for a start 75 minutes to 30 hours away; OpenF1 is the fallback in the last 3 hours.' },
  { name: 'Missed-prediction reminder', cron: '*/5 1-20 * * 0,6', when: 'Saturday and Sunday, every 5 minutes from 01:00 to 20:59. Mails players who have not predicted, about an hour before the start.' },
  { name: 'Copy missing predictions', cron: '*/2 2-20 * * 0,6', when: 'Saturday and Sunday, every 2 minutes from 02:00 to 20:59. Copies the last prediction of this season for players who forgot, just after the lock. Nothing crosses seasons.' },
  { name: 'Provisional results', cron: '*/5 2-22 * * 0,6', when: 'Saturday and Sunday, every 5 minutes from 02:00 to 22:59. From 5 minutes after the start it looks for confirmed results, then scores predictions and mails players.' },
  { name: 'Final results', cron: '0 2-22 * * 0,1', when: 'Sunday and Monday, hourly from 02:00 to 22:00. Re-scores provisional races once they are 24 hours past the start, penalties included. Results Check can run it for one race on any other day.' },
  { name: 'Weekend flags', cron: '*/10 * * * *', when: 'Every 10 minutes, all week; works from 6 days before a main race until 7 days after it, so the papers that come after the race are read too. Reads the FIA decision documents and emails you what probably changes predictions. The Check now button in the Pitlane works at any time.' },
  { name: 'Race weekend preview', cron: '0 8-20 * * 4', when: 'Thursday, hourly from 08:00 to 20:59. Mails every player who has not unsubscribed the schedule, their missing predictions and the circuit, for the main race that starts within 4 days. Only players who have not had it yet; does nothing while the Pitlane switch is off.' },
  { name: 'Log rotation', cron: '0 3 * * 2', when: 'Tuesday at 03:00. Empties /var/log/cron.log.' },
];

const DATA_SOURCES = [
  { name: 'Jolpi (Ergast)', kind: 'API', addresses: ['https://api.jolpi.ca/ergast/f1'], use: 'Race calendar, drivers, standings, and the results of races, sprints and qualifying. Can lag after a session.' },
  { name: 'OpenF1', kind: 'API', addresses: ['https://api.openf1.org/v1'], use: 'Sessions, drivers with headshots, session results and the position feed. Second source for results and qualifying; fallback for the starting grid.' },
  { name: 'formula1.com results', kind: 'Page', addresses: ['https://www.formula1.com/en/results/<year>/races/<id>/<race>/starting-grid'], use: 'The starting grid with penalties applied, read from 30 hours to 75 minutes before the start. The earliest source; unofficial, so a layout change hands over to the other sources.' },
  { name: 'F1 live timing', kind: 'Feed', addresses: ['livetiming.formula1.com/signalrcore'], use: 'The Live Timing page, practice results, the race classification, the starting grid in the last hour before a start, and the driver-list check at qualifying and race start. Unofficial.' },
  { name: 'FIA decision documents', kind: 'Page', addresses: ['https://www.fia.com/documents/championships/fia-formula-one-world-championship-14'], use: 'Race weekend flags: driver changes, grid drops and pit-lane starts, read from the PDFs.' },
  {
    name: 'News feeds',
    kind: 'Feed',
    addresses: [
      'https://www.formula1.com/en/latest/all.xml',
      'https://www.motorsport.com/rss/f1/news/',
      'https://www.autosport.com/rss/f1/news/',
      'https://www.racefans.net/feed/',
    ],
    use: 'The headlines on the News page, cached for 15 minutes.',
  },
];

// The scheduling documentation. Checked against backend/src/scripts and /crontab on 1 Nov 2026: when
// a job's trigger, window or mail changes, change it here too.
const RACE_TIMELINE = [
  { when: 'Thursday, T −4 days', what: 'Race weekend preview to every player who has not unsubscribed: schedule in Dutch time, their own missing predictions, the circuit. Once per player per weekend, only while the Pitlane switch is on.' },
  { when: 'T −6 days → T +7 days', what: 'Weekend flags, main race only: every 10 minutes it reads the FIA decision documents (also the ones after the race) and emails you what probably changes predictions.' },
  { when: 'After qualifying', what: 'Qualifying results: every 10 minutes from Friday to Sunday until stored (Jolpi, then OpenF1). You get an email if one is still missing hours later.' },
  { when: 'T −30 h → T −75 min', what: 'Starting grid from formula1.com, read every 15th minute and refreshed when a penalty changes it.' },
  { when: 'T −3 h → T', what: "OpenF1 is the fallback for the grid. F1 live timing fills it in during the last hour and overwrites the page's grid." },
  { when: 'T −65 → T −55 min', what: 'Missed-prediction reminder, once, to every player with no prediction for this race.' },
  { when: 'T −1 min', what: 'Predictions lock (PREDICTION_LOCK_MINUTES, 1 on the Pi).' },
  { when: 'T −1 → T +9 min', what: 'Copy missing predictions: players with none get their latest one of this season copied, with a notice saying what was copied.' },
  { when: 'From T +5 min', what: 'Provisional results, every 5 minutes until applied. Three sources are compared; applied when two agree, or when one is alone after 2.5 hours (sprint: 1.5 hours); held, with an email to you, when they disagree. Then points are calculated, the race becomes provisional and players get their results.' },
  { when: 'T +6 h', what: 'Still nothing applied: one alert to you. The provisional job stops looking at this race; the Monday sync picks it up.' },
  { when: 'T +24 h', what: 'Final results, checked hourly: sources compared again, points recalculated for penalties and disqualifications, final mail to players, "The results are in!" to everyone, race becomes completed. If the sources cannot agree, the stored results stay and you are told.' },
  { when: 'Monday 03:00', what: 'Race results sync: catches any race that started but has no results or is still upcoming. Same cross-check, but it marks the race completed straight away, with no 24-hour pass.' },
];

const JOB_DETAILS = [
  {
    title: 'Missed-prediction reminder',
    color: 'text-f1-blue',
    about: 'Once per race, mails every player who has no prediction yet, so there is time to predict before the lock.',
    schedule: '*/5 1-20 * * 0,6',
    trigger: 'Start is 55-65 minutes away and no reminder was sent yet',
    email: 'Reminder to players with no prediction',
  },
  {
    title: 'Copy Missing Predictions',
    color: 'text-f1-yellow-400',
    about: "For players with no prediction for a race or sprint that just locked, copies their latest one, first-retirement pick included. For a sprint a main-race prediction counts too (its top 8). Skipped when the copy would use a driver who is not racing.",
    schedule: '*/2 2-20 * * 0,6',
    trigger: 'Lock passed 1-10 minutes ago, race still upcoming',
    email: 'Auto-fill notice to each player whose prediction was copied',
  },
  {
    title: 'Send Provisional Results',
    color: 'text-yellow-400',
    about: 'Compares the results from Jolpi, OpenF1 and F1 live timing. Applies them when two agree, or when one is alone after 2.5 hours (sprint: 1.5); holds and emails you when they disagree. Then calculates points and mails players.',
    schedule: '*/5 2-22 * * 0,6',
    trigger: 'Started 5 minutes to 6 hours ago, still upcoming, nothing sent yet',
    email: 'Provisional results to every player who predicted',
  },
  {
    title: 'Process Final Results',
    color: 'text-green-400',
    about: 'Checks the sources again a day later (disqualifications, penalties), recalculates every point from scratch and completes the race. If the sources cannot agree, the stored results stay as they are and you are told.',
    schedule: '0 2-22 * * 0,1',
    trigger: 'Started 24+ hours ago, status provisional',
    email: 'Final results to players who predicted (changes shown), "The results are in!" to everyone',
  },
  {
    title: 'Sync Race Results',
    color: 'text-f1-blue',
    about: 'Catch-all for races that started but have no results or are still upcoming. Same source cross-check as the provisional job; stores the results, completes the race straight away (no 24-hour pass) and calculates points. Can be run, or forced, from Admin Actions.',
    schedule: '0 3 * * 1',
    trigger: 'Monday at 03:00 UTC',
    email: 'None',
  },
  {
    title: 'Sync Driver Standings',
    color: 'text-f1-blue',
    about: "Updates each driver's championship points and nationality from Jolpi (the Standings page). Can be run from Admin Actions.",
    schedule: '0 9 * * 1,4',
    trigger: 'Monday and Thursday at 09:00 UTC',
    email: 'None',
  },
];

const EMAIL_TYPES = [
  { name: 'Race Weekend Preview', color: 'text-white', trigger: 'Thursday before a race, once per player (Pitlane switch)', contents: 'Schedule in Dutch time, which of your predictions are still missing, the circuit with layout and lap length' },
  { name: 'Prediction Confirmation', color: 'text-white', trigger: 'Player saves a prediction', contents: 'The picks, and the first-retirement pick for a main race' },
  { name: 'Missed-prediction Reminder', color: 'text-white', trigger: '55-65 minutes before a start', contents: 'Reminder to predict; only players with no prediction' },
  { name: 'Auto-fill Notice', color: 'text-white', trigger: 'Just after the lock, when a prediction was copied', contents: 'Exactly which picks were copied' },
  { name: 'Provisional Results', color: 'text-yellow-400', trigger: 'Once the results are confirmed after the start', contents: 'Results, per-driver breakdown, points earned' },
  { name: 'Final Results', color: 'text-green-400', trigger: '24+ hours after the start', contents: 'Final points, changes highlighted if any' },
  { name: 'The Results Are In', color: 'text-green-400', trigger: 'Together with the final results', contents: 'Short notice to every player, predicted or not' },
  { name: 'Personal Results', color: 'text-white', trigger: 'Sent by hand from "Send Race Prediction Results"', contents: "Each player's own prediction against the result" },
];

const dutchMoment = (iso: string) =>
  new Date(iso).toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const Admin = () => {
  const { user } = useContext(AuthContext);
  const { active: activeSeason, ready: seasonReady } = useSeason();
  // The season the calendar and driver syncs load: this year, or next year once its calendar is
  // out. A list, not a free number: the server quietly falls back to this year for a year it does
  // not accept, so a typo would load the wrong season without saying so.
  const thisYear = new Date().getFullYear();
  const loadableSeasons = [thisYear, thisYear + 1];
  const [loadSeason, setLoadSeason] = useState(String(thisYear));
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [syncStatus, setSyncStatus] = useState<{ [key: string]: 'idle' | 'loading' | 'success' | 'error' }>({});
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [forceResync, setForceResync] = useState(false);
  const [selectedResyncRaceId, setSelectedResyncRaceId] = useState<number | ''>('');
  const [showDiagnosis, setShowDiagnosis] = useState(false);
  const [diagnosis, setDiagnosis] = useState<DiagnosisResult | null>(null);
  const [diagnosisLoading, setDiagnosisLoading] = useState(false);
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Clean up polling on unmount
  useEffect(() => {
    return () => {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
    };
  }, []);

  // Broadcast email state
  const [broadcastSubject, setBroadcastSubject] = useState('');
  const [broadcastMessage, setBroadcastMessage] = useState('');
  const [broadcastStatus, setBroadcastStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [broadcastResult, setBroadcastResult] = useState<string | null>(null);

  // Send last race results email state
  const [raceResultsStatus, setRaceResultsStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [raceResultsMessage, setRaceResultsMessage] = useState<string | null>(null);

  // Prediction status ("who has predicted") state
  const [predictionRaces, setPredictionRaces] = useState<RaceOption[]>([]);
  const [selectedPredictionRaceId, setSelectedPredictionRaceId] = useState<number | ''>('');
  const [predictionStatus, setPredictionStatus] = useState<{ raceName: string; predicted: number; total: number; users: PredictionStatusUser[] } | null>(null);
  const [predictionStatusLoading, setPredictionStatusLoading] = useState(false);
  const [predictionStatusError, setPredictionStatusError] = useState<string | null>(null);

  const [pitwallIdeas, setPitwallIdeas] = useState<PitwallIdea[]>([]);
  const [ideaNotes, setIdeaNotes] = useState<Record<number, string>>({});
  const [ideaBusyId, setIdeaBusyId] = useState<number | null>(null);

  const [emailLog, setEmailLog] = useState<EmailLogRow[]>([]);

  const [flags, setFlags] = useState<FlagsData | null>(null);
  const [flagsBusy, setFlagsBusy] = useState(false);
  const [flagsResult, setFlagsResult] = useState<string | null>(null);

  const [racePreview, setRacePreview] = useState<RacePreviewStatus | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewResult, setPreviewResult] = useState<string | null>(null);

  const [champion, setChampion] = useState<ChampionStatus | null>(null);
  const [championBusy, setChampionBusy] = useState(false);
  const [championResult, setChampionResult] = useState<string | null>(null);

  const [notRacing, setNotRacing] = useState<DriverExclusionOptions | null>(null);
  const [nrRound, setNrRound] = useState('');
  const [nrDriver, setNrDriver] = useState('');
  const [nrStandIn, setNrStandIn] = useState('');
  const [nrBusy, setNrBusy] = useState(false);
  const [nrResult, setNrResult] = useState<string | null>(null);

  const [adminGroups, setAdminGroups] = useState<AdminGroup[]>([]);
  const [groupBusyId, setGroupBusyId] = useState<number | null>(null);
  const [reassignTo, setReassignTo] = useState<Record<number, string>>({});

  useEffect(() => {
    if (!user?.is_admin || !seasonReady) return;
    getRaces(activeSeason)
      .then(res => setPredictionRaces(res.data))
      .catch(() => { /* race list is a nice-to-have; ignore failures */ });
  }, [user?.is_admin, seasonReady, activeSeason]);

  useEffect(() => {
    if (!user?.is_admin) return;
    getNextRace()
      .then(res => {
        setSelectedPredictionRaceId(res.data.id);
        handleFetchPredictionStatus(res.data.id);
      })
      .catch(() => { /* between seasons there is no upcoming race: the picker stays on "Select a race" */ });
    fetchUsers();
    fetchPitwallIdeas();
    fetchEmailLog();
    fetchGroups();
    fetchNotRacing();
    fetchFlags();
    fetchRacePreview();
    fetchChampion();
  }, [user?.is_admin]);

  const handleFetchPredictionStatus = async (raceId: number) => {
    if (!raceId) return;
    setPredictionStatusLoading(true);
    setPredictionStatusError(null);
    try {
      const response = await api.get(`/api/admin/races/${raceId}/prediction-status`);
      setPredictionStatus(response.data);
    } catch (err: any) {
      setPredictionStatus(null);
      setPredictionStatusError(err.response?.data?.error || 'Failed to fetch prediction status');
    } finally {
      setPredictionStatusLoading(false);
    }
  };

  // Set password state
  const [passwordModal, setPasswordModal] = useState<{ userId: number; nickname: string } | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [passwordStatus, setPasswordStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);

  const fetchUsers = async () => {
    setLoading(true);
    try {
      const response = await api.get('/api/admin/users');
      setUsers(response.data);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to fetch users');
    } finally {
      setLoading(false);
    }
  };

  const fetchPitwallIdeas = async () => {
    try {
      const response = await api.get('/api/admin/pitwall-ideas');
      setPitwallIdeas(response.data);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to fetch Pit Wall ideas');
    }
  };

  const fetchEmailLog = async () => {
    try {
      const response = await api.get('/api/admin/email-log');
      setEmailLog(response.data);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to fetch the email log');
    }
  };

  const fetchFlags = async () => {
    try {
      const response = await api.get('/api/admin/flags');
      setFlags(response.data);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to fetch the race weekend flags');
    }
  };

  const handleCheckFlags = async () => {
    setFlagsBusy(true);
    setFlagsResult(null);
    try {
      const response = await api.post('/api/admin/flags/check');
      const r = response.data;
      setFlagsResult(
        !r.ran
          ? 'No race has started its weekend yet, so there is nothing to check.'
          : r.ok
          ? `Checked: ${r.added} new document${r.added === 1 ? '' : 's'}, ${r.flagged} new flag${r.flagged === 1 ? '' : 's'}, ${r.emailed} flag${r.emailed === 1 ? '' : 's'} emailed.`
          : `The check failed: ${r.error ?? 'unknown error'}`
      );
      fetchFlags();
    } catch (err: any) {
      setFlagsResult(err.response?.data?.error || 'Failed to check the FIA documents');
    } finally {
      setFlagsBusy(false);
    }
  };

  const fetchRacePreview = async () => {
    try {
      const response = await api.get('/api/admin/race-preview');
      setRacePreview(response.data);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to fetch the race weekend preview');
    }
  };

  const handlePreviewSwitch = async (enabled: boolean) => {
    setPreviewBusy(true);
    setPreviewResult(null);
    try {
      const response = await api.put('/api/admin/race-preview', { enabled });
      setRacePreview(response.data);
      setPreviewResult(enabled ? 'Switched on: the Thursday job now sends the preview by itself.' : 'Switched off: nothing is sent by itself.');
    } catch (err: any) {
      setPreviewResult(err.response?.data?.error || 'Failed to change the switch');
    } finally {
      setPreviewBusy(false);
    }
  };

  const fetchChampion = async () => {
    try {
      const response = await api.get('/api/admin/champion');
      setChampion(response.data);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to fetch the champion picks');
    }
  };

  const handleChampionSwitch = async (enabled: boolean) => {
    setChampionBusy(true);
    setChampionResult(null);
    try {
      const response = await api.put('/api/admin/champion', { enabled });
      setChampion(response.data);
      setChampionResult(enabled ? 'Switched on: players see the champion pick from the opening moment.' : 'Switched off: nobody can pick. Saved picks are kept.');
    } catch (err: any) {
      setChampionResult(err.response?.data?.error || 'Failed to change the switch');
    } finally {
      setChampionBusy(false);
    }
  };

  const handlePreviewTest = async () => {
    setPreviewBusy(true);
    setPreviewResult(null);
    try {
      const response = await api.post('/api/admin/race-preview/test');
      setPreviewResult(`Test of the ${response.data.raceName} preview sent to your own address. Nobody else got it.`);
    } catch (err: any) {
      setPreviewResult(err.response?.data?.error || 'The test mail could not be sent');
    } finally {
      setPreviewBusy(false);
    }
  };

  const fetchNotRacing = async () => {
    try {
      const response = await api.get('/api/admin/driver-exclusions');
      setNotRacing(response.data);
      setNrRound((current) => current || String(response.data.weekends[0]?.round ?? ''));
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to fetch the drivers who are not racing');
    }
  };

  const handleMarkNotRacing = async () => {
    if (!notRacing || !nrRound || !nrDriver) return;
    const driver = notRacing.drivers.find((d) => String(d.id) === nrDriver);
    const weekend = notRacing.weekends.find((w) => String(w.round) === nrRound);
    if (!confirm(`Mark ${driver?.name} as not racing at the ${weekend?.name}?\n\nPlayers who already predicted this driver have that prediction reset and get an email asking them to predict again.`)) {
      return;
    }
    setNrBusy(true);
    setNrResult(null);
    try {
      const response = await api.post('/api/admin/driver-exclusions', {
        round: Number(nrRound),
        driverId: Number(nrDriver),
        replacedByDriverId: nrStandIn ? Number(nrStandIn) : null,
      });
      const { reset, emailed, failed } = response.data;
      setNrResult(
        `${driver?.name} is out of the picker. ${reset} prediction${reset === 1 ? '' : 's'} reset, ${emailed} email${emailed === 1 ? '' : 's'} sent${failed ? `, ${failed} could not be sent` : ''}.`
      );
      setNrDriver('');
      setNrStandIn('');
      fetchNotRacing();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to mark the driver as not racing');
    } finally {
      setNrBusy(false);
    }
  };

  const handleBringBack = async (round: number, driverId: number, name: string) => {
    if (!confirm(`Put ${name} back in the picker? Predictions that were reset stay reset.`)) return;
    try {
      await api.delete(`/api/admin/driver-exclusions/${round}/${driverId}`);
      setNrResult(null);
      fetchNotRacing();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to put the driver back');
    }
  };

  const fetchGroups = async () => {
    try {
      const response = await api.get('/api/admin/groups');
      setAdminGroups(response.data);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to fetch groups');
    }
  };

  const handleToggleGroupStarter = async (target: User) => {
    try {
      await api.put(`/api/admin/users/${target.id}/group-starter`, { enabled: !target.can_start_groups });
      setUsers((prev) => prev.map((u) => (u.id === target.id ? { ...u, can_start_groups: !target.can_start_groups } : u)));
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to update group access');
    }
  };

  const runGroupAction = async (groupId: number, action: () => Promise<unknown>, failure: string) => {
    setGroupBusyId(groupId);
    try {
      await action();
    } catch (err: any) {
      setError(err.response?.data?.error || failure);
    } finally {
      setGroupBusyId(null);
      fetchGroups();
    }
  };

  const handleDeleteGroup = (group: AdminGroup) => {
    if (!confirm(`Delete the group "${group.name}"? Everyone is removed from it. Their points and predictions stay.`)) return;
    runGroupAction(group.id, () => api.delete(`/api/admin/groups/${group.id}`), 'Failed to delete the group');
  };

  const handleRemoveGroupMember = (group: AdminGroup, member: { id: number; nickname: string }) => {
    if (!confirm(`Remove "${member.nickname}" from "${group.name}"?`)) return;
    runGroupAction(group.id, () => api.delete(`/api/admin/groups/${group.id}/members/${member.id}`), 'Failed to remove the member');
  };

  const handleReassignOwner = (group: AdminGroup) => {
    const userId = parseInt(reassignTo[group.id] || '', 10);
    if (!Number.isInteger(userId)) return;
    runGroupAction(group.id, () => api.put(`/api/admin/groups/${group.id}/owner`, { userId }), 'Failed to reassign the owner');
  };

  const handleTogglePitwall = async (target: User) => {
    try {
      await api.put(`/api/admin/users/${target.id}/pitwall-access`, { enabled: !target.pitwall_access });
      setUsers((prev) => prev.map((u) => (u.id === target.id ? { ...u, pitwall_access: !target.pitwall_access } : u)));
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to update Pit Wall access');
    }
  };

  const handleDecideIdea = async (id: number, status: 'approved' | 'declined' | 'handled') => {
    setIdeaBusyId(id);
    try {
      await api.put(`/api/admin/pitwall-ideas/${id}`, { status, adminNote: ideaNotes[id] || '' });
      await fetchPitwallIdeas();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to save the decision');
      fetchPitwallIdeas();
    } finally {
      setIdeaBusyId(null);
    }
  };

  const handleDeleteUser = async (userId: number, nickname: string) => {
    if (!confirm(`Are you sure you want to delete user "${nickname}"? This action cannot be undone.`)) {
      return;
    }

    try {
      await api.delete(`/api/admin/users/${userId}`);

      // Refresh users list
      fetchUsers();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to delete user');
    }
  };

  const handleSetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordModal) return;

    if (newPassword.length < 6) {
      setPasswordMessage('Password must be at least 6 characters');
      setPasswordStatus('error');
      return;
    }

    setPasswordStatus('loading');
    setPasswordMessage(null);

    try {
      await api.post(`/api/admin/users/${passwordModal.userId}/password`, {
        password: newPassword
      });

      setPasswordStatus('success');
      setPasswordMessage(`Password set for ${passwordModal.nickname}`);
      setNewPassword('');

      // Close modal after 2 seconds
      setTimeout(() => {
        setPasswordModal(null);
        setPasswordStatus('idle');
        setPasswordMessage(null);
      }, 2000);
    } catch (err: any) {
      setPasswordStatus('error');
      setPasswordMessage(err.response?.data?.error || 'Failed to set password');
    }
  };

  const handleBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!broadcastSubject.trim() || !broadcastMessage.trim()) {
      setBroadcastResult('Subject and message are required');
      setBroadcastStatus('error');
      return;
    }

    if (!confirm(`Are you sure you want to send this email to ALL ${users.length} users?`)) {
      return;
    }

    setBroadcastStatus('loading');
    setBroadcastResult(null);

    try {
      const response = await api.post('/api/admin/broadcast', {
        subject: broadcastSubject,
        message: broadcastMessage
      });

      setBroadcastStatus('success');
      setBroadcastResult(`Email sent to ${response.data.successCount} user(s)${response.data.failCount > 0 ? `. Failed: ${response.data.failCount}` : ''}`);
      setBroadcastSubject('');
      setBroadcastMessage('');

      // Reset status after 10 seconds
      setTimeout(() => {
        setBroadcastStatus('idle');
        setBroadcastResult(null);
      }, 10000);
    } catch (err: any) {
      setBroadcastStatus('error');
      setBroadcastResult(err.response?.data?.error || 'Failed to send broadcast');
    }
  };

  const handleSendLastRaceResults = async () => {
    if (!confirm(`Send personal prediction results for the last completed race to all players with a prediction?`)) {
      return;
    }

    setRaceResultsStatus('loading');
    setRaceResultsMessage(null);

    try {
      const response = await api.post('/api/admin/send-last-race-results', {});

      setRaceResultsStatus('success');
      setRaceResultsMessage(`Sent to ${response.data.sent} player(s) for "${response.data.raceName}"${response.data.failed > 0 ? `. Failed: ${response.data.failed}` : ''}`);

      setTimeout(() => {
        setRaceResultsStatus('idle');
        setRaceResultsMessage(null);
      }, 15000);
    } catch (err: any) {
      setRaceResultsStatus('error');
      setRaceResultsMessage(err.response?.data?.error || 'Failed to send emails');
    }
  };

  const handleSync = async (type: 'standings' | 'results' | 'drivers' | 'qualifying' | 'calendar') => {
    const resyncRace = type === 'results' && selectedResyncRaceId !== ''
      ? predictionRaces.find(r => r.id === selectedResyncRaceId)
      : undefined;

    const endpoint = type === 'standings'
      ? '/api/admin/cronjobs/sync-driver-standings'
      : type === 'drivers'
      ? `/api/admin/cronjobs/sync-drivers?season=${loadSeason}`
      : type === 'calendar'
      ? `/api/admin/cronjobs/sync-calendar?season=${loadSeason}`
      : type === 'qualifying'
      ? `/api/admin/cronjobs/sync-qualifying${forceResync ? '?force=true' : ''}`
      : resyncRace
      ? `/api/admin/cronjobs/sync-race-results?raceId=${resyncRace.id}`
      : `/api/admin/cronjobs/sync-race-results${forceResync ? '?force=true' : ''}`;

    setSyncStatus(prev => ({ ...prev, [type]: 'loading' }));
    setSyncMessage(type === 'results'
      ? resyncRace
        ? `Recalculating ${resyncRace.race_name}… polling for result…`
        : `Sync started${forceResync ? ' (force mode)' : ''}… polling for result…`
      : type === 'qualifying'
      ? 'Fetching qualifying results from Jolpi…'
      : type === 'calendar'
      ? 'Fetching race calendar…'
      : type === 'drivers'
      ? 'Fetching drivers…'
      : 'Driver standings sync started…');

    let serverMessage: string | undefined;
    try {
      const response = await api.post(endpoint, {});
      serverMessage = response.data?.message;
      if (type === 'qualifying') {
        setSyncStatus(prev => ({ ...prev, qualifying: 'success' }));
        const data = response.data;
        const gridPreview = data.grid?.slice(0, 5).join(' · ') || '';
        setSyncMessage(`✓ ${data.message}${gridPreview ? `\n${gridPreview}${data.grid?.length > 5 ? ` …+${data.grid.length - 5} more` : ''}` : ''}`);
        setTimeout(() => {
          setSyncStatus(prev => ({ ...prev, qualifying: 'idle' }));
          setSyncMessage(null);
        }, 15000);
        return;
      }
    } catch (err: any) {
      setSyncStatus(prev => ({ ...prev, [type]: 'error' }));
      setSyncMessage(err.response?.data?.error || `Failed to start sync`);
      return;
    }

    if (type !== 'results') {
      // Driver standings / drivers / calendar sync: show simple success after a short wait
      setSyncStatus(prev => ({ ...prev, [type]: 'success' }));
      // Drivers and calendar say which source they used, and whether the list is provisional
      setSyncMessage(type === 'drivers'
        ? `${serverMessage ?? 'Driver sync complete — headshots updated.'} Run Sync Standings to refresh points.`
        : type === 'calendar'
        ? serverMessage ?? 'Calendar synced — race dates and qualifying times refreshed.'
        : 'Driver standings sync started — check server logs for completion.');
      setTimeout(() => {
        setSyncStatus(prev => ({ ...prev, [type]: 'idle' }));
        setSyncMessage(null);
      }, type === 'drivers' || type === 'calendar' ? 20000 : 8000);
      return;
    }

    // For race results: poll GET /api/admin/sync-status every 2s until done
    if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);

    pollIntervalRef.current = setInterval(async () => {
      try {
        const statusRes = await api.get('/api/admin/sync-status');
        const job: SyncJobState = statusRes.data.syncRaceResults;

        if (!job.isRunning) {
          clearInterval(pollIntervalRef.current!);
          pollIntervalRef.current = null;

          const isError = job.lastStatus === 'error';
          setSyncStatus(prev => ({ ...prev, results: isError ? 'error' : 'success' }));
          setSyncMessage(job.lastMessage || (isError ? 'Sync failed' : 'Sync complete'));

          // Refresh users to show updated points
          if (!isError) setTimeout(() => fetchUsers(), 500);

          // Reset UI after 30 seconds
          setTimeout(() => {
            setSyncStatus(prev => ({ ...prev, results: 'idle' }));
            setSyncMessage(null);
          }, 30000);
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 2000);
  };

  const handleDiagnosis = async () => {
    setDiagnosisLoading(true);
    setShowDiagnosis(true);
    try {
      const res = await api.get('/api/admin/sync-diagnosis');
      setDiagnosis(res.data);
    } catch (err: any) {
      setDiagnosis(null);
    } finally {
      setDiagnosisLoading(false);
    }
  };

  if (!user?.is_admin) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="card-f1 max-w-md w-full text-center">
          <PageTitle size="md" className="mb-4">
            Not authorized
          </PageTitle>
          <p className="text-white">
            Your account doesn't have Pitlane access.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto">
      <div className="flex justify-between items-center mb-8">
        <PageTitle>
          Admin Panel
        </PageTitle>
      </div>

      {error && (
        <div className="bg-red-900/50 border border-red-500 text-red-200 px-4 py-3 mb-6">
          {error}
        </div>
      )}

      {/* Prediction Status */}
      <div className="card-f1 mb-8">
        <h2 className="text-2xl font-bold mb-2">Who's Predicted?</h2>
        <p className="text-white text-sm mb-4">
          Check which players have already submitted a prediction, to chase down stragglers before lock.
          Opens on the upcoming race; pick another to look back.
        </p>

        <div className="flex flex-col sm:flex-row gap-3 mb-4">
          <select
            value={selectedPredictionRaceId}
            onChange={(e) => {
              const raceId = parseInt(e.target.value);
              setSelectedPredictionRaceId(raceId);
              setPredictionStatus(null);
              setPredictionStatusError(null);
              if (raceId) handleFetchPredictionStatus(raceId);
            }}
            className="flex-1 min-w-0 bg-f1-neutral-800 border border-f1-neutral-700 px-4 py-3 text-white focus:border-f1-yellow-500 focus:outline-none"
          >
            <option value="">Select a race…</option>
            {predictionRaces.map(race => (
              <option key={race.id} value={race.id}>
                Round {race.round}: {race.race_name}{race.race_type === 'sprint' ? ' (Sprint)' : ''}
              </option>
            ))}
          </select>
          <button
            onClick={() => handleFetchPredictionStatus(Number(selectedPredictionRaceId))}
            disabled={!selectedPredictionRaceId || predictionStatusLoading}
            className="btn-f1-secondary text-sm py-2 px-4 flex-shrink-0 disabled:opacity-50"
          >
            Refresh
          </button>
        </div>

        {predictionStatusLoading ? (
          <div className="text-center py-8">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-f1-yellow-500 mx-auto"></div>
          </div>
        ) : predictionStatusError ? (
          <div className="px-4 py-3 bg-red-900/50 border border-red-500 text-red-200">
            {predictionStatusError}
          </div>
        ) : predictionStatus ? (
          <div>
            <p className="text-sm text-white mb-3">
              <span className="text-white font-bold">{predictionStatus.predicted}</span> of{' '}
              <span className="text-white font-bold">{predictionStatus.total}</span> players have predicted{' '}
              {predictionStatus.raceName}.
            </p>
            {/* Desktop table */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-f1-neutral-700">
                    <th className="text-left py-3 px-4">Nickname</th>
                    <th className="text-left py-3 px-4">Email</th>
                    <th className="text-left py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {predictionStatus.users.map(user => (
                    <tr key={user.id} className="border-b border-f1-neutral-800 hover:bg-f1-neutral-800/50">
                      <td className="py-3 px-4 font-medium">{user.nickname}</td>
                      <td className="py-3 px-4 text-white">{user.email}</td>
                      <td className="py-3 px-4">
                        {user.hasPredicted ? (
                          <span className="text-xs bg-green-600/30 text-green-400 px-2 py-1">✓ Predicted</span>
                        ) : (
                          <span className="text-xs bg-red-600/30 text-red-400 px-2 py-1">Not yet</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <div className="sm:hidden space-y-2">
              {predictionStatus.users.map(user => (
                <div key={user.id} className="bg-f1-neutral-800 border border-f1-neutral-700 p-3">
                  <div className="flex justify-between items-start gap-2">
                    <div className="min-w-0">
                      <p className="font-medium truncate">{user.nickname}</p>
                      <p className="text-xs text-white truncate">{user.email}</p>
                    </div>
                    {user.hasPredicted ? (
                      <span className="shrink-0 text-xs bg-green-600/30 text-green-400 px-2 py-1">✓ Predicted</span>
                    ) : (
                      <span className="shrink-0 text-xs bg-red-600/30 text-red-400 px-2 py-1">Not yet</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {/* User management */}
      <div className="card-f1 mb-8">
        <div className="flex justify-between items-center mb-6">
          <h2 className="text-2xl font-bold">User Management</h2>
          <button
            onClick={fetchUsers}
            disabled={loading}
            className="btn-f1-secondary text-sm py-2 px-4"
          >
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>

        {loading && users.length === 0 ? (
          <div className="text-center py-8">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-f1-yellow-500 mx-auto"></div>
            <p className="mt-4 text-white">Loading users...</p>
          </div>
        ) : (
          <>
          {/* Desktop table */}
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-f1-neutral-700">
                  <th className="text-left py-3 px-4">ID</th>
                  <th className="text-left py-3 px-4">Nickname</th>
                  <th className="text-left py-3 px-4">Email</th>
                  <th className="text-left py-3 px-4">Points</th>
                  <th className="text-left py-3 px-4">Created</th>
                  <th className="text-left py-3 px-4">Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr
                    key={user.id}
                    className="border-b border-f1-neutral-800 hover:bg-f1-neutral-800/50"
                  >
                    <td className="py-3 px-4 text-white">{user.id}</td>
                    <td className="py-3 px-4 font-medium">
                      {user.nickname}
                      {user.is_admin && (
                        <span className="ml-2 text-xs bg-yellow-600/30 text-yellow-400 px-2 py-0.5">ADMIN</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-white">{user.email}</td>
                    <td className="py-3 px-4 text-f1-yellow-500 font-bold">
                      {user.total_points}
                    </td>
                    <td className="py-3 px-4 text-white text-sm">
                      {new Date(user.created_at).toLocaleDateString()}
                    </td>
                    <td className="py-3 px-4 space-x-2">
                      <button
                        onClick={() => {
                          setPasswordModal({ userId: user.id, nickname: user.nickname });
                          setNewPassword('');
                          setPasswordStatus('idle');
                          setPasswordMessage(null);
                        }}
                        className="bg-f1-blue hover:brightness-110 text-white px-3 py-1 text-sm transition-colors"
                      >
                        Set Password
                      </button>
                      <button
                        onClick={() => handleToggleGroupStarter(user)}
                        className={`px-3 py-1 text-sm font-bold transition-colors ${
                          user.can_start_groups
                            ? 'bg-f1-yellow-500 text-black hover:brightness-110'
                            : 'bg-f1-blue-dark text-white hover:brightness-125'
                        }`}
                        title="Let this player start groups"
                      >
                        Groups: {user.can_start_groups ? 'ON' : 'OFF'}
                      </button>
                      {!user.is_admin && (
                        <button
                          onClick={() => handleTogglePitwall(user)}
                          className={`px-3 py-1 text-sm font-bold transition-colors ${
                            user.pitwall_access
                              ? 'bg-f1-yellow-500 text-black hover:brightness-110'
                              : 'bg-f1-blue-dark text-white hover:brightness-125'
                          }`}
                          title="Let this player submit ideas on the Pit Wall"
                        >
                          Pit Wall: {user.pitwall_access ? 'ON' : 'OFF'}
                        </button>
                      )}
                      {!user.is_admin && (
                        <button
                          onClick={() => handleDeleteUser(user.id, user.nickname)}
                          className="bg-red-600 hover:bg-f1-yellow-600 hover:text-black text-white px-3 py-1 text-sm transition-colors"
                        >
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {users.length === 0 && !loading && (
              <div className="text-center py-8 text-white">
                No users found
              </div>
            )}
          </div>

          {/* Mobile cards */}
          <div className="sm:hidden space-y-3">
            {users.map((user) => (
              <div key={user.id} className="bg-f1-neutral-800 border border-f1-neutral-700 p-4">
                <div className="flex justify-between items-start mb-2">
                  <div className="min-w-0">
                    <p className="font-medium truncate">
                      {user.nickname}
                      {user.is_admin && (
                        <span className="ml-2 text-xs bg-yellow-600/30 text-yellow-400 px-2 py-0.5">ADMIN</span>
                      )}
                    </p>
                    <p className="text-xs text-white truncate">{user.email}</p>
                  </div>
                  <p className="text-f1-yellow-500 font-bold shrink-0 ml-2">{user.total_points}</p>
                </div>
                <p className="text-xs text-white mb-3">
                  ID {user.id} · Joined {new Date(user.created_at).toLocaleDateString()}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => {
                      setPasswordModal({ userId: user.id, nickname: user.nickname });
                      setNewPassword('');
                      setPasswordStatus('idle');
                      setPasswordMessage(null);
                    }}
                    className="flex-1 bg-f1-blue hover:brightness-110 text-white px-3 py-2 text-sm transition-colors"
                  >
                    Set Password
                  </button>
                  <button
                    onClick={() => handleToggleGroupStarter(user)}
                    className={`flex-1 px-3 py-2 text-sm font-bold transition-colors ${
                      user.can_start_groups ? 'bg-f1-yellow-500 text-black' : 'bg-f1-blue-dark text-white'
                    }`}
                  >
                    Groups: {user.can_start_groups ? 'ON' : 'OFF'}
                  </button>
                  {!user.is_admin && (
                    <button
                      onClick={() => handleTogglePitwall(user)}
                      className={`flex-1 px-3 py-2 text-sm font-bold transition-colors ${
                        user.pitwall_access ? 'bg-f1-yellow-500 text-black' : 'bg-f1-blue-dark text-white'
                      }`}
                    >
                      Pit Wall: {user.pitwall_access ? 'ON' : 'OFF'}
                    </button>
                  )}
                  {!user.is_admin && (
                    <button
                      onClick={() => handleDeleteUser(user.id, user.nickname)}
                      className="flex-1 bg-red-600 hover:bg-f1-yellow-600 hover:text-black text-white px-3 py-2 text-sm transition-colors"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
            ))}

            {users.length === 0 && !loading && (
              <div className="text-center py-8 text-white">
                No users found
              </div>
            )}
          </div>
          </>
        )}

        <div className="mt-6 text-sm text-white">
          Total users: <span className="text-white font-bold">{users.length}</span>
        </div>
      </div>

      {/* Admin Actions */}
      <div className="card-f1 mb-8">
        <h2 className="text-2xl font-bold mb-6">Admin Actions</h2>

        <div className="flex flex-wrap items-center gap-3 mb-4 text-sm text-white">
          <label htmlFor="load-season">Season for Sync Drivers and Sync Race Calendar</label>
          <select
            id="load-season"
            value={loadSeason}
            onChange={(e) => setLoadSeason(e.target.value)}
            className="w-24 bg-f1-neutral-800 border border-f1-neutral-700 px-3 py-2 text-white focus:border-f1-yellow-500 focus:outline-none"
          >
            {loadableSeasons.map((year) => (
              <option key={year} value={year}>{year}</option>
            ))}
          </select>
        </div>

        {syncMessage && (
          <div className={`mb-4 px-4 py-3 whitespace-pre-line text-sm ${
            syncStatus.standings === 'error' || syncStatus.results === 'error'
              ? 'bg-red-900/50 border border-red-500 text-red-200'
              : syncStatus.results === 'loading' || syncStatus.standings === 'loading'
              ? 'bg-f1-blue-dark/50 border border-f1-blue text-white'
              : 'bg-green-900/50 border border-green-500 text-green-200'
          }`}>
            {syncStatus.results === 'loading' && (
              <span className="inline-flex items-center gap-2 mb-1">
                <span className="animate-spin h-3 w-3 border-2 border-f1-blue border-t-transparent rounded-full"></span>
                <span className="font-medium">Running sync…</span>
              </span>
            )}
            {syncMessage}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
          {/* Sync Drivers & Headshots */}
          <div className="bg-f1-neutral-800 p-5">
            <h3 className="font-bold text-purple-400 mb-2">Sync Drivers & Headshots</h3>
            <p className="text-sm text-white mb-4">
              Load the drivers of the chosen season from OpenF1, with their headshots. OpenF1 has no entry list for a season until its first session has run: before that the previous season's drivers are carried over as a provisional roster, so run this again after the first practice.
            </p>
            <button
              onClick={() => handleSync('drivers')}
              disabled={syncStatus.drivers === 'loading' || syncStatus.results === 'loading'}
              className={`w-full py-3 px-4 font-semibold text-base transition-colors ${
                syncStatus.drivers === 'loading'
                  ? 'bg-gray-600 cursor-not-allowed text-gray-400'
                  : syncStatus.drivers === 'success'
                  ? 'bg-green-600 text-white'
                  : 'bg-purple-600 hover:bg-purple-700 text-white'
              }`}
            >
              {syncStatus.drivers === 'loading' ? (
                <span className="inline-flex items-center gap-2">
                  <span className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full"></span>
                  Syncing...
                </span>
              ) : syncStatus.drivers === 'success' ? (
                'Done!'
              ) : (
                'Sync Drivers & Headshots'
              )}
            </button>
          </div>

          {/* Sync Race Calendar */}
          <div className="bg-f1-neutral-800 p-5">
            <h3 className="font-bold text-f1-yellow-400 mb-2">Sync Race Calendar</h3>
            <p className="text-sm text-white mb-4">
              Re-fetch race dates and qualifying times from Jolpi. Run this whenever F1 changes a race weekend's schedule — dates don't refresh on their own otherwise. For a season Jolpi has not published yet, OpenF1's calendar is loaded instead; run it again once Jolpi has the season.
            </p>
            <button
              onClick={() => handleSync('calendar')}
              disabled={syncStatus.calendar === 'loading' || syncStatus.results === 'loading'}
              className={`w-full py-3 px-4 font-semibold text-base transition-colors ${
                syncStatus.calendar === 'loading'
                  ? 'bg-gray-600 cursor-not-allowed text-gray-400'
                  : syncStatus.calendar === 'success'
                  ? 'bg-green-600 text-white'
                  : 'bg-f1-yellow-500 hover:bg-f1-yellow-400 text-black'
              }`}
            >
              {syncStatus.calendar === 'loading' ? (
                <span className="inline-flex items-center gap-2">
                  <span className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full"></span>
                  Syncing...
                </span>
              ) : syncStatus.calendar === 'success' ? (
                'Done!'
              ) : (
                'Sync Calendar'
              )}
            </button>
          </div>

          {/* Sync Driver Standings */}
          <div className="bg-f1-neutral-800 p-5">
            <h3 className="font-bold text-f1-blue mb-2">Sync Driver Standings</h3>
            <p className="text-sm text-white mb-4">
              Fetch latest F1 championship standings from Jolpi API and update driver points.
            </p>
            <button
              onClick={() => handleSync('standings')}
              disabled={syncStatus.standings === 'loading' || syncStatus.results === 'loading'}
              className={`w-full py-3 px-4 font-semibold text-base transition-colors ${
                syncStatus.standings === 'loading'
                  ? 'bg-gray-600 cursor-not-allowed text-gray-400'
                  : syncStatus.standings === 'success'
                  ? 'bg-green-600 text-white'
                  : 'bg-f1-blue hover:brightness-110 text-white'
              }`}
            >
              {syncStatus.standings === 'loading' ? (
                <span className="inline-flex items-center gap-2">
                  <span className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full"></span>
                  Syncing...
                </span>
              ) : syncStatus.standings === 'success' ? (
                'Started!'
              ) : (
                'Sync Standings'
              )}
            </button>
          </div>

          {/* Sync Qualifying Results */}
          <div className="bg-f1-neutral-800 p-5 border border-yellow-500/30">
            <h3 className="font-bold text-yellow-400 mb-2 flex items-center gap-2"><CheckeredFlagIcon className="w-5 h-5" />Sync Qualifying Results</h3>
            <p className="text-sm text-white mb-4">
              Manually fetch the latest qualifying grid from Jolpi. Use this right after qualifying ends — bypasses the 2-hour cron delay and clears cache.
            </p>

            <label className="flex items-center gap-2 text-sm text-white mb-4 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={forceResync}
                onChange={e => setForceResync(e.target.checked)}
                className="w-4 h-4 accent-orange-500"
              />
              <span>
                <span className="text-f1-yellow-400 font-medium">Force re-sync</span>
                <span className="text-xs ml-1">(overwrite existing qualifying results)</span>
              </span>
            </label>

            <button
              onClick={() => handleSync('qualifying')}
              disabled={syncStatus.qualifying === 'loading' || syncStatus.results === 'loading'}
              className={`w-full py-3 px-4 font-semibold text-base transition-colors ${
                syncStatus.qualifying === 'loading'
                  ? 'bg-gray-600 cursor-not-allowed text-gray-400'
                  : syncStatus.qualifying === 'success'
                  ? 'bg-green-600 text-white'
                  : forceResync
                  ? 'bg-f1-yellow-500 hover:bg-f1-yellow-500 text-black'
                  : 'bg-yellow-500 hover:bg-yellow-400 text-black'
              }`}
            >
              {syncStatus.qualifying === 'loading' ? (
                <span className="inline-flex items-center justify-center gap-2">
                  <span className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full"></span>
                  Fetching qualifying…
                </span>
              ) : syncStatus.qualifying === 'success' ? (
                '✓ Done'
              ) : (
                forceResync ? 'Force Re-sync Qualifying' : 'Sync Qualifying Results'
              )}
            </button>
          </div>

          {/* Sync Race Results */}
          <div className="bg-f1-neutral-800 p-5">
            <h3 className="font-bold text-f1-yellow-500 mb-2">Sync Race Results & Calculate Points</h3>
            <p className="text-sm text-white mb-3">
              Fetch race &amp; sprint results from Jolpi API, update race statuses, and recalculate prediction points for all users.
            </p>

            {/* Single-race recalculate picker */}
            <label className="block text-xs text-white mb-1">
              Recalculate a single race (e.g. after a post-race result correction)
            </label>
            <select
              value={selectedResyncRaceId}
              onChange={e => setSelectedResyncRaceId(e.target.value ? parseInt(e.target.value) : '')}
              className="w-full bg-f1-neutral-900 border border-f1-neutral-700 px-3 py-2 text-sm text-white focus:border-f1-yellow-500 focus:outline-none mb-3"
            >
              <option value="">Whole season (default)</option>
              {predictionRaces.map(race => (
                <option key={race.id} value={race.id}>
                  Round {race.round}: {race.race_name}{race.race_type === 'sprint' ? ' (Sprint)' : ''}
                </option>
              ))}
            </select>

            {/* Force re-sync toggle — not needed when a specific race is picked above */}
            <label className={`flex items-center gap-2 text-sm mb-3 select-none ${
              selectedResyncRaceId !== '' ? 'text-white/40 cursor-not-allowed' : 'text-white cursor-pointer'
            }`}>
              <input
                type="checkbox"
                checked={forceResync}
                disabled={selectedResyncRaceId !== ''}
                onChange={e => setForceResync(e.target.checked)}
                className="w-4 h-4 accent-orange-500"
              />
              <span>
                <span className="text-f1-yellow-400 font-medium">Force re-sync</span>
                <span className="text-xs ml-1">
                  {selectedResyncRaceId !== ''
                    ? '(not needed — picking a race above always recalculates it)'
                    : '(re-calculates points for races already synced)'}
                </span>
              </span>
            </label>

            <button
              onClick={() => handleSync('results')}
              disabled={syncStatus.results === 'loading'}
              className={`w-full py-3 px-4 font-semibold text-base transition-colors ${
                syncStatus.results === 'loading'
                  ? 'bg-gray-600 cursor-not-allowed text-gray-400'
                  : syncStatus.results === 'success'
                  ? 'bg-green-600 text-white'
                  : forceResync
                  ? 'bg-f1-yellow-500 hover:bg-f1-yellow-400 text-black'
                  : 'bg-f1-yellow-500 hover:bg-f1-yellow-600 text-black'
              }`}
            >
              {syncStatus.results === 'loading' ? (
                <span className="inline-flex items-center gap-2">
                  <span className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full"></span>
                  Syncing… (polling for result)
                </span>
              ) : syncStatus.results === 'success' ? (
                'Done!'
              ) : selectedResyncRaceId !== '' ? (
                `Recalculate ${predictionRaces.find(r => r.id === selectedResyncRaceId)?.race_name ?? 'race'}`
              ) : (
                forceResync ? 'Force Re-sync All Races' : 'Sync Results & Calculate Points'
              )}
            </button>

            {/* Diagnosis button */}
            <button
              onClick={handleDiagnosis}
              disabled={diagnosisLoading}
              className="w-full mt-2 py-1.5 px-4 text-sm font-medium bg-f1-neutral-700 hover:bg-f1-neutral-600 text-white transition-colors"
            >
              {diagnosisLoading ? 'Running diagnosis…' : 'Run Sync Diagnosis'}
            </button>
          </div>
        </div>

        {/* Diagnosis panel */}
        {showDiagnosis && (
          <div className="mt-4 bg-f1-neutral-900 border border-f1-neutral-700 p-5">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold text-yellow-400">Sync Diagnosis</h3>
              <button onClick={() => setShowDiagnosis(false)} className="text-white hover:text-white text-sm">✕ Close</button>
            </div>

            {diagnosisLoading ? (
              <div className="text-white text-sm animate-pulse">Querying DB and Jolpi API…</div>
            ) : diagnosis ? (
              <div className="space-y-4 text-sm">
                {/* Pending races */}
                <div>
                  <p className="font-medium text-white mb-2">
                    Races needing sync: <span className={diagnosis.pendingSync.length > 0 ? 'text-yellow-400' : 'text-green-400'}>{diagnosis.pendingSync.length}</span>
                  </p>
                  {diagnosis.pendingSync.length > 0 ? (
                    <ul className="space-y-1 text-white font-mono text-xs">
                      {diagnosis.pendingSync.map(r => (
                        <li key={`${r.id}`}>• Round {r.round}: {r.race_name} ({r.race_type}) — DB status: {r.status}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-green-400 text-xs">All past races already have results. Use Force Re-sync to recalculate points.</p>
                  )}
                </div>

                {/* API tests */}
                {diagnosis.apiTests.length > 0 && (
                  <div>
                    <p className="font-medium text-white mb-2">Jolpi API test (first 3 pending):</p>
                    <ul className="space-y-1 font-mono text-xs">
                      {diagnosis.apiTests.map((t, i) => (
                        <li key={i} className={t.status === 'available' ? 'text-green-400' : t.status === 'error' ? 'text-red-400' : 'text-yellow-400'}>
                          • {t.race} ({t.type}): {t.status === 'available' ? `✓ ${t.apiReturned} results` : t.status === 'no_data' ? 'no data yet' : `✗ ${t.error}`}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Synced races summary */}
                <div>
                  <p className="font-medium text-white mb-2">Past races in DB ({diagnosis.syncedRaces.length} total):</p>

                  {/* Desktop table */}
                  <div className="hidden sm:block overflow-x-auto">
                    <table className="text-xs w-full">
                      <thead>
                        <tr className="border-b border-f1-neutral-700 text-white">
                          <th className="text-left py-1 pr-3">Round</th>
                          <th className="text-left py-1 pr-3">Race</th>
                          <th className="text-left py-1 pr-3">Type</th>
                          <th className="text-left py-1 pr-3">DB Status</th>
                          <th className="text-left py-1">Results</th>
                        </tr>
                      </thead>
                      <tbody>
                        {diagnosis.syncedRaces.map(r => {
                          const count = r.race_type === 'sprint' ? r.sprint_result_count : r.main_result_count;
                          return (
                            <tr key={r.id} className="border-b border-f1-neutral-800 text-white">
                              <td className="py-1 pr-3">{r.round}</td>
                              <td className="py-1 pr-3">{r.race_name}</td>
                              <td className={`py-1 pr-3 ${r.race_type === 'sprint' ? 'text-f1-yellow-400' : 'text-f1-blue'}`}>{r.race_type}</td>
                              <td className={`py-1 pr-3 ${r.status === 'completed' ? 'text-green-400' : r.status === 'provisional' ? 'text-yellow-400' : 'text-white'}`}>{r.status}</td>
                              <td className={`py-1 ${count > 0 ? 'text-green-400' : 'text-red-400'}`}>{count} rows</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile cards */}
                  <div className="sm:hidden space-y-2">
                    {diagnosis.syncedRaces.map(r => {
                      const count = r.race_type === 'sprint' ? r.sprint_result_count : r.main_result_count;
                      return (
                        <div key={r.id} className="bg-f1-neutral-800 border border-f1-neutral-700 p-3 text-xs">
                          <div className="flex justify-between items-center mb-1">
                            <span className="font-medium text-white">Round {r.round}: {r.race_name}</span>
                            <span className={r.race_type === 'sprint' ? 'text-f1-yellow-400' : 'text-f1-blue'}>{r.race_type}</span>
                          </div>
                          <div className="flex justify-between text-white">
                            <span className={r.status === 'completed' ? 'text-green-400' : r.status === 'provisional' ? 'text-yellow-400' : 'text-white'}>{r.status}</span>
                            <span className={count > 0 ? 'text-green-400' : 'text-red-400'}>{count} rows</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Cache stats */}
                <div className="text-xs text-white">
                  Cache entries: {diagnosis.cacheStats.size} — {diagnosis.cacheStats.keys.join(', ') || 'empty'}
                </div>
              </div>
            ) : (
              <p className="text-red-400 text-sm">Diagnosis failed.</p>
            )}
          </div>
        )}
      </div>

      <ResultsCheckPanel />

      {/* Send Last Race Results */}
      <div className="card-f1 mb-8">
        <h2 className="text-2xl font-bold mb-2">Send Race Prediction Results</h2>
        <p className="text-white text-sm mb-4">
          Send each player a personalised email showing their predictions vs. the actual result for the most recently completed race.
        </p>

        {raceResultsMessage && (
          <div className={`mb-4 px-4 py-3 ${
            raceResultsStatus === 'success'
              ? 'bg-green-900/50 border border-green-500 text-green-200'
              : 'bg-red-900/50 border border-red-500 text-red-200'
          }`}>
            {raceResultsMessage}
          </div>
        )}

        <button
          onClick={handleSendLastRaceResults}
          disabled={raceResultsStatus === 'loading'}
          className={`py-3 px-6 font-medium transition-colors ${
            raceResultsStatus === 'loading'
              ? 'bg-gray-600 cursor-not-allowed text-gray-400'
              : raceResultsStatus === 'success'
              ? 'bg-green-600 text-white'
              : 'bg-f1-yellow-500 hover:bg-f1-yellow-600 text-black'
          }`}
        >
          {raceResultsStatus === 'loading' ? (
            <span className="inline-flex items-center gap-2">
              <span className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full"></span>
              Sending…
            </span>
          ) : raceResultsStatus === 'success' ? (
            'Emails Sent!'
          ) : (
            'Send Last Race Results to All Players'
          )}
        </button>
      </div>

      {/* Broadcast Email */}
      <div className="card-f1 mb-8">
        <h2 className="text-2xl font-bold mb-6">Broadcast Email</h2>
        <p className="text-white text-sm mb-4">
          Send an email message to all registered users ({users.length} users).
        </p>

        {broadcastResult && (
          <div className={`mb-4 px-4 py-3 ${
            broadcastStatus === 'success'
              ? 'bg-green-900/50 border border-green-500 text-green-200'
              : 'bg-red-900/50 border border-red-500 text-red-200'
          }`}>
            {broadcastResult}
          </div>
        )}

        <form onSubmit={handleBroadcast} className="space-y-4">
          <div>
            <label className="block text-sm font-medium mb-2">Subject</label>
            <input
              type="text"
              value={broadcastSubject}
              onChange={(e) => setBroadcastSubject(e.target.value)}
              placeholder="e.g., Season Update, New Feature Announcement"
              className="input-f1 w-full"
              maxLength={100}
              required
            />
            <p className="text-xs text-white mt-1">
              Will be prefixed with "Poule Position - "
            </p>
          </div>

          <div>
            <label className="block text-sm font-medium mb-2">Message</label>
            <textarea
              value={broadcastMessage}
              onChange={(e) => setBroadcastMessage(e.target.value)}
              placeholder="Write your message here. This will be sent to all users..."
              className="input-f1 w-full h-40 resize-y"
              maxLength={5000}
              required
            />
            <p className="text-xs text-white mt-1">
              {broadcastMessage.length}/5000 characters
            </p>
          </div>

          <button
            type="submit"
            disabled={broadcastStatus === 'loading' || !broadcastSubject.trim() || !broadcastMessage.trim()}
            className={`w-full py-3 px-4 font-medium transition-colors ${
              broadcastStatus === 'loading'
                ? 'bg-gray-600 cursor-not-allowed text-gray-400'
                : broadcastStatus === 'success'
                ? 'bg-green-600 text-white'
                : 'bg-purple-600 hover:bg-purple-700 text-white'
            }`}
          >
            {broadcastStatus === 'loading' ? (
              <span className="inline-flex items-center justify-center gap-2">
                <span className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full"></span>
                Sending to {users.length} users...
              </span>
            ) : broadcastStatus === 'success' ? (
              'Email Sent!'
            ) : (
              `Send Email to All Users (${users.length})`
            )}
          </button>
        </form>
      </div>

      {/* Pit Wall ideas submitted by players */}
      <div className="card-f1 mb-8">
        <div className="flex justify-between items-center mb-6">
          <div>
            <h2 className="text-2xl font-bold">Pit Wall Ideas</h2>
            <p className="text-xs text-white/60 mt-1">
              Ideas and messages from players with Pit Wall access. Every one is emailed to you when it arrives. Approving
              an idea emails it to you again; marking a message handled shows your note to the player.
            </p>
          </div>
          <button onClick={fetchPitwallIdeas} className="btn-f1-secondary text-sm py-2 px-4">
            Refresh
          </button>
        </div>

        {pitwallIdeas.length === 0 ? (
          <p className="text-center text-white py-6">No ideas submitted yet</p>
        ) : (
          <div>
            {pitwallIdeas.map((idea, i) => (
              <div key={idea.id} className="flex items-stretch">
                <span className="w-12 shrink-0 flex items-center justify-center bg-f1-yellow-500 text-black font-f1-badge font-bold text-lg">
                  {idea.status === 'approved' || idea.status === 'handled' ? '\u2713' : idea.status === 'declined' ? '\u2715' : pitwallIdeas.filter((x) => x.status === 'pending').indexOf(idea) + 1}
                </span>
                <div className={`flex-1 min-w-0 px-4 py-3 text-white ${i % 2 === 0 ? 'bg-f1-blue' : 'bg-f1-blue-dark'}`}>
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="min-w-0">
                      {/* A message is just its text: its title is only the first line of it, so it is not repeated here */}
                      {idea.kind !== 'message' && (
                        <p className="font-f1 font-bold uppercase tracking-wide text-lg leading-tight break-words">{idea.title}</p>
                      )}
                      <p className="text-[11px] text-white/70 uppercase tracking-wide">
                        {idea.nickname} &middot; {idea.kind} &middot; {new Date(idea.created_at).toLocaleDateString()}
                      </p>
                    </div>
                    <span
                      className={`text-[11px] px-2 py-0.5 font-bold uppercase tracking-wider flex-shrink-0 ${
                        idea.status === 'pending'
                          ? 'bg-f1-yellow-500 text-black'
                          : idea.status === 'approved' || idea.status === 'handled'
                          ? 'bg-white text-f1-blue-dark'
                          : 'bg-black/30 text-white/70'
                      }`}
                    >
                      {idea.status}
                    </span>
                  </div>
                  {(idea.kind === 'message' ? idea.description || idea.title : idea.description) && (
                    <p className="text-sm text-white/90 mt-2 whitespace-pre-wrap break-words">
                      {idea.kind === 'message' ? idea.description || idea.title : idea.description}
                    </p>
                  )}
                  {idea.status !== 'pending' && idea.admin_note && (
                    <p className="text-xs text-white/70 mt-2 italic">Note: {idea.admin_note}</p>
                  )}
                  {idea.status === 'pending' && (
                    <div className="mt-3 flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={ideaNotes[idea.id] || ''}
                        onChange={(e) => setIdeaNotes((prev) => ({ ...prev, [idea.id]: e.target.value }))}
                        placeholder={idea.kind === 'message' ? 'Note to the player' : 'Optional note'}
                        maxLength={1000}
                        className="flex-1 bg-f1-neutral-900 border border-f1-neutral-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-f1-yellow-500"
                      />
                      {idea.kind === 'message' ? (
                        <button
                          onClick={() => handleDecideIdea(idea.id, 'handled')}
                          disabled={ideaBusyId === idea.id}
                          className="bg-f1-yellow-500 text-black font-bold px-4 py-2 text-sm hover:brightness-110 disabled:opacity-50"
                        >
                          Mark handled
                        </button>
                      ) : (
                        <>
                          <button
                            onClick={() => handleDecideIdea(idea.id, 'approved')}
                            disabled={ideaBusyId === idea.id}
                            className="bg-f1-yellow-500 text-black font-bold px-4 py-2 text-sm hover:brightness-110 disabled:opacity-50"
                          >
                            Approve
                          </button>
                          <button
                            onClick={() => handleDecideIdea(idea.id, 'declined')}
                            disabled={ideaBusyId === idea.id}
                            className="bg-black/30 text-white font-bold px-4 py-2 text-sm hover:bg-black/50 disabled:opacity-50"
                          >
                            Decline
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Weekend flags: FIA documents that probably change predictions */}
      <div className="card-f1 mb-8">
        <div className="flex flex-col sm:flex-row sm:justify-between items-start gap-3 mb-4">
          <div>
            <h2 className="text-2xl font-bold">Race weekend flags</h2>
            <p className="text-xs text-white/60 mt-1">
              Reads the FIA decision documents every 10 minutes from 6 days before a race until 7 days after it, and
              emails you what probably changes predictions: driver changes, grid drops, pit-lane starts, disqualifications.
              Check now works at any time. Players are not told.
            </p>
          </div>
          <button onClick={handleCheckFlags} disabled={flagsBusy} className="btn-f1-secondary text-sm py-2 px-4 flex-shrink-0 disabled:opacity-50">
            {flagsBusy ? 'Checking...' : 'Check now'}
          </button>
        </div>

        {flags && (
          <div className="mb-4 space-y-2">
            <p className="text-sm text-white">
              {flags.window
                ? `Watching the ${flags.window.raceName} weekend, until ${new Date(flags.window.end).toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.`
                : 'Not watching on its own right now. Check now still reads the latest FIA papers.'}
            </p>
            {flags.lastCheck && (
              <p className={`text-sm px-3 py-2 ${flags.lastCheck.ok ? 'text-white/80' : 'bg-red-900/40 border border-red-500 text-red-300'}`}>
                {flags.lastCheck.ok
                  ? `Last check ${new Date(flags.lastCheck.ranAt).toLocaleTimeString('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' })}: ${flags.lastCheck.found} documents listed.`
                  : `The last check failed (${new Date(flags.lastCheck.ranAt).toLocaleTimeString('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' })}): ${flags.lastCheck.error ?? 'unknown error'}`}
              </p>
            )}
          </div>
        )}

        {flagsResult && <div className="mb-4 px-4 py-3 bg-f1-blue-dark text-white text-sm" role="status">{flagsResult}</div>}

        {flags && flags.documents.length === 0 ? (
          <p className="text-center text-white py-6">Nothing seen yet</p>
        ) : (
          <div className="max-h-[28rem] overflow-y-auto">
            {flags?.documents.map((d, i) => {
              const isFlag = d.severity === 'flag';
              return (
                <div key={d.id} className={`flex items-stretch ${i % 2 === 0 ? 'bg-f1-blue' : 'bg-f1-blue-dark'} ${isFlag ? '' : 'opacity-70'}`}>
                  <span className={`w-14 shrink-0 flex items-center justify-center text-[11px] font-bold uppercase tracking-wider ${isFlag ? 'bg-f1-yellow-500 text-black' : 'bg-black/30 text-white/70'}`}>
                    {isFlag ? 'Flag' : d.status === 'skipped' ? 'Skipped' : d.status === 'failed' ? 'Retry' : 'Seen'}
                  </span>
                  <div className="flex-1 min-w-0 px-4 py-2 text-white">
                    <p className={`leading-tight break-words ${isFlag ? 'font-f1 font-bold uppercase tracking-wide' : 'text-sm'}`}>
                      {d.summary || d.title}
                    </p>
                    <p className="text-[11px] text-white/70 uppercase tracking-wide break-words">
                      {d.summary ? `${d.title} \u00b7 ` : ''}
                      {new Date(d.publishedAt).toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      {isFlag ? (d.emailed ? ' \u00b7 emailed' : ' \u00b7 not emailed yet') : ''}
                      {d.source === 'fia' && (
                        <>
                          {' \u00b7 '}
                          <a href={d.url} target="_blank" rel="noopener noreferrer" className="underline hover:text-f1-yellow-400">document</a>
                        </>
                      )}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Race weekend preview: the Thursday mail with schedule, missing predictions and circuit */}
      <div className="card-f1 mb-8">
        <div className="flex flex-col sm:flex-row sm:justify-between items-start gap-3 mb-4">
          <div>
            <h2 className="text-2xl font-bold">Race weekend preview</h2>
            <p className="text-xs text-white/60 mt-1">
              On Thursdays, from 08:00 UTC, every player who has not unsubscribed gets one mail for the race that starts
              within 4 days: the schedule in Dutch time, which of their predictions are still missing, and the circuit
              with its layout and lap length in km and miles. Everyone gets it once per weekend; a run that stops half
              way is continued by the next hourly run. Switch it on when the test mail looks right.
            </p>
          </div>
          <div className="flex gap-2 flex-shrink-0">
            <button onClick={handlePreviewTest} disabled={previewBusy || !racePreview?.weekend} className="btn-f1-secondary text-sm py-2 px-4 disabled:opacity-50">
              Send me a test
            </button>
            <button
              onClick={() => handlePreviewSwitch(!racePreview?.autoOn)}
              disabled={previewBusy || !racePreview}
              className="btn-f1-secondary text-sm py-2 px-4 disabled:opacity-50"
            >
              {racePreview?.autoOn ? 'Switch off' : 'Switch on'}
            </button>
          </div>
        </div>

        {racePreview && (
          <div className="space-y-2">
            <div className="flex items-stretch bg-f1-blue">
              <span className={`w-20 shrink-0 flex items-center justify-center text-[11px] font-bold uppercase tracking-wider ${racePreview.autoOn ? 'bg-f1-blue-dark text-white' : 'bg-f1-yellow-500 text-black'}`}>
                {racePreview.autoOn ? 'On' : 'Off'}
              </span>
              <p className="flex-1 min-w-0 px-4 py-2 text-sm text-white">
                {racePreview.autoOn
                  ? 'The Thursday job sends the preview by itself.'
                  : 'The Thursday job does nothing until you switch it on.'}
              </p>
            </div>
            <div className="flex items-stretch bg-f1-blue-dark">
              <span className="w-20 shrink-0 flex items-center justify-center text-[11px] font-bold uppercase tracking-wider bg-black/30 text-white/70">Due</span>
              <p className="flex-1 min-w-0 px-4 py-2 text-sm text-white">
                {racePreview.problem
                  ? `Could not work out the weekend: ${racePreview.problem}`
                  : racePreview.weekend
                  ? `${racePreview.weekend.raceName}${racePreview.weekend.sprint ? ' (sprint weekend)' : ''}, lights out ${new Date(racePreview.weekend.raceStart).toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}. ${racePreview.waiting} player${racePreview.waiting === 1 ? '' : 's'} waiting, ${racePreview.alreadySent} already had it.`
                  : 'No race starts within the next 4 days.'}
              </p>
            </div>
          </div>
        )}

        {previewResult && <div className="mt-4 px-4 py-3 bg-f1-blue-dark text-white text-sm" role="status">{previewResult}</div>}
      </div>

      {/* Champion picks: the season's switch, its window and who has not picked. Never what was picked. */}
      <div className="card-f1 mb-8">
        <div className="flex flex-col sm:flex-row sm:justify-between items-start gap-3 mb-4">
          <div>
            <h2 className="text-2xl font-bold">Champion picks{champion?.season ? ` ${champion.season}` : ''}</h2>
            <p className="text-xs text-white/60 mt-1">
              Before the first race every player names the drivers' champion (100 points) and the constructors' champion
              (50 points). Open from 3 days before the first Grand Prix until the first predictions of that weekend lock.
              Players see nothing until you switch it on, and picks stay hidden until the deadline, also from you.
            </p>
          </div>
          <button
            onClick={() => handleChampionSwitch(!champion?.on)}
            disabled={championBusy || !champion || (!champion.on && !champion.hasTeamList)}
            className="btn-f1-secondary text-sm py-2 px-4 flex-shrink-0 disabled:opacity-50"
          >
            {champion?.on ? 'Switch off' : 'Switch on'}
          </button>
        </div>

        {champion && (
          <div className="space-y-2">
            <div className="flex items-stretch bg-f1-blue">
              <span className={`w-20 shrink-0 flex items-center justify-center text-[11px] font-bold uppercase tracking-wider ${champion.on ? 'bg-f1-blue-dark text-white' : 'bg-f1-yellow-500 text-black'}`}>
                {champion.on ? 'On' : 'Off'}
              </span>
              <p className="flex-1 min-w-0 px-4 py-2 text-sm text-white">
                {!champion.hasTeamList
                  ? `No team list for ${champion.season} yet: add it to backend/src/data/championTeams.ts first.`
                  : champion.opensAt && champion.closesAt
                  ? `Opens ${dutchMoment(champion.opensAt)}, closes ${dutchMoment(champion.closesAt)} (Dutch time).`
                  : `The first Grand Prix of ${champion.season} is not in the calendar yet.`}
              </p>
            </div>
            <div className="flex items-stretch bg-f1-blue-dark">
              <span className="w-20 shrink-0 flex items-center justify-center text-[11px] font-bold uppercase tracking-wider bg-black/30 text-white/70">Picks</span>
              <p className="flex-1 min-w-0 px-4 py-2 text-sm text-white break-words">
                {champion.picked} picked.{champion.missing.length > 0 ? ` Missing: ${champion.missing.join(', ')}` : ' Nobody is missing.'}
              </p>
            </div>
          </div>
        )}

        {championResult && <div className="mt-4 px-4 py-3 bg-f1-blue-dark text-white text-sm" role="status">{championResult}</div>}
      </div>

      {/* Drivers who are not racing a weekend: out of the picker, their predictions reset */}
      <div className="card-f1 mb-8">
        <div className="mb-6">
          <h2 className="text-2xl font-bold">Drivers not racing</h2>
          <p className="text-xs text-white/60 mt-1">
            A driver who sits a weekend out (illness, a stand-in drives) disappears from the prediction picker for the
            sprint and the main race. Predictions that already use them are reset and those players get an email asking
            them to predict again.
          </p>
        </div>

        {notRacing && notRacing.weekends.length === 0 ? (
          <p className="text-center text-white py-6">No upcoming race weekend</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 mb-4">
            <div>
              <label htmlFor="nr-round" className="block text-xs uppercase tracking-wide text-white/80 mb-1">Weekend</label>
              <select id="nr-round" value={nrRound} onChange={(e) => setNrRound(e.target.value)} className="input-f1 w-full py-2 text-sm">
                {notRacing?.weekends.map((w) => (
                  <option key={w.round} value={w.round}>Round {w.round} · {w.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="nr-driver" className="block text-xs uppercase tracking-wide text-white/80 mb-1">Not racing</label>
              <select id="nr-driver" value={nrDriver} onChange={(e) => setNrDriver(e.target.value)} className="input-f1 w-full py-2 text-sm">
                <option value="">Choose a driver</option>
                {notRacing?.drivers.map((d) => (
                  <option key={d.id} value={d.id}>{d.name} (#{d.driverNumber})</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="nr-standin" className="block text-xs uppercase tracking-wide text-white/80 mb-1">Stand-in (optional, named in the email)</label>
              <select id="nr-standin" value={nrStandIn} onChange={(e) => setNrStandIn(e.target.value)} className="input-f1 w-full py-2 text-sm">
                <option value="">No stand-in</option>
                {notRacing?.drivers.filter((d) => String(d.id) !== nrDriver).map((d) => (
                  <option key={d.id} value={d.id}>{d.name} (#{d.driverNumber})</option>
                ))}
              </select>
            </div>
            <div className="flex items-end">
              <button
                onClick={handleMarkNotRacing}
                disabled={nrBusy || !nrRound || !nrDriver}
                className="btn-f1-primary w-full disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {nrBusy ? 'Working...' : 'Mark as not racing'}
              </button>
            </div>
          </div>
        )}

        {nrResult && (
          <div className="mb-4 px-4 py-3 bg-f1-blue-dark text-white text-sm" role="status">{nrResult}</div>
        )}

        {notRacing && notRacing.exclusions.length > 0 && (
          <div>
            {notRacing.exclusions.map((e, i) => (
              <div
                key={`${e.round}-${e.driverId}`}
                className={`px-4 py-3 text-white flex items-center justify-between gap-3 flex-wrap ${i % 2 === 0 ? 'bg-f1-blue' : 'bg-f1-blue-dark'}`}
              >
                <div className="min-w-0">
                  <p className="font-f1 font-bold uppercase tracking-wide leading-tight break-words">{e.driverName}</p>
                  <p className="text-[11px] text-white/70 uppercase tracking-wide">
                    {notRacing.weekends.find((w) => w.round === e.round)?.name ?? `Round ${e.round}`}
                    {e.replacedByName ? ` \u00b7 stand-in: ${e.replacedByName}` : ''}
                  </p>
                </div>
                <button
                  onClick={() => handleBringBack(e.round, e.driverId, e.driverName)}
                  className="bg-f1-yellow-500 text-black font-bold px-3 py-1 text-sm hover:brightness-110"
                >
                  Put back
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Group play: every group with its owner and members (nicknames only, never emails) */}
      <div className="card-f1 mb-8">
        <div className="flex justify-between items-center mb-6">
          <div>
            <h2 className="text-2xl font-bold">Groups</h2>
            <p className="text-xs text-white/60 mt-1">
              Every group with its owner and members. Switch "Groups" on in the user list to let a player start groups.
            </p>
          </div>
          <button onClick={fetchGroups} className="btn-f1-secondary text-sm py-2 px-4">
            Refresh
          </button>
        </div>

        {adminGroups.length === 0 ? (
          <p className="text-center text-white py-6">No groups yet</p>
        ) : (
          <div>
            {adminGroups.map((group, i) => (
              <div key={group.id} className={`px-4 py-3 text-white ${i % 2 === 0 ? 'bg-f1-blue' : 'bg-f1-blue-dark'}`}>
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <p className="font-f1 font-bold uppercase tracking-wide leading-tight break-words">{group.name}</p>
                    <p className="text-[11px] text-white/70 uppercase tracking-wide">
                      {group.members.length} {group.members.length === 1 ? 'member' : 'members'}
                      {' \u00b7 '}
                      {group.ownerNickname ? (
                        <>Owner: {group.ownerNickname}</>
                      ) : (
                        <span className="bg-f1-yellow-500 text-black font-bold px-1.5 py-0.5">No owner</span>
                      )}
                    </p>
                  </div>
                  <button
                    onClick={() => handleDeleteGroup(group)}
                    disabled={groupBusyId === group.id}
                    className="bg-red-600 hover:bg-f1-yellow-600 hover:text-black text-white px-3 py-1 text-sm transition-colors disabled:opacity-50"
                  >
                    Delete group
                  </button>
                </div>

                {!group.ownerId && group.members.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <label htmlFor={`reassign-${group.id}`} className="text-xs uppercase tracking-wide text-white/80">
                      Reassign to
                    </label>
                    <select
                      id={`reassign-${group.id}`}
                      value={reassignTo[group.id] || ''}
                      onChange={(e) => setReassignTo((prev) => ({ ...prev, [group.id]: e.target.value }))}
                      className="input-f1 py-1 text-sm"
                    >
                      <option value="">Choose a member</option>
                      {group.members.map((m) => (
                        <option key={m.id} value={m.id}>{m.nickname}</option>
                      ))}
                    </select>
                    <button
                      onClick={() => handleReassignOwner(group)}
                      disabled={!reassignTo[group.id] || groupBusyId === group.id}
                      className="bg-f1-yellow-500 text-black font-bold px-3 py-1 text-sm hover:brightness-110 disabled:opacity-50"
                    >
                      Reassign
                    </button>
                  </div>
                )}

                <ul className="mt-3 flex flex-wrap gap-2">
                  {group.members.map((m) => (
                    <li key={m.id} className="flex items-center gap-2 bg-black/30 px-2 py-1 text-sm">
                      <span className="break-words">{m.nickname}</span>
                      {m.id !== group.ownerId && (
                        <button
                          onClick={() => handleRemoveGroupMember(group, m)}
                          disabled={groupBusyId === group.id}
                          aria-label={`Remove ${m.nickname} from ${group.name}`}
                          className="text-white/70 hover:text-f1-yellow-400 font-bold disabled:opacity-50"
                        >
                          {'\u2715'}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Sign-up and departure emails: what went out, what failed */}
      <div className="card-f1 mb-8">
        <div className="flex justify-between items-center mb-6">
          <div>
            <h2 className="text-2xl font-bold">Sign-up Emails</h2>
            <p className="text-xs text-white/60 mt-1">
              The welcome mail and the new/left notices. A failed send is retried automatically a few times. Email addresses are not kept here.
            </p>
          </div>
          <button onClick={fetchEmailLog} className="btn-f1-secondary text-sm py-2 px-4">
            Refresh
          </button>
        </div>

        {emailLog.length === 0 ? (
          <p className="text-center text-white py-6">Nothing recorded yet</p>
        ) : (
          <div>
            {emailLog.map((row, i) => (
              <div key={row.id} className={`px-4 py-3 text-white ${i % 2 === 0 ? 'bg-f1-blue' : 'bg-f1-blue-dark'}`}>
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <p className="font-f1 font-bold uppercase tracking-wide leading-tight break-words">
                      {EMAIL_KIND_LABEL[row.kind]}{row.nickname ? ` \u2014 ${row.nickname}` : ''}
                    </p>
                    <p className="text-[11px] text-white/70 uppercase tracking-wide">
                      {new Date(row.created_at).toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam' })}
                      {row.attempts > 1 ? ` \u00b7 ${row.attempts} attempts` : ''}
                    </p>
                  </div>
                  <span
                    className={`text-[11px] px-2 py-0.5 font-bold uppercase tracking-wider flex-shrink-0 ${
                      row.status === 'sent'
                        ? 'bg-white text-f1-blue-dark'
                        : row.status === 'failed'
                        ? 'bg-f1-yellow-500 text-black'
                        : 'bg-black/30 text-white/70'
                    }`}
                  >
                    {row.status === 'pending' ? 'sending' : row.status}
                  </span>
                </div>
                {row.last_error && row.status !== 'sent' && (
                  <p className="text-xs text-white/80 mt-2 break-words">{row.last_error}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* System reference: cron jobs, scheduling logic and data sources, closed until needed */}
      <details className="group/ref card-f1">
        <summary className="flex items-center justify-between gap-3 cursor-pointer list-none">
          <div>
            <h2 className="text-2xl font-bold">System reference</h2>
            <p className="text-xs text-white/60 mt-1">Cron jobs, scheduling logic and where the data comes from.</p>
          </div>
          <span aria-hidden="true" className="shrink-0 text-f1-yellow-500 text-3xl leading-none transition-transform group-open/ref:rotate-45">+</span>
        </summary>

        <div className="mt-6 space-y-1">
          <details className="group/sec bg-f1-neutral-850 border border-f1-neutral-800">
            <summary className="flex items-center justify-between gap-3 cursor-pointer list-none px-4 py-3 bg-f1-blue text-white font-f1 font-bold uppercase tracking-wide text-sm group-open/sec:bg-f1-blue-dark">
              <span>Cron jobs ({CRON_JOBS.length})</span>
              <span aria-hidden="true" className="shrink-0 text-f1-yellow-500 text-lg leading-none transition-transform group-open/sec:rotate-45">+</span>
            </summary>
            {CRON_JOBS.map((job, i) => (
              <div key={job.name} className={`px-4 py-3 text-white ${i % 2 === 0 ? 'bg-f1-blue' : 'bg-f1-blue-dark'}`}>
                <div className="flex flex-wrap justify-between items-baseline gap-x-4">
                  <span className="font-medium">{job.name}</span>
                  <span className="font-mono text-xs text-white/80">{job.cron}</span>
                </div>
                <p className="text-xs text-white/80 mt-1">{job.when}</p>
              </div>
            ))}
            <p className="px-4 py-3 text-xs text-white/60">
              All times UTC (Dutch time is UTC+1 in winter, UTC+2 in summer). Log: /var/log/cron.log, emptied on Tuesday and on every redeploy.
            </p>
          </details>

          <details className="group/sec bg-f1-neutral-850 border border-f1-neutral-800">
            <summary className="flex items-center justify-between gap-3 cursor-pointer list-none px-4 py-3 bg-f1-blue text-white font-f1 font-bold uppercase tracking-wide text-sm group-open/sec:bg-f1-blue-dark">
              <span>Scheduling logic</span>
              <span aria-hidden="true" className="shrink-0 text-f1-yellow-500 text-lg leading-none transition-transform group-open/sec:rotate-45">+</span>
            </summary>
            <div className="p-4">
              {/* Per-race timeline */}
              <div className="bg-f1-neutral-800 p-5 mb-6">
                <h4 className="font-bold text-f1-yellow-500 mb-1">What happens around a race or sprint</h4>
                <p className="text-xs text-white/60 mb-4">
                  Times are relative to the scheduled start (T). Every job looks at each race and each sprint separately.
                </p>
                <div className="space-y-3">
                  {RACE_TIMELINE.map(step => (
                    <div key={step.when} className="flex flex-col sm:flex-row sm:gap-4">
                      <p className="sm:w-44 shrink-0 font-mono text-xs text-f1-yellow-400">{step.when}</p>
                      <p className="text-sm text-white">{step.what}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Job Details */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
                {JOB_DETAILS.map(job => (
                  <div key={job.title} className="bg-f1-neutral-800 p-5">
                    <h4 className={`font-bold mb-3 ${job.color}`}>{job.title}</h4>
                    <p className="text-sm text-white mb-3">{job.about}</p>
                    <div className="text-xs space-y-1">
                      <p><span className="text-white">Schedule:</span> <span className="font-mono">{job.schedule}</span></p>
                      <p><span className="text-white">Trigger:</span> {job.trigger}</p>
                      <p><span className="text-white">Email:</span> {job.email}</p>
                    </div>
                  </div>
                ))}
              </div>

              {/* Points System */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
                <div className="bg-f1-neutral-800 p-5">
                  <h4 className="font-bold text-f1-yellow-500 mb-3">Main Race Points (Top 10)</h4>
                  <div className="grid grid-cols-5 gap-2 text-center text-sm">
                    {[
                      { pos: 'P1', pts: 25 }, { pos: 'P2', pts: 18 }, { pos: 'P3', pts: 15 },
                      { pos: 'P4', pts: 12 }, { pos: 'P5', pts: 10 }, { pos: 'P6', pts: 8 },
                      { pos: 'P7', pts: 6 }, { pos: 'P8', pts: 4 }, { pos: 'P9', pts: 2 }, { pos: 'P10', pts: 1 }
                    ].map(({ pos, pts }) => (
                      <div key={pos} className="bg-f1-neutral-700 p-2">
                        <p className="text-white text-xs">{pos}</p>
                        <p className="font-bold">{pts}</p>
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-green-400 mt-3">
                    Points are for the position you predicted. One place off scores half (rounded). First retirement guessed right: +25.
                  </p>
                </div>
                <div className="bg-f1-neutral-800 p-5">
                  <h4 className="font-bold text-f1-yellow-500 mb-3">Sprint Race Points (Top 8)</h4>
                  <div className="grid grid-cols-4 gap-2 text-center text-sm">
                    {[
                      { pos: 'P1', pts: 8 }, { pos: 'P2', pts: 7 }, { pos: 'P3', pts: 6 }, { pos: 'P4', pts: 5 },
                      { pos: 'P5', pts: 4 }, { pos: 'P6', pts: 3 }, { pos: 'P7', pts: 2 }, { pos: 'P8', pts: 1 }
                    ].map(({ pos, pts }) => (
                      <div key={pos} className="bg-f1-neutral-700 p-2">
                        <p className="text-white text-xs">{pos}</p>
                        <p className="font-bold">{pts}</p>
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-green-400 mt-3">
                    Points are for the position you predicted. One place off scores half (rounded). No first-retirement pick in a sprint.
                  </p>
                </div>
              </div>

              {/* Email Types */}
              <div className="bg-f1-neutral-800 p-5 mb-6">
                <h4 className="font-bold text-f1-yellow-500 mb-3">Email Types</h4>
                {/* Desktop table */}
                <div className="hidden sm:block overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-f1-neutral-700">
                        <th className="text-left py-2 px-3 text-white">Email</th>
                        <th className="text-left py-2 px-3 text-white">Trigger</th>
                        <th className="text-left py-2 px-3 text-white">Contents</th>
                      </tr>
                    </thead>
                    <tbody className="text-white">
                      {EMAIL_TYPES.map(email => (
                        <tr key={email.name} className="border-b border-f1-neutral-700/50 last:border-b-0">
                          <td className={`py-2 px-3 font-medium ${email.color}`}>{email.name}</td>
                          <td className="py-2 px-3">{email.trigger}</td>
                          <td className="py-2 px-3">{email.contents}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile cards */}
                <div className="sm:hidden space-y-2 text-sm">
                  {EMAIL_TYPES.map(email => (
                    <div key={email.name} className="bg-f1-neutral-800 border border-f1-neutral-700 p-3">
                      <p className={`font-medium ${email.color}`}>{email.name}</p>
                      <p className="text-white text-xs mt-1">Trigger: {email.trigger}</p>
                      <p className="text-white text-xs">Contents: {email.contents}</p>
                    </div>
                  ))}
                </div>
                <p className="text-xs text-white/60 mt-3">
                  Mails to you only: results the sources disagree on, no results after 6 hours, missing qualifying or starting grid,
                  weekend flags, a failing flags watcher, and new sign-ups and departures.
                </p>
              </div>

              {/* Seasons */}
              <div className="bg-f1-neutral-800 p-5 mb-6">
                <h4 className="font-bold text-purple-400 mb-3">Seasons</h4>
                <p className="text-sm text-white mb-3">
                  A player's points are summed from the predictions of one season, so there is no reset job.
                  On 1 January the active season becomes the new year (once its calendar is loaded) and everybody
                  starts on zero. Earlier seasons stay viewable with the season picker on Standings, Races, Drivers and Stats.
                </p>
                <div className="text-xs space-y-1">
                  <p><span className="text-white">Active season:</span> the calendar year, but never newer than the newest season in the calendar</p>
                  <p><span className="text-white">Loading a new season:</span> set the season in Admin Actions, then Sync Race Calendar and Sync Drivers</p>
                  <p><span className="text-white">Every year:</span> update the hand-written line-ups on the Teams page</p>
                </div>
              </div>

              {/* Race Status Flow */}
              <div className="bg-f1-neutral-800 p-5">
                <h4 className="font-bold text-f1-yellow-500 mb-3">Race Status Flow</h4>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="bg-f1-blue-dark/50 text-white px-3 py-1">upcoming</span>
                  <span className="text-white">→ results confirmed →</span>
                  <span className="bg-f1-yellow-900/20 text-orange-300 px-3 py-1">provisional</span>
                  <span className="text-white">→ 24 hours after the start →</span>
                  <span className="bg-green-900/50 text-green-300 px-3 py-1">completed</span>
                </div>
                <p className="text-xs text-white mt-3">
                  Provisional leaves room for disqualifications and penalties before the final points are calculated.
                  The Monday race results sync is the exception: it takes a race from upcoming straight to completed.
                </p>
              </div>
            </div>
          </details>

          <details className="group/sec bg-f1-neutral-850 border border-f1-neutral-800">
            <summary className="flex items-center justify-between gap-3 cursor-pointer list-none px-4 py-3 bg-f1-blue text-white font-f1 font-bold uppercase tracking-wide text-sm group-open/sec:bg-f1-blue-dark">
              <span>APIs and sources ({DATA_SOURCES.length})</span>
              <span aria-hidden="true" className="shrink-0 text-f1-yellow-500 text-lg leading-none transition-transform group-open/sec:rotate-45">+</span>
            </summary>
            {DATA_SOURCES.map((source, i) => (
              <div key={source.name} className={`px-4 py-3 text-white ${i % 2 === 0 ? 'bg-f1-blue' : 'bg-f1-blue-dark'}`}>
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <span className="font-medium">{source.name}</span>
                  <span className="text-[11px] font-bold uppercase tracking-wider bg-black/30 px-2 py-0.5">{source.kind}</span>
                </div>
                {source.addresses.map(address => (
                  <p key={address} className="text-xs font-mono break-all text-white/80 mt-1">{address}</p>
                ))}
                <p className="text-xs text-white/80 mt-1">{source.use}</p>
              </div>
            ))}
          </details>
        </div>
      </details>

      {/* Set Password Modal */}
      {passwordModal && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50">
          <div className="bg-f1-neutral-900 p-6 max-w-md w-full mx-4 border border-f1-neutral-700">
            <h3 className="text-xl font-bold mb-4">Set Password for {passwordModal.nickname}</h3>

            {passwordMessage && (
              <div className={`mb-4 px-4 py-3 ${
                passwordStatus === 'success'
                  ? 'bg-green-900/50 border border-green-500 text-green-200'
                  : 'bg-red-900/50 border border-red-500 text-red-200'
              }`}>
                {passwordMessage}
              </div>
            )}

            <form onSubmit={handleSetPassword} className="space-y-4">
              <div>
                <label className="block text-sm font-medium mb-2">New Password</label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Enter new password (min 6 characters)"
                  className="input-f1 w-full"
                  minLength={6}
                  required
                  autoFocus
                />
              </div>

              <div className="flex gap-3">
                <button
                  type="submit"
                  disabled={passwordStatus === 'loading' || newPassword.length < 6}
                  className={`flex-1 py-2 px-4 font-medium transition-colors ${
                    passwordStatus === 'loading'
                      ? 'bg-gray-600 cursor-not-allowed text-gray-400'
                      : passwordStatus === 'success'
                      ? 'bg-green-600 text-white'
                      : 'bg-f1-blue hover:brightness-110 text-white'
                  }`}
                >
                  {passwordStatus === 'loading' ? 'Setting...' : passwordStatus === 'success' ? 'Done!' : 'Set Password'}
                </button>
                <button
                  type="button"
                  onClick={() => setPasswordModal(null)}
                  className="px-4 py-2 font-medium bg-gray-600 hover:bg-gray-700 text-white transition-colors"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default Admin;
