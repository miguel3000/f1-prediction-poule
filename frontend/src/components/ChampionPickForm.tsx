import { FormEvent, useEffect, useState } from 'react';
import { ChampionInfo, getChampion, saveChampion } from '../services/api';
import { useLang } from '../i18n/LanguageContext';

/**
 * Step 1 of the opening weekend: the drivers' and constructors' champion. Renders nothing when there is
 * no champion pick or it is closed. `onNeeded(true)` while it is open and the player has none, so the
 * race prediction can wait for it (the server refuses it until then).
 */
const ChampionPickForm = ({ onNeeded }: { onNeeded: (needed: boolean) => void }) => {
  const { t, tError, locale } = useLang();
  const [info, setInfo] = useState<ChampionInfo | null>(null);
  const [driver, setDriver] = useState('');
  const [team, setTeam] = useState('');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const show = (data: ChampionInfo) => {
    setInfo(data);
    setDriver(data.pick?.driverOnGrid ? data.pick.driver : '');
    setTeam(data.pick?.team ?? '');
    onNeeded(data.open && !data.pick);
  };

  const load = () =>
    getChampion()
      .then((res) => show(res.data))
      .catch(() => onNeeded(false)); // 404: there is no champion pick to make

  useEffect(() => {
    load();
  }, []);

  // At the deadline the server is asked again, so a page that was left open drops the form and no
  // longer holds the prediction back. Never sooner than 30 s: this device's clock may run ahead.
  useEffect(() => {
    if (!info?.open) return;
    const wait = Math.max(new Date(info.closesAt).getTime() - Date.now(), 30_000);
    const timer = setTimeout(load, wait);
    return () => clearTimeout(timer);
  }, [info]);

  if (!info?.open) return null;

  const pick = info.pick;
  const choosing = !pick || !pick.driverOnGrid || editing;
  const closes = new Date(info.closesAt).toLocaleString(locale, {
    timeZone: 'Europe/Amsterdam',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const { data } = await saveChampion(driver, team);
      setEditing(false);
      show({ ...info, pick: data });
    } catch (err: any) {
      setError(tError(err.response?.data?.error || 'Failed to save your champions'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="mb-4" aria-labelledby="champ-title">
      <div className="flex items-stretch bg-f1-blue">
        <span className="w-10 shrink-0 flex items-center justify-center bg-f1-yellow-500 text-black font-f1-badge font-bold">1</span>
        <div className="flex-1 min-w-0 px-3 py-2 text-white">
          <h2 id="champ-title" className="font-f1 font-bold uppercase tracking-wide text-sm">
            {t('champ.title', { season: info.season })}
          </h2>
          {!choosing && pick && <p className="text-sm break-words">{pick.driver}, {pick.teamName}</p>}
        </div>
        {!choosing && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="shrink-0 px-3 text-xs font-bold uppercase tracking-wider text-f1-yellow-400 hover:underline"
          >
            {t('champ.change')}
          </button>
        )}
      </div>

      {choosing && (
        <form onSubmit={save} className="bg-f1-neutral-900 border border-f1-neutral-800 p-3 space-y-3">
          <p className="text-sm text-white">{t('champ.closes', { when: closes })}</p>
          {pick && !pick.driverOnGrid && (
            <p role="alert" className="text-sm font-bold text-f1-yellow-400">{t('champ.notOnGrid', { driver: pick.driver })}</p>
          )}
          <div>
            <label htmlFor="champ-driver" className="block text-xs uppercase tracking-wide text-white/80 mb-1">
              {t('champ.driver', { n: info.points.driver })}
            </label>
            <select id="champ-driver" required value={driver} onChange={(e) => setDriver(e.target.value)} className="input-f1 w-full py-2 text-sm">
              <option value="" disabled>{t('champ.chooseDriver')}</option>
              {info.drivers.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="champ-team" className="block text-xs uppercase tracking-wide text-white/80 mb-1">
              {t('champ.team', { n: info.points.team })}
            </label>
            <select id="champ-team" required value={team} onChange={(e) => setTeam(e.target.value)} className="input-f1 w-full py-2 text-sm">
              <option value="" disabled>{t('champ.chooseTeam')}</option>
              {info.teams.map((option) => (
                <option key={option.key} value={option.key}>{option.name}</option>
              ))}
            </select>
          </div>
          <button type="submit" disabled={saving || !driver || !team} className="btn-f1-primary w-full sm:w-auto text-sm disabled:opacity-50">
            {saving ? t('champ.saving') : t('champ.save')}
          </button>
          {error && <p role="alert" className="p-3 text-sm font-bold bg-red-900/60 text-red-300">{error}</p>}
        </form>
      )}
    </section>
  );
};

export default ChampionPickForm;
