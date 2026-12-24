import axios from 'axios';

// Use relative URL for same-origin requests (served from backend on port 5000)
// In development with separate servers, set VITE_API_URL in .env
const API_URL = import.meta.env.VITE_API_URL || '';

const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Add token to requests
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Auth
export const registerWithPassword = (
  nickname: string,
  email: string,
  password: string,
  language?: string,
  group?: { joinCode: string; playsInMain: boolean }
) =>
  api.post<{ token: string; joinedGroup?: { id: number; name: string } }>('/api/auth/register-password', {
    nickname, email, password, language, ...(group ?? {}),
  });

export const loginWithPassword = (email: string, password: string) =>
  api.post('/api/auth/login-password', { email, password });

export const getProfile = () =>
  api.get('/api/auth/profile');

export const changeEmail = (newEmail: string, password: string) =>
  api.put('/api/auth/email', { newEmail, password });

export const changeNickname = (newNickname: string) =>
  api.put('/api/auth/nickname', { newNickname });

export const saveLanguage = (language: 'en' | 'nl') =>
  api.put('/api/auth/language', { language });

export const getNicknameSuggestion = () =>
  api.get<{ nickname: string }>('/api/auth/nickname-suggestion');

export const forgotPassword = (email: string) =>
  api.post('/api/auth/forgot-password', { email });

export const resetPassword = (token: string, newPassword: string) =>
  api.post('/api/auth/reset-password', { token, newPassword });

export const deleteAccount = (password: string) =>
  api.delete('/api/auth/account', { data: { password } });

// Races
export const getRaces = (season?: number) =>
  api.get('/api/races', { params: { season } });

export const getRace = (id: number) =>
  api.get(`/api/races/${id}`);

export const getNextRace = () =>
  api.get('/api/races/next');

export const getUpcomingRaces = () =>
  api.get('/api/races/upcoming');

// The first race of the next season, for the countdown between seasons, until predictions open (3 days before it)
export interface SeasonOpener {
  season: number;
  race_name: string;
  country: string;
  weekend_start: string;
  race_start: string;
  predictions_open: string;
  has_sprint: boolean;
}

export const getSeasonOpener = () =>
  api.get<SeasonOpener>('/api/races/season-opener');

export interface WeekendSession {
  key: 'fp1' | 'fp2' | 'fp3' | 'sprint_qualifying' | 'sprint' | 'qualifying' | 'race';
  startsAt: string;
}

// The seasons we have races for (newest first) and the one the app is in
export const getSeasons = () =>
  api.get<{ active: number; seasons: number[] }>('/api/races/seasons');

export const getRaceWeekends = (season?: number) =>
  api.get<{ season: number; weekends: Record<string, WeekendSession[]> }>('/api/races/weekends', { params: { season } });

export interface TutorialExample {
  available: boolean;
  player?: string;
  race?: { name: string; round: number };
  rows?: Array<{ position: number; number: number | null; name: string; finished: number | null; base: number; points: number }>;
  dnf?: { pickNumber: number | null; pickName: string; firstOutName: string | null; bonus: number };
  total?: number;
}

export const getTutorialExample = () =>
  api.get<TutorialExample>('/api/tutorial/example');

export const getRaceResults = (id: number) =>
  api.get(`/api/races/${id}/results`);

export const getQualifyingOrder = (raceId: number) =>
  api.get(`/api/races/${raceId}/qualifying`);

export const syncRaces = () =>
  api.post('/api/races/sync');

// Drivers
export const getDrivers = (season?: number) =>
  api.get('/api/drivers', { params: { season } });

export const getDriver = (id: number) =>
  api.get(`/api/drivers/${id}`);

export const getDriverStandings = (season?: number) =>
  api.get('/api/drivers/standings', { params: { season } });

export const getTeamStandings = (season?: number) =>
  api.get('/api/drivers/team-standings', { params: { season } });

export const syncDrivers = () =>
  api.post('/api/drivers/sync');

// Predictions
export const submitPrediction = (raceId: number, positions: number[], dnfPick?: number | null) =>
  api.post('/api/predictions', { raceId, positions, dnfPick });

export const getPrediction = (raceId: number) =>
  api.get(`/api/predictions/${raceId}`);

export const getUserPredictions = () =>
  api.get('/api/predictions/user');

