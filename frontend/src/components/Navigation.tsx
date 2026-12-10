import { Link } from 'react-router-dom';
import { useEffect, useContext, useRef, useState } from 'react';
import { AuthContext } from '../context/AuthContext';
import { useLang } from '../i18n/LanguageContext';
import { getSeasonShowcase } from '../services/api';
import {
  HomeIcon, CheckeredFlagIcon, HelmetIcon, TeamIcon, CarIcon, RecapIcon, TrophyIcon,
  PredictionIcon, ChartIcon, NewsIcon, LiveIcon, PitWallIcon, ClipboardIcon, InfoIcon, ShieldIcon, WrenchIcon, BookIcon, HelpIcon,
} from './icons';

interface NavigationProps {
  isOpen: boolean;
  onClose: () => void;
}

const Navigation = ({ isOpen, onClose }: NavigationProps) => {
  const { user } = useContext(AuthContext);
  const { t } = useLang();

  useEffect(() => {
    document.body.style.overflow = isOpen ? 'hidden' : 'unset';
    return () => { document.body.style.overflow = 'unset'; };
  }, [isOpen]);

  // The season whose recap this player has. Asked once per login, the first time the menu opens:
  // every call counts against the visitor's request limit.
  const [recapSeason, setRecapSeason] = useState<number | null>(null);
  const askedFor = useRef<number | null>(null);
  useEffect(() => {
    if (!user) {
      askedFor.current = null;
      setRecapSeason(null);
      return;
    }
    if (!isOpen || askedFor.current === user.id) return;
    const id = user.id;
    askedFor.current = id;
    getSeasonShowcase()
      .then(({ data }) => {
        if (askedFor.current === id) setRecapSeason(data.season !== null && data.has_recap ? data.season : null);
      })
      .catch(() => {
        askedFor.current = null; // the menu works without it; ask again next time
      });
  }, [isOpen, user]);

  const menuItems = [
    { path: '/', label: t('nav.home'), icon: <HomeIcon /> },
  ];
  if (user && recapSeason !== null) {
    menuItems.push({ path: `/recap/${recapSeason}`, label: t('recap.yourRecap', { season: recapSeason }), icon: <RecapIcon /> });
  }
  if (user) {
    menuItems.push(
      { path: '/races',       label: t('nav.raceOverview'), icon: <CheckeredFlagIcon /> },
      { path: '/drivers',     label: t('nav.drivers'),       icon: <HelmetIcon /> },
      { path: '/teams',       label: t('nav.teams'),         icon: <CarIcon /> },
      { path: '/leaderboard', label: t('nav.championship'),  icon: <TrophyIcon /> },
      { path: '/groups',      label: t('nav.groups'),        icon: <TeamIcon /> },
      { path: '/predictions', label: t('nav.myPredictions'), icon: <PredictionIcon /> },
      { path: '/stats',       label: t('nav.statistics'),    icon: <ChartIcon /> },
      { path: '/news',        label: t('nav.news'),          icon: <NewsIcon /> },
      { path: '/live',        label: t('nav.live'),   icon: <LiveIcon /> },
    );
    // Only for players the admin has granted Pit Wall access (admins included).
    if (user.pitwall_access || user.is_admin) {
      menuItems.push({ path: '/pitwall', label: t('nav.pitwall'), icon: <PitWallIcon /> });
    }
  }
  // Open to everyone, logged in or not: new players land here first.
  menuItems.push(
    { path: '/tutorial',      label: t('nav.tutorial'), icon: <BookIcon /> },
    { path: '/tutorial#faq',  label: t('nav.faq'),      icon: <HelpIcon /> },
  );

  const footerItems = [
    { path: '/rules',   label: t('nav.rules'),          icon: <ClipboardIcon /> },
    { path: '/about',   label: t('nav.about'),          icon: <InfoIcon /> },
    { path: '/privacy', label: t('nav.privacy'), icon: <ShieldIcon /> },
  ];
  if (user?.is_admin) footerItems.push({ path: '/pitlane', label: t('nav.pitlane'), icon: <WrenchIcon /> });

  return (
    <>
      <div
        className={`fixed inset-0 bg-black/80 z-40 transition-opacity duration-200 ${
          isOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        onClick={onClose}
      />
      <aside
        className={`fixed top-0 left-0 h-full w-72 max-w-[85vw] z-50 transform transition-transform duration-300 ease-out shadow-2xl border-r border-f1-neutral-800 flex flex-col ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
        style={{ backgroundColor: '#161217', paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-f1-neutral-800 flex-shrink-0">
          <div className="flex items-center gap-2">
            <div className="w-1 h-5 bg-f1-yellow-500" />
            <span className="font-f1 font-black text-white text-sm uppercase tracking-widest">{t('nav.menu')}</span>
          </div>
          <button
            onClick={onClose}
            className="p-2.5 -m-2.5 text-f1-neutral-500 hover:text-f1-yellow-500 transition-colors"
            aria-label={t('nav.closeMenu')}
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="square" strokeLinejoin="miter" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Main nav */}
        <nav className="flex-1 overflow-y-auto py-2">
          <ul>
            {menuItems.map((item) => (
              <li key={item.path}>
                <Link
                  to={item.path}
                  onClick={onClose}
                  className="flex items-center gap-3 text-sm font-semibold text-f1-neutral-300 hover:text-white hover:bg-f1-neutral-900 border-l-2 border-transparent hover:border-f1-yellow-500 transition-all duration-150 py-3 px-4 uppercase tracking-wider"
                >
                  <span className="text-f1-neutral-500">{item.icon}</span>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        {/* Footer nav */}
        <div className="border-t border-f1-neutral-800 py-2 flex-shrink-0">
          <ul>
            {footerItems.map((item) => (
              <li key={item.path}>
                <Link
                  to={item.path}
                  onClick={onClose}
                  className="flex items-center gap-3 text-xs text-f1-neutral-500 hover:text-f1-neutral-300 hover:bg-f1-neutral-900 border-l-2 border-transparent hover:border-f1-yellow-600 transition-all duration-150 py-2.5 px-4 uppercase tracking-wider"
                >
                  {item.icon}
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </>
  );
};

export default Navigation;
