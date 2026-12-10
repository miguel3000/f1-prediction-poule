import { useContext } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { AuthContext } from '../context/AuthContext';
import LogoMark from './LogoMark';
import LanguageToggle from './LanguageToggle';
import ShareIconButton from './ShareIconButton';
import { useLang, TranslationKey } from '../i18n/LanguageContext';
import { HomeIcon, CheckeredFlagIcon, HelmetIcon, CarIcon, TrophyIcon, PredictionIcon, ChartIcon, NewsIcon, MenuIcon } from './icons';

interface HeaderProps {
  onMoreToggle: () => void;
  moreActive: boolean;
}

const homeLink = { path: '/', label: 'nav.home' as TranslationKey, icon: HomeIcon, end: true };
const memberLinks = [
  { path: '/races', label: 'nav.races' as TranslationKey, icon: CheckeredFlagIcon, end: false },
  { path: '/drivers', label: 'nav.drivers' as TranslationKey, icon: HelmetIcon, end: false },
  { path: '/teams', label: 'nav.teams' as TranslationKey, icon: CarIcon, end: false },
  { path: '/leaderboard', label: 'nav.standings' as TranslationKey, icon: TrophyIcon, end: false },
  { path: '/stats', label: 'nav.stats' as TranslationKey, icon: ChartIcon, end: false },
  { path: '/news', label: 'nav.news' as TranslationKey, icon: NewsIcon, end: false },
];

const Header = ({ onMoreToggle, moreActive }: HeaderProps) => {
  const { user, logout } = useContext(AuthContext);
  const navigate = useNavigate();
  const { t } = useLang();
  const desktopLinks = user ? [homeLink, ...memberLinks] : [homeLink];

  return (
    <header
      className="sticky top-0 z-40 border-b border-f1-neutral-800 backdrop-blur-xl"
      style={{ backgroundColor: 'rgba(22,18,23,0.85)', paddingTop: 'env(safe-area-inset-top)' }}
    >
      <div className="container mx-auto px-4">
        {/* Phones: menu, logo centred in the space between, then language / share / login.
            Desktop (xl): a three-column grid with equal side columns, so the logo is exactly in the
            middle; the page links sit on a second row below. */}
        <div className="flex items-center gap-2 sm:gap-4 h-16 xl:grid xl:grid-cols-[1fr_auto_1fr]">

          {/* Menu — far left. Opens the drawer with everything that is not in the top bar
              (How to Play, FAQ, Rules, About, Privacy, ...). The word MENU shows on desktop
              only; phones keep the icon so the header stays narrow. */}
          <div className="flex items-center justify-start">
            <button
              onClick={onMoreToggle}
              className={`flex-shrink-0 flex items-center justify-center gap-2 h-10 min-w-10 px-2.5 xl:px-3 transition-colors text-f1-yellow-500 ${
                moreActive ? 'bg-f1-blue-dark' : 'bg-f1-blue hover:bg-f1-blue-dark'
              }`}
              aria-label={t('nav.menu')}
              aria-expanded={moreActive}
            >
              <MenuIcon className="w-5 h-5" />
              <span className="hidden xl:inline text-xs font-bold uppercase tracking-wider text-white">{t('nav.menu')}</span>
            </button>
          </div>

          {/* Logo */}
          <div className="flex-1 min-w-0 xl:flex-none flex justify-center">
            <button onClick={() => navigate('/')} className="flex-shrink-0 flex items-center h-10 focus:outline-none select-none" aria-label={t('nav.homeAria')}>
              <LogoMark className="h-7 min-[340px]:h-8 min-[360px]:h-10 w-auto" />
            </button>
          </div>


          {/* User + More */}
          <div className="flex items-center justify-end gap-1.5 sm:gap-3 flex-shrink-0">
            <LanguageToggle />
            <ShareIconButton />
            {user ? (
              <>
                <div
                  className="hidden xl:block text-right cursor-pointer"
                  onClick={() => navigate('/profile')}
                >
                  <p className="text-sm font-bold text-white hover:text-f1-yellow-400 transition-colors leading-tight">{user.nickname}</p>
                  <p className="text-xs text-f1-yellow-500 font-mono font-semibold tabular-nums leading-tight">{user.total_points} {t('common.pts')}</p>
                </div>
                {user.avatar_url ? (
                  <img
                    src={user.avatar_url}
                    alt={user.nickname}
                    className="w-10 h-10 border-2 border-f1-yellow-500 cursor-pointer object-cover"
                    style={{ borderRadius: 0 }}
                    onClick={() => navigate('/profile')}
                  />
                ) : (
                  <div
                    className="w-10 h-10 border border-f1-neutral-700 bg-f1-neutral-850 flex items-center justify-center text-sm font-black cursor-pointer hover:border-f1-yellow-500 transition-colors"
                    onClick={() => navigate('/profile')}
                  >
                    {user.nickname.charAt(0).toUpperCase()}
                  </div>
                )}
                <button
                  onClick={logout}
                  className="hidden xl:block text-xs text-f1-neutral-500 hover:text-f1-yellow-400 transition-colors font-bold uppercase tracking-wider"
                >
                  {t('nav.out')}
                </button>
              </>
            ) : (
              <a href="/auth" className="btn-f1-primary inline-flex items-center h-10 px-2.5 sm:px-5 py-0 text-xs sm:text-sm">
                {t('nav.login')}
              </a>
            )}
          </div>

        </div>

        {/* Desktop persistent nav — no drawer, always visible. Breakpoint is xl
            (not md/lg) so phone/tablet landscape widths, which commonly land in
            the 768-1279px range, keep the compact portrait-style header
            instead of switching to this busy multi-item nav too early. */}
        <nav className="hidden xl:flex items-center justify-center gap-1 h-10 border-t border-f1-neutral-800">
          {desktopLinks.map(({ path, label, icon: Icon, end }) => (
            <NavLink
              key={path}
              to={path}
              end={end}
              className="relative px-2 py-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider transition-colors group"
            >
              {({ isActive }) => (
                <>
                  <Icon className={`w-4 h-4 transition-colors ${isActive ? 'text-f1-yellow-500' : 'text-f1-neutral-500 group-hover:text-f1-neutral-300'}`} />
                  <span className={isActive ? 'text-white' : 'text-f1-neutral-400 group-hover:text-white'}>{t(label)}</span>
                  <span
                    className={`absolute left-2 right-2 -bottom-[1px] h-0.5 transition-all duration-200 ${
                      isActive ? 'bg-f1-yellow-500' : 'bg-transparent'
                    }`}
                  />
                </>
              )}
            </NavLink>
          ))}
          {user && (
            <NavLink
              to="/predictions"
              className="relative px-2 py-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider transition-colors group"
            >
              {({ isActive }) => (
                <>
                  <PredictionIcon className={`w-4 h-4 transition-colors ${isActive ? 'text-f1-yellow-500' : 'text-f1-neutral-500 group-hover:text-f1-neutral-300'}`} />
                  <span className={isActive ? 'text-white' : 'text-f1-neutral-400 group-hover:text-white'}>{t('nav.predictions')}</span>
                  <span
                    className={`absolute left-2 right-2 -bottom-[1px] h-0.5 transition-all duration-200 ${
                      isActive ? 'bg-f1-yellow-500' : 'bg-transparent'
                    }`}
                  />
                </>
              )}
            </NavLink>
          )}
        </nav>
      </div>
    </header>
  );
};

export default Header;