// Sprint Predictions
export const submitSprintPrediction = (raceId: number, positions: number[]) =>
  api.post('/api/sprint-predictions', { raceId, positions });

export const getSprintPrediction = (raceId: number) =>
  api.get(`/api/sprint-predictions/${raceId}`);

export const getUserSprintPredictions = () =>
  api.get('/api/sprint-predictions');

// Leaderboard
// `poule` is 'main' or a group id; left out, the server picks the player's default poule.
// `season` left out, the server answers for the active season.
export const getLeaderboard = (poule?: string, season?: number) =>
  api.get('/api/leaderboard', { params: { poule, season } });

export const getTopThree = () =>
  api.get('/api/leaderboard/top-three');

export const getUserRank = () =>
  api.get('/api/leaderboard/rank');

export const getSeasonHistory = (poule?: string, season?: number) =>
  api.get('/api/leaderboard/season-history', { params: { poule, season } });

export const getPlayerStats = (poule?: string, season?: number) =>
  api.get('/api/leaderboard/player-stats', { params: { poule, season } });

// Upload
export const uploadAvatar = (file: File) => {
  const formData = new FormData();
  formData.append('avatar', file);
  return api.post('/api/upload/avatar', formData, {
    headers: {
      'Content-Type': 'multipart/form-data',
    },
  });
};

export const deleteAvatar = () =>
  api.delete('/api/upload/avatar');

// News
export const getNews = () =>
  api.get('/api/news');

// Pit Wall (players with access)
export const getMyPitwallIdeas = () =>
  api.get('/api/pitwall/ideas');

export const createPitwallIdea = (kind: 'idea' | 'implementation' | 'message', title: string, description: string) =>
  api.post('/api/pitwall/ideas', { kind, title, description });

export const deleteMyPitwallIdea = (id: number) =>
  api.delete(`/api/pitwall/ideas/${id}`);

// Live Timing
export const getLiveTiming = () =>
  api.get('/api/live-timing');

// Stats
export const getCompletedRaces = (season?: number) =>
  api.get('/api/stats/races', { params: { season } });

export const getSeasonStats = (season?: number) =>
  api.get('/api/stats/summary', { params: { season } });

export const getPracticeResults = (round: number, session: 1 | 2 | 3, season?: number) =>
  api.get(`/api/stats/practice/${round}/${session}`, { params: { season } });

export const getQualifyingResultsStats = (round: number, season?: number) =>
  api.get(`/api/stats/qualifying/${round}`, { params: { season } });

export const getSprintQualifyingResultsStats = (round: number, season?: number) =>
  api.get(`/api/stats/sprint-qualifying/${round}`, { params: { season } });

export const getRaceResultsStats = (round: number, season?: number) =>
  api.get(`/api/stats/race/${round}`, { params: { season } });

export const getSprintResultsStats = (round: number, season?: number) =>
  api.get(`/api/stats/sprint/${round}`, { params: { season } });

export const getFunStats = (season?: number) =>
  api.get('/api/stats/fun', { params: { season } });

// Admin
export const getAdminUsers = () =>
  api.get('/api/admin/users');

export const deleteAdminUser = (id: number) =>
  api.delete(`/api/admin/users/${id}`);

export const getAdminCronJobs = () =>
  api.get('/api/admin/cronjobs');

export const triggerDriverStandingsSync = () =>
  api.post('/api/admin/cronjobs/sync-driver-standings');

export const triggerRaceResultsSync = () =>
  api.post('/api/admin/cronjobs/sync-race-results');

export interface ResultCheckRace {
  id: number;
  round: number;
  race_name: string;
  race_type: 'main' | 'sprint';
  status: string;
  stored_results: string;
  last_verdict: string | null;
}

export interface ResultCheckDriver {
  number: number;
  name: string;
}

export interface ResultCheckComparison {
  race: { id: number; round: number; name: string; type: 'main' | 'sprint'; status: string };
  scored: number;
  verdict: 'confirmed' | 'single' | 'conflict' | 'none';
  wouldDo: { action: 'apply' | 'wait' | 'hold'; reason: string; warning: string | null; rowsFrom: string | null };
  sources: Array<{
    source: string;
    label: string;
    available: boolean;
    note?: string;
    top: ResultCheckDriver[];
    firstOut: ResultCheckDriver | null;
  }>;
  stored: { top: ResultCheckDriver[]; firstOut: ResultCheckDriver | null } | null;
  differences: Array<{ label: string; what: string }>;
}

