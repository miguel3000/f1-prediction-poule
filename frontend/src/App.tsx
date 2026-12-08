import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import { useState, useEffect } from 'react';
import Header from './components/Header';
import Navigation from './components/Navigation';
import ProtectedRoute from './components/ProtectedRoute';
import Footer from './components/Footer';
import Homepage from './pages/Homepage';
import RaceOverview from './pages/RaceOverview';
import DriverStandings from './pages/DriverStandings';
import Leaderboard from './pages/Leaderboard';
import Rules from './pages/Rules';
import Auth from './pages/Auth';
import Admin from './pages/Admin';
import Profile from './pages/Profile';
import PrivacyPolicy from './pages/PrivacyPolicy';
import About from './pages/About';
import MyPredictions from './pages/MyPredictions';
import Stats from './pages/Stats';
import Teams from './pages/Teams';
import News from './pages/News';
import LiveTiming from './pages/LiveTiming';
import ResetPassword from './pages/ResetPassword';
import PageMeta from './components/PageMeta';
import Tutorial from './pages/Tutorial';
import PitWall from './pages/PitWall';
import Player from './pages/Player';
import Groups from './pages/Groups';
import JoinGroup from './pages/JoinGroup';
import SeasonRecap from './pages/SeasonRecap';
import { AuthContext } from './context/AuthContext';
import { SeasonProvider } from './context/SeasonContext';
import { useLang } from './i18n/LanguageContext';
import { getProfile } from './services/api';

const AppRoutes = () => (
  <Routes>
    <Route path="/" element={<Homepage />} />
    <Route path="/races" element={<ProtectedRoute><RaceOverview /></ProtectedRoute>} />
    <Route path="/drivers" element={<ProtectedRoute><DriverStandings /></ProtectedRoute>} />
    <Route path="/teams" element={<ProtectedRoute><Teams /></ProtectedRoute>} />
    <Route path="/leaderboard" element={<ProtectedRoute><Leaderboard /></ProtectedRoute>} />
    <Route path="/tutorial" element={<Tutorial />} />
    <Route path="/rules" element={<Rules />} />
    <Route path="/auth" element={<Auth />} />
    <Route path="/join/:code" element={<JoinGroup />} />
    <Route path="/reset-password" element={<ResetPassword />} />
    <Route path="/pitlane" element={<ProtectedRoute requireAdmin><Admin /></ProtectedRoute>} />
    <Route path="/profile" element={<ProtectedRoute><Profile /></ProtectedRoute>} />
    <Route path="/predictions" element={<ProtectedRoute><MyPredictions /></ProtectedRoute>} />
    <Route path="/stats" element={<ProtectedRoute><Stats /></ProtectedRoute>} />
    <Route path="/news" element={<ProtectedRoute><News /></ProtectedRoute>} />
    <Route path="/live" element={<ProtectedRoute><LiveTiming /></ProtectedRoute>} />
    <Route path="/groups" element={<ProtectedRoute><Groups /></ProtectedRoute>} />
    <Route path="/players/:id" element={<ProtectedRoute><Player /></ProtectedRoute>} />
    <Route path="/recap/:season" element={<ProtectedRoute><SeasonRecap /></ProtectedRoute>} />
    <Route path="/pitwall" element={<ProtectedRoute requirePitwall><PitWall /></ProtectedRoute>} />
    <Route path="/privacy" element={<PrivacyPolicy />} />
    <Route path="/about" element={<About />} />
  </Routes>
);

function App() {
  const { setLang } = useLang();
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [user, setUser] = useState<any>(null);
  const [token, setToken] = useState<string | null>(localStorage.getItem('token'));

  useEffect(() => {
    // Check if user is logged in
    if (token) {
      fetchUserProfile();
    }
  }, [token]);

  const fetchUserProfile = async (attempt = 0) => {
    try {
      const response = await getProfile();
      setUser(response.data);
      // A language saved on the account wins over this browser's own choice.
      if (response.data.language === 'en' || response.data.language === 'nl') {
        setLang(response.data.language);
      }
    } catch (error: any) {
      console.error('Failed to fetch user profile:', error);
      const status = error?.response?.status;
      // Only a rejected token (401) or a deleted account (404) should end the
      // session — a rate limit (429), server hiccup or dropped connection must
      // not log the player out, just retry shortly.
      if (status === 401 || status === 404) {
        localStorage.removeItem('token');
        setToken(null);
      } else if (attempt < 3) {
        setTimeout(() => fetchUserProfile(attempt + 1), 3000 * (attempt + 1));
      }
    }
  };

  const login = (newToken: string) => {
    localStorage.setItem('token', newToken);
    setToken(newToken);
  };

  const logout = () => {
    localStorage.removeItem('token');
    setToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, token, login, logout }}>
      <SeasonProvider token={token}>
        <Router>
          <PageMeta />
          <div className="min-h-screen text-white flex flex-col" style={{ backgroundColor: '#121012' }}>
            <Header onMoreToggle={() => setIsMoreOpen(!isMoreOpen)} moreActive={isMoreOpen} />
            <Navigation isOpen={isMoreOpen} onClose={() => setIsMoreOpen(false)} />

            <main className="container mx-auto px-4 py-6 md:py-8 pb-8 relative z-10 flex-grow">
              {/* The same pages answer at /nl/... too: the Dutch addresses search engines index. */}
              <Routes>
                <Route path="/nl/*" element={<AppRoutes />} />
                <Route path="*" element={<AppRoutes />} />
              </Routes>
            </main>

            <Footer />
          </div>
        </Router>
      </SeasonProvider>
    </AuthContext.Provider>
  );
}

export default App;
