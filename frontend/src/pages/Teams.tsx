import { useState, useEffect } from 'react';
import { useLang } from '../i18n/LanguageContext';
import { getDriverStandings, getTeamStandings } from '../services/api';
import { teamKey, driverKey } from '../utils/teamKey';
import PageTitle from '../components/PageTitle';

// The line-ups on this page are written by hand for one season, so its points come from that season
// too. When a new season starts, update the line-ups below and this number together.
const LINEUP_SEASON = 2026;

interface DriverStat { points: number; wins: number; number: number }
interface TeamStat { points: number; position: number }

const Teams = () => {
  const { t } = useLang();
  const [driverStats, setDriverStats] = useState<Map<string, DriverStat>>(new Map());
  const [teamStats, setTeamStats] = useState<Map<string, TeamStat>>(new Map());

  // Live points: per driver from our standings, per team from the official
  // constructor standings. If either call fails the page just shows the line-up.
  useEffect(() => {
    getDriverStandings(LINEUP_SEASON)
      .then((res) => {
        const drivers: any[] = res.data.drivers || res.data;
        setDriverStats(
          new Map(drivers.map((d) => [driverKey(d.name), { points: d.total_points, wins: d.wins ?? 0, number: d.driver_number }]))
        );
      })
      .catch(() => undefined);
    getTeamStandings(LINEUP_SEASON)
      .then((res) => {
        setTeamStats(new Map((res.data as any[]).map((x) => [teamKey(x.name), { points: x.points, position: x.position }])));
      })
      .catch(() => undefined);
  }, []);

  const roleLabel = (role: string) =>
    role === 'Race Driver' ? t('teams.roleRace') : role === 'Reserve Driver' ? t('teams.roleReserve') : role === 'Test Driver' ? t('teams.roleTest') : role;

  const teams = [
    {
      name: 'McLaren',
      // McLaren's actual livery color — literal hex, not the app's f1-yellow
      // brand token (this used to coincidentally share that token's old pink value).
      color: 'bg-[#E6007E]',
      textColor: 'text-[#FF40A0]',
      borderColor: 'border-[#E6007E]/50',
      engine: 'Mercedes',
      drivers: [
        { number: 4, name: 'Lando Norris', role: 'Race Driver' },
        { number: 81, name: 'Oscar Piastri', role: 'Race Driver' },
      ],
      reserves: [
        { name: 'Pato O\'Ward', role: 'Reserve Driver' },
        { name: 'Gabriel Fornaroli', role: 'Reserve Driver' },
      ],
    },
    {
      name: 'Ferrari',
      color: 'bg-red-600',
      textColor: 'text-red-500',
      borderColor: 'border-red-500/50',
      engine: 'Ferrari',
      drivers: [
        { number: 16, name: 'Charles Leclerc', role: 'Race Driver' },
        { number: 44, name: 'Lewis Hamilton', role: 'Race Driver' },
      ],
      reserves: [
        { name: 'Antonio Giovinazzi', role: 'Reserve Driver' },
      ],
    },
    {
      name: 'Red Bull Racing',
      color: 'bg-blue-700',
      textColor: 'text-blue-400',
      borderColor: 'border-blue-500/50',
      engine: 'Red Bull Powertrains',
      drivers: [
        { number: 1, name: 'Max Verstappen', role: 'Race Driver' },
        { number: 6, name: 'Isack Hadjar', role: 'Race Driver' },
      ],
      reserves: [
        { name: 'Yuki Tsunoda', role: 'Reserve Driver' },
      ],
    },
    {
      name: 'Mercedes',
      color: 'bg-teal-400',
      textColor: 'text-teal-400',
      borderColor: 'border-teal-400/50',
      engine: 'Mercedes',
      drivers: [
        { number: 63, name: 'George Russell', role: 'Race Driver' },
        { number: 12, name: 'Kimi Antonelli', role: 'Race Driver' },
      ],
      reserves: [
        { name: 'Frederik Vesti', role: 'Reserve Driver' },
      ],
    },
    {
      name: 'Aston Martin',
      color: 'bg-green-600',
      textColor: 'text-green-500',
      borderColor: 'border-green-500/50',
      engine: 'Honda',
      drivers: [
        { number: 14, name: 'Fernando Alonso', role: 'Race Driver' },
        { number: 18, name: 'Lance Stroll', role: 'Race Driver' },
      ],
      reserves: [
        { name: 'Jak Crawford', role: 'Reserve Driver' },
      ],
    },
    {
      name: 'Alpine',
      color: 'bg-pink-500',
      textColor: 'text-pink-400',
      borderColor: 'border-pink-500/50',
      engine: 'Renault',
      drivers: [
        { number: 10, name: 'Pierre Gasly', role: 'Race Driver' },
        { number: 43, name: 'Franco Colapinto', role: 'Race Driver' },
      ],
      reserves: [
        { name: 'Paul Aron', role: 'Reserve Driver' },
      ],
    },
    {
      name: 'Williams',
      color: 'bg-blue-500',
      textColor: 'text-blue-400',
      borderColor: 'border-blue-400/50',
      engine: 'Mercedes',
      drivers: [
        { number: 23, name: 'Alexander Albon', role: 'Race Driver' },
        { number: 55, name: 'Carlos Sainz', role: 'Race Driver' },
      ],
      reserves: [
        { name: 'Luke Browning', role: 'Reserve Driver' },
      ],
    },
    {
      name: 'Racing Bulls',
      color: 'bg-blue-900',
      textColor: 'text-blue-300',
      borderColor: 'border-blue-400/50',
      engine: 'Red Bull Powertrains',
      drivers: [
        { number: 30, name: 'Liam Lawson', role: 'Race Driver' },
        { number: 36, name: 'Arvid Lindblad', role: 'Race Driver' },
      ],
      reserves: [
        { name: 'Ayumu Iwasa', role: 'Reserve Driver' },
      ],
    },
    {
      name: 'Audi',
      color: 'bg-green-500',
      textColor: 'text-green-400',
      borderColor: 'border-green-400/50',
      engine: 'Ferrari',
      drivers: [
        { number: 27, name: 'Nico Hulkenberg', role: 'Race Driver' },
        { number: 5, name: 'Gabriel Bortoleto', role: 'Race Driver' },
      ],
      reserves: [
        { name: 'TBA', role: 'Reserve Driver' },
      ],
    },
    {
      name: 'Haas F1 Team',
      color: 'bg-gray-100',
      textColor: 'text-gray-300',
      borderColor: 'border-gray-400/50',
      engine: 'Ferrari',
      drivers: [
        { number: 31, name: 'Esteban Ocon', role: 'Race Driver' },
        { number: 87, name: 'Oliver Bearman', role: 'Race Driver' },
      ],
      reserves: [
        { name: 'Ryo Hirakawa', role: 'Reserve Driver' },
      ],
    },
    {
      name: 'Cadillac F1 Team',
      color: 'bg-yellow-500',
      textColor: 'text-yellow-400',
      borderColor: 'border-yellow-500/50',
      engine: 'Ferrari',
      isNew: true,
      drivers: [
        { number: 11, name: 'Sergio Perez', role: 'Race Driver' },
        { number: 77, name: 'Valtteri Bottas', role: 'Race Driver' },
      ],
      reserves: [
        { name: 'Zhou Guanyu', role: 'Reserve Driver' },
        { name: 'Colton Herta', role: 'Test Driver' },
      ],
    },
  ];

  const ranked = teams
    .map((team) => ({ ...team, stat: teamStats.get(teamKey(team.name)) }))
    .sort((a, b) => (a.stat?.position ?? 99) - (b.stat?.position ?? 99));

  return (
    <div className="max-w-6xl mx-auto">
      <PageTitle className="mb-2 text-center">
        {t('teams.title', { year: LINEUP_SEASON })}
      </PageTitle>
      <p className="text-center text-white mb-8">
        {t('teams.subtitle')}
      </p>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {ranked.map((team) => (
          <div
            key={team.name}
            className={`bg-f1-neutral-800 overflow-hidden border ${team.borderColor}`}
          >
            {/* Team Header */}
            <div className={`${team.color} px-5 py-3 flex items-center justify-between gap-3`}>
              <div className="flex items-center gap-3 min-w-0">
                {team.stat && (
                  <span className="font-f1-badge font-bold text-white/80">{team.stat.position}</span>
                )}
                <h2 className="text-xl font-bold text-white truncate">{team.name}</h2>
              </div>
              <div className="flex items-center gap-3 flex-shrink-0">
                {team.isNew && (
                  <span className="text-xs bg-white/20 px-2 py-1 text-white font-semibold">
                    {t('teams.new')}
                  </span>
                )}
                {team.stat && (
                  <span className="font-f1-badge font-bold text-white">
                    {team.stat.points} {t('teams.pts')}
                  </span>
                )}
              </div>
            </div>

            <div className="p-5">
              {/* Engine */}
              <div className="mb-4 text-sm">
                <span className="text-white">{t('teams.powerUnit')} </span>
                <span className={team.textColor}>{team.engine}</span>
              </div>

              {/* Race Drivers */}
              <div className="mb-4">
                <h3 className="text-sm font-semibold text-white mb-2 uppercase tracking-wide">
                  {t('teams.raceDrivers')}
                </h3>
                <div className="space-y-2">
                  {team.drivers.map((driver) => (
                    <div
                      key={driver.number}
                      className="flex items-center gap-3 bg-f1-neutral-700/50 p-3"
                    >
                      <span className={`text-2xl font-bold ${team.textColor} w-12 text-center`}>
                        #{driverStats.get(driverKey(driver.name))?.number ?? driver.number}
                      </span>
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold text-white">{driver.name}</p>
                        <p className="text-xs text-white">{roleLabel(driver.role)}</p>
                      </div>
                      {driverStats.get(driverKey(driver.name)) && (
                        <div className="text-right flex-shrink-0">
                          <p className={`font-bold ${team.textColor}`}>
                            {driverStats.get(driverKey(driver.name))!.points} {t('teams.pts')}
                          </p>
                          {driverStats.get(driverKey(driver.name))!.wins > 0 && (
                            <p className="text-xs text-white/70">
                              {driverStats.get(driverKey(driver.name))!.wins} {driverStats.get(driverKey(driver.name))!.wins === 1 ? t('teams.win') : t('teams.wins')}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Reserve Drivers */}
              {team.reserves && team.reserves.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold text-white mb-2 uppercase tracking-wide">
                    {t('teams.reserves')}
                  </h3>
                  <div className="space-y-2">
                    {team.reserves.map((driver, index) => (
                      <div
                        key={index}
                        className="flex items-center gap-3 bg-f1-neutral-700/30 p-2 border border-f1-neutral-700"
                      >
                        <span className="text-white text-sm w-12 text-center">-</span>
                        <div>
                          <p className="font-medium text-white">{driver.name}</p>
                          <p className="text-xs text-white/70">{roleLabel(driver.role)}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Footer note */}
      <div className="mt-8 text-center text-sm text-white">
        <p>{t('teams.note')}</p>
        <p className="mt-2">
          {t('teams.sources')}{' '}
          <a
            href="https://www.formula1.com/en/teams"
            target="_blank"
            rel="noopener noreferrer"
            className="text-f1-yellow-500 hover:underline"
          >
            Formula1.com
          </a>
          {' | '}
          <a
            href="https://www.the-race.com/formula-1/f1-2026-entry-list-driver-numbers-chassis-engines/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-f1-yellow-500 hover:underline"
          >
            The Race
          </a>
        </p>
      </div>
    </div>
  );
};

export default Teams;