export const getResultCheckRaces = () =>
  api.get<ResultCheckRace[]>('/api/admin/results-check');

export const getResultCheck = (raceId: number) =>
  api.get<ResultCheckComparison>(`/api/admin/results-check/${raceId}`);

// Final standings for one race now. The run goes on after the answer: poll the status.
export interface FinalResultsJob {
  running: boolean;
  raceId: number | null;
  lastRun: string | null;
  lastStatus: 'done' | 'held' | 'error' | null;
  lastMessage: string | null;
}

export const runFinalResults = (raceId: number) =>
  api.post(`/api/admin/races/${raceId}/final-results`);

export const getFinalResultsStatus = () =>
  api.get<FinalResultsJob>('/api/admin/final-results/status');

export const sendBroadcastEmail = (subject: string, message: string) =>
  api.post('/api/admin/broadcast', { subject, message });


export default api;

// ---- Group play (private poules) ----
export interface MyGroup {
  id: number;
  name: string;
  isOwner: boolean;
  memberCount: number;
  inviteCode: string | null; // only for the owner
}
export interface GroupMember {
  id: number;
  nickname: string;
  avatar_url: string | null;
}

export const getMyGroups = () => api.get<{ playsInMain: boolean; groups: MyGroup[] }>('/api/groups/mine');
export const createGroup = (name: string) =>
  api.post<{ id: number; name: string; inviteCode: string }>('/api/groups', { name });
export const renameGroup = (id: number, name: string) => api.patch<{ name: string }>(`/api/groups/${id}`, { name });
export const newGroupLink = (id: number) => api.post<{ inviteCode: string }>(`/api/groups/${id}/new-link`);
export const deleteGroup = (id: number) => api.delete(`/api/groups/${id}`);
export const getGroupMembers = (id: number) => api.get<GroupMember[]>(`/api/groups/${id}/members`);
export const removeGroupMember = (id: number, userId: number) => api.delete(`/api/groups/${id}/members/${userId}`);
export const leaveGroup = (id: number) => api.post(`/api/groups/${id}/leave`);
export const previewInvite = (code: string) =>
  api.get<{ name: string }>(`/api/groups/join/${encodeURIComponent(code)}`);
export const joinGroup = (code: string, playsInMain?: boolean) =>
  api.post<{ groupId: number; name: string; alreadyMember: boolean }>('/api/groups/join', { code, playsInMain });
export const setPlaysInMain = (value: boolean) => api.put('/api/auth/plays-in-main', { value });

export interface PoulePick {
  position: number;
  driver: { id: number; name: string; name_acronym: string | null; team: string } | null;
}
export interface PoulePrediction {
  user: { id: number; nickname: string; avatar_url: string | null };
  picks: PoulePick[];
  dnf_pick: { id: number; name: string; name_acronym: string | null } | null;
  points_earned: number | null; // null until the race has been scored
}
export interface PoulePredictionsResponse {
  locked: boolean;
  race: { id: number; race_type: 'main' | 'sprint'; race_name: string };
  predictions: PoulePrediction[];
}
// Everyone's picks for a race inside one poule; the server answers 403 until the race has started.
export const getPoulePredictions = (raceId: number, poule?: string) =>
  api.get<PoulePredictionsResponse>(`/api/races/${raceId}/predictions`, { params: poule ? { poule } : undefined });

// The player page: one player's predictions against the real results, inside one poule and season.
// The server marks every pick exact / near / miss with the rule that scores it, so the page only draws.
export type PickHit = 'exact' | 'near' | 'miss';
export interface PlayerDriver { id: number; name: string; name_acronym: string | null; team: string }
export interface PlayerFinished { position: number; status: 'finished' | 'dnf' | 'dns' | 'dsq' }
export interface PlayerPick { position: number; driver: PlayerDriver | null; hit: PickHit | null; finished: PlayerFinished | null }
export interface PlayerRace {
  race: { id: number; round: number; race_name: string; race_type: 'main' | 'sprint'; race_date: string };
  slots: number;
  result: null | { top: Array<{ position: number; driver: PlayerDriver | null }>; first_out: PlayerDriver | null };
  prediction: {
    picks: PlayerPick[];
    dnf_pick: null | { driver: PlayerDriver; hit: boolean | null; finished: PlayerFinished | null };
    points: number | null; // null until the race has a result
  };
}
export interface PlayerPageData {
  player: { id: number; nickname: string; avatar_url: string | null; rank: number; total_points: number };
  poule_size: number;
  stats: { exact: number; near: number; first_retirement_right: number; first_retirement_races: number };
  races: PlayerRace[]; // started races the player predicted, newest first
}
export const getPlayerPredictions = (id: number, poule?: string, season?: number) =>
  api.get<PlayerPageData>(`/api/players/${id}/predictions`, { params: { poule, season } });

// The frozen end of a season: podium, awards, standings and your own recap
export type AwardKey = 'race_of_season' | 'sharpshooter' | 'race_pace' | 'winner_caller';

export interface SeasonStanding {
  user_id: number;
  nickname: string;
  avatar_url: string | null;
  rank: number;
  points: number;
  is_ai: boolean;
}

export interface SeasonAward {
  award: AwardKey;
  user_id: number;
  nickname: string;
  avatar_url: string | null;
  value: number;
  detail: { race_name?: string };
}

export type SeasonShowcase =
  | { season: null }
  | {
      season: number;
      players: number;
      main_races: number;
      sprint_races: number;
      standings: SeasonStanding[];
      awards: SeasonAward[];
      has_recap: boolean;
      show_on_homepage: boolean;
    };

export const getSeasonShowcase = () => api.get<SeasonShowcase>('/api/season-recap');

// Public: only the year, for the logged-out homepage
export const getLatestFrozenSeason = () => api.get<{ season: number | null }>('/api/season-recap/latest');

export interface MyRecap {
  season: number;
  nickname: string;
  avatar_url: string | null;
  rank: number | null; // null: plays only in groups
  players: number;
  points: number;
  main_races: number;
  sprint_races: number;
  stats: {
    predictions: { main: number; sprint: number };
    exact: number;
    near: number;
    winners: number;
    first_retirement: { right: number; races: number };
    best_race: { race_name: string; race_type: 'main' | 'sprint'; round: number; points: number } | null;
    favourite_winner: { driver: string; picked: number; right: number } | null;
    money_driver: { driver: string; points: number } | null;
    autopilot: { count: number; points: number };
    climb: Array<{ round: number; race_name: string; rank: number; champions?: true }>; // champions: the last step
    champion?: { driver: string; team: string; driverPoints: number; teamPoints: number }; // players who picked
  };
  awards: Array<{ award: AwardKey; value: number; detail: { race_name?: string } }>;
  groups: Array<{ name: string; rank: number; size: number }>;
}

export const getMyRecap = (season: number) => api.get<MyRecap>(`/api/season-recap/${season}/me`);

// Champion picks: the season's drivers' and constructors' champion, picked before the first race
export interface ChampionPick {
  driver: string;
  team: string; // team key
  teamName: string;
  driverOnGrid: boolean;
  driverPoints: number;
  teamPoints: number;
}

export interface ChampionPoulePick {
  userId: number;
  nickname: string;
  avatarUrl: string | null;
  driver: string;
  teamName: string;
  driverPoints: number;
  teamPoints: number;
}

export interface ChampionInfo {
  season: number;
  open: boolean;
  opensAt: string;
  closesAt: string;
  pick: ChampionPick | null;
  drivers: string[];
  teams: { key: string; name: string }[];
  points: { driver: number; team: number };
  scored: boolean;
}

// 404 when there is no champion pick to speak of
export const getChampion = (season?: number) =>
  api.get<ChampionInfo>('/api/champion', { params: { season } });

export const saveChampion = (driver: string, team: string) =>
  api.put<ChampionPick>('/api/champion', { driver, team });

// Public: the season only
export const getChampionStatus = () => api.get<{ season: number | null }>('/api/champion/status');

export const getChampionPoule = (poule?: string, season?: number) =>
  api.get<{ revealed: boolean; scored: boolean; picks: ChampionPoulePick[] }>('/api/champion/poule', { params: { poule, season } });
