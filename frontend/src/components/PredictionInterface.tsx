import { useState, useEffect, useCallback, useContext } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { DndProvider, useDrag, useDrop } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import { TouchBackend } from 'react-dnd-touch-backend';
import { getQualifyingOrder, submitPrediction, getPrediction } from '../services/api';
import { haptics } from '../utils/haptics';
import { getTeamColor } from '../utils/teamColors';
import { AuthContext } from '../context/AuthContext';
import { useLang } from '../i18n/LanguageContext';
import LockCountdown from './LockCountdown';
import { CheckeredFlagIcon } from './icons';
import { lockTimeOf } from '../utils/predictionLock';

const isTouchDevice = () => 'ontouchstart' in window || navigator.maxTouchPoints > 0;
const DndBackend = isTouchDevice() ? TouchBackend : HTML5Backend;
const backendOptions = isTouchDevice() ? {
  enableMouseEvents: true,
  delayTouchStart: 120,
  touchSlop: 8,
} : {};

interface Driver {
  id: number;
  driver_number: number;
  name: string;
  name_acronym?: string;
  team: string;
  image_url?: string;
  position?: number;
  q1?: string;
  q2?: string;
  q3?: string;
}

interface DragItem {
  driver: Driver;
  source: 'qualifying' | 'grid';
  sourceIndex?: number;
}

const ItemType = 'DRIVER';

const acronym = (driver: Driver) =>
  driver.name_acronym || driver.name.split(' ').pop()?.substring(0, 3).toUpperCase() || '???';

const lastName = (driver: Driver) => driver.name.split(' ').pop() || driver.name_acronym || '???';

// ── Driver number badge + name bar — the era's core motif: a flat yellow
// square with the car number, immediately followed by a blue bar carrying
// the surname as large as the row allows. Replaces driver photos entirely.
const DriverChip = ({ driver, big = false, trailing }: { driver: Driver; big?: boolean; trailing?: React.ReactNode }) => (
  <>
    <div className={`${big ? 'w-9' : 'w-8'} h-full flex-shrink-0 bg-f1-yellow-500 flex items-center justify-center`}>
      <span className={`font-f1-badge font-bold text-black tabular-nums ${big ? 'text-xs min-[360px]:text-sm' : 'text-[11px] min-[360px]:text-xs'}`}>
        {driver.driver_number}
      </span>
    </div>
    <div className="flex-1 min-w-0 h-full bg-f1-blue flex items-center px-1.5 min-[360px]:px-2 gap-1">
      <span className={`flex-1 min-w-0 font-f1 font-black text-white uppercase tracking-wide truncate leading-none ${big ? 'text-base sm:text-lg' : 'text-[13px] sm:text-sm'}`}>
        {/* 3-letter code on phones narrower than 340 px, where a surname does not fit */}
        <span className="min-[340px]:hidden">{acronym(driver)}</span>
        <span className="hidden min-[340px]:inline">{lastName(driver)}</span>
      </span>
      {trailing}
    </div>
  </>
);

// ── Driver card (left column) ──────────────────────────────────────────────
interface QualifyingDriverCardProps {
  driver: Driver;
  isSelected: boolean;
  onTap: (driver: Driver) => void;
}

const QualifyingDriverCard = ({ driver, isSelected, onTap }: QualifyingDriverCardProps) => {
  const [{ isDragging }, drag] = useDrag({
    type: ItemType,
    item: () => { haptics.light(); return { driver, source: 'qualifying' as const }; },
    canDrag: !isSelected,
    collect: (m) => ({ isDragging: m.isDragging() }),
  });

  const teamColor = getTeamColor(driver.team);

  return (
    <div
      ref={drag}
      onClick={() => !isSelected && onTap(driver)}
      className={`
        flex items-stretch h-10 border-l-4 transition-all select-none
        ${teamColor.border}
        ${isSelected
          ? 'opacity-30 cursor-default'
          : isDragging
          ? 'opacity-40'
          : 'active:scale-[0.98] cursor-grab'}
      `}
    >
      <DriverChip driver={driver} big />

      <div className="w-6 flex-shrink-0 bg-f1-neutral-850 flex items-center justify-center">
        {isSelected
          ? <span className="text-green-400 text-sm font-bold">✓</span>
          : <span className="text-white text-lg font-light">+</span>
        }
      </div>
    </div>
  );
};

// ── Grid slot (right column) ───────────────────────────────────────────────
interface GridSlotProps {
  position: number;
  driver: Driver | null;
  onDrop: (item: DragItem, targetPosition: number) => void;
  onDragStart: (position: number) => void;
  onTap: (position: number) => void;
  onClear: (position: number) => void;
  isHeld?: boolean;
  hasHeld?: boolean;
}

const GridSlot = ({ position, driver, onDrop, onDragStart, onTap, onClear, isHeld, hasHeld }: GridSlotProps) => {
  const { t } = useLang();
  const [{ isDragging }, drag] = useDrag({
    type: ItemType,
    item: () => { haptics.light(); onDragStart(position); return { driver, source: 'grid' as const, sourceIndex: position - 1 }; },
    canDrag: !!driver && !isHeld,
    collect: (m) => ({ isDragging: m.isDragging() }),
  });

  const [{ isOver, canDrop }, drop] = useDrop({
    accept: ItemType,
    drop: (item: DragItem) => { haptics.success(); onDrop(item, position); },
    collect: (m) => ({ isOver: m.isOver(), canDrop: m.canDrop() }),
  });

  const ref = useCallback((node: HTMLDivElement | null) => { drag(node); drop(node); }, [drag, drop]);
  const teamColor = driver ? getTeamColor(driver.team) : null;

  const posColor = position === 1 ? 'text-yellow-400' :
    position === 2 ? 'text-gray-300' :
    position === 3 ? 'text-f1-yellow-400' :
    'text-white';

  const slotClass = isHeld
    ? 'border-f1-yellow-500 bg-f1-yellow-900/20 ring-1 ring-f1-yellow-500/40 opacity-75 cursor-pointer'
    : isOver && canDrop
    ? 'border-f1-yellow-500 bg-f1-yellow-500/10 scale-[1.02]'
    : isDragging
    ? 'opacity-40 border-f1-yellow-500 scale-95 bg-f1-neutral-850'
    : hasHeld
    ? driver && teamColor
      ? `${teamColor.border} bg-f1-neutral-850/80 cursor-pointer ring-1 ring-f1-yellow-500/20`
      : 'border-dashed border-f1-neutral-500 bg-f1-neutral-850/20 cursor-pointer'
    : driver && teamColor
    ? `${teamColor.border} bg-f1-neutral-850/80 cursor-grab active:scale-95`
    : 'border-dashed border-f1-neutral-700 bg-f1-neutral-900/40';

  return (
    <div className="flex items-center gap-1 w-full">
      <span className={`text-xs w-5 text-center tabular-nums font-black flex-shrink-0 ${posColor}`}>
        {position}
      </span>
      <div
        ref={ref}
        onClick={() => onTap(position)}
        className={`flex-1 min-w-0 overflow-hidden h-11 border-l-4 flex items-stretch transition-all ${slotClass}`}
      >
        {driver ? (
          <DriverChip
            driver={driver}
            trailing={
              <>
                {isHeld && <span className="text-f1-yellow-300 text-xs flex-shrink-0">↕</span>}
                <button
                  onClick={(e) => { e.stopPropagation(); onClear(position); }}
                  className="text-white/60 hover:text-red-300 text-xs px-0.5 flex-shrink-0 leading-none"
                  aria-label={t('predict.removeAria', { name: lastName(driver), pos: position })}
                >✕</button>
              </>
            }
          />
        ) : (
          <span className={`m-auto text-[11px] tracking-wider uppercase ${hasHeld ? 'text-f1-yellow-600' : 'text-white'}`}>
            {hasHeld ? t('predict.placeHere') : t('predict.empty')}
          </span>
        )}
      </div>
    </div>
  );
};

// ── Remove zone ────────────────────────────────────────────────────────────
interface RemoveZoneProps { onDrop: (item: DragItem) => void; children: React.ReactNode; }

const RemoveZone = ({ onDrop, children }: RemoveZoneProps) => {
  const [{ isOver, canDrop }, drop] = useDrop({
    accept: ItemType,
    drop: (item: DragItem) => { if (item.source === 'grid') onDrop(item); },
    canDrop: (item: DragItem) => item.source === 'grid',
    collect: (m) => ({ isOver: m.isOver(), canDrop: m.canDrop() }),
  });

  return (
    <div ref={drop} className={`transition-all ${isOver && canDrop ? 'ring-2 ring-f1-yellow-500 bg-f1-yellow-900/20' : ''}`}>
      {children}
    </div>
  );
};

// ── Main component ─────────────────────────────────────────────────────────
// blockedReason: submitting waits for something else (the champion picks of the opening weekend).
interface PredictionInterfaceProps { raceId: number; raceDate?: string; round?: number; blockedReason?: string; }

const PredictionInterface = ({ raceId, raceDate, round, blockedReason }: PredictionInterfaceProps) => {
  const navigate = useNavigate();
  const { user } = useContext(AuthContext);
  const { t, tError } = useLang();
  const [qualifyingDrivers, setQualifyingDrivers] = useState<Driver[]>([]);
  const [predictions, setPredictions] = useState<(Driver | null)[]>(Array(10).fill(null));
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState('');
  const [hasQualifyingResults, setHasQualifyingResults] = useState(false);
  const [orderSource, setOrderSource] = useState<string>('');
  const [showQualiDetails, setShowQualiDetails] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [lockNoticeDismissed, setLockNoticeDismissed] = useState(false);
  const [heldIndex, setHeldIndex] = useState<number | null>(null);
  const [dnfPick, setDnfPick] = useState<number | ''>('');

  const checkLockState = useCallback(() => {
    if (!raceDate) return;
    setIsLocked(new Date() >= lockTimeOf(raceDate));
  }, [raceDate]);

  useEffect(() => {
    checkLockState();
    const timer = setInterval(checkLockState, 30_000);
    return () => clearInterval(timer);
  }, [checkLockState]);

  useEffect(() => { fetchData(); }, [raceId]);

  // Until the real starting grid is known (about an hour before the start) the list follows the
  // qualifying order. In the last 3 hours, check every 2 minutes so a page that is already open
  // switches to the grid by itself; the picks already made stay where they are.
  useEffect(() => {
    if (!raceDate || isLocked || orderSource === 'grid' || orderSource === 'sprint_grid') return;
    const timer = setInterval(async () => {
      if (new Date(raceDate).getTime() - Date.now() > 3 * 3600_000) return;
      try {
        const { data } = await getQualifyingOrder(raceId);
        if (data.source === 'grid' || data.source === 'sprint_grid') {
          setQualifyingDrivers(data.drivers);
          setOrderSource(data.source);
          setHasQualifyingResults(true);
        }
      } catch { /* try again at the next tick */ }
    }, 120_000);
    return () => clearInterval(timer);
  }, [raceDate, raceId, isLocked, orderSource]);

  const fetchData = async () => {
    try {
      const qualifyingResponse = await getQualifyingOrder(raceId);
      const { drivers, source, hasQualifyingResults: hasQuali } = qualifyingResponse.data;
      setQualifyingDrivers(drivers);
      setOrderSource(source || '');
      setHasQualifyingResults(hasQuali || false);

      try {
        const predictionResponse = await getPrediction(raceId);
        const existing = predictionResponse.data;
        const loaded: (Driver | null)[] = [];
        for (let i = 1; i <= 10; i++) {
          const driverId = existing[`position_${i}`];
          loaded.push(driverId ? drivers.find((d: Driver) => d.id === driverId) || null : null);
        }
        setPredictions(loaded);
        setDnfPick(existing.dnf_pick ?? '');
      } catch { /* no existing prediction */ }

      setLoading(false);
    } catch (error) {
      console.error('Failed to fetch data:', error);
      setLoading(false);
    }
  };

  const selectedIds = new Set(predictions.filter(Boolean).map(d => d!.id));

  const handleTapDriver = (driver: Driver) => {
    const firstEmpty = predictions.findIndex(d => d === null);
    if (firstEmpty === -1) return;
    haptics.selection();
    const next = [...predictions];
    next[firstEmpty] = driver;
    setPredictions(next);
  };

  const handleTapGridSlot = (position: number) => {
    const idx = position - 1;
    if (heldIndex === null) {
      if (predictions[idx]) {
        haptics.light();
        setHeldIndex(idx);
      }
    } else if (heldIndex === idx) {
      haptics.light();
      setHeldIndex(null);
    } else {
      haptics.success();
      const next = [...predictions];
      [next[heldIndex], next[idx]] = [next[idx], next[heldIndex]];
      setPredictions(next);
      setHeldIndex(null);
    }
  };

  const handleDrop = (item: DragItem, targetPosition: number) => {
    const next = [...predictions];
    const targetIndex = targetPosition - 1;

    if (item.source === 'qualifying') {
      if (next[targetIndex]) {
        const emptyIndex = next.findIndex(d => d === null);
        if (emptyIndex !== -1) next[emptyIndex] = next[targetIndex];
      }
      next[targetIndex] = item.driver;
    } else if (item.source === 'grid' && item.sourceIndex !== undefined) {
      const src = item.sourceIndex;
      if (src !== targetIndex) {
        [next[targetIndex], next[src]] = [next[src], next[targetIndex]];
      }
    }
    setPredictions(next);
  };

  const handleRemoveFromGrid = (item: DragItem) => {
    if (item.sourceIndex !== undefined) {
      const next = [...predictions];
      next[item.sourceIndex] = null;
      setPredictions(next);
    }
  };

  const handleClearSlot = (position: number) => {
    const idx = position - 1;
    const next = [...predictions];
    next[idx] = null;
    setPredictions(next);
    if (heldIndex === idx) setHeldIndex(null);
  };

  const handleSubmit = async () => {
    if (predictions.some(d => d === null)) { setMessage(t('predict.fillAll10')); return; }
    if (dnfPick === '') { setMessage(t('predict.retirementRequired')); return; }
    setSubmitting(true);
    setMessage('');
    try {
      await submitPrediction(raceId, predictions.map(d => d!.id), dnfPick);
      setShowConfirmModal(true);
    } catch (error: any) {
      setMessage(tError(error.response?.data?.error || 'Failed to submit prediction'));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <div className="text-center py-8 text-white">{t('common.loading')}</div>;

  const filledCount = predictions.filter(Boolean).length;
  const orderLabel =
    orderSource === 'grid' || orderSource === 'sprint_grid' ? t('predict.orderGrid') :
    orderSource === 'qualifying' ? t('predict.orderQualifying') :
    orderSource === 'previous_race' ? t('predict.orderPrevRace') : t('predict.orderChampionship');

  return (
    <DndProvider backend={DndBackend} options={backendOptions}>
      {/* Confirmation modal */}
      {showConfirmModal && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
          <div className="bg-f1-neutral-900 border border-f1-yellow-500/50 max-w-sm w-full p-8 text-center shadow-2xl">
            <div className="w-16 h-16 bg-green-600 flex items-center justify-center mx-auto mb-4">
              <svg className="w-8 h-8 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <h2 className="text-2xl font-black text-white mb-2 uppercase tracking-widest">{t('predict.confirmedTitle')}</h2>
            <p className="text-white text-sm mb-1">{t('predict.saved')}</p>
            {user?.email && (
              <p className="text-white text-sm mb-6">
                {t('predict.emailSentPre')}<span className="text-white font-semibold">{user.email}</span>.
              </p>
            )}
            <button
              onClick={() => setShowConfirmModal(false)}
              className="w-full py-3 bg-f1-yellow-500 hover:brightness-110 text-black font-black text-sm tracking-widest uppercase active:scale-95 transition-all"
            >
              {t('predict.close')}
            </button>
          </div>
        </div>
      )}

      {/* Deadline overlay */}
      {isLocked && !lockNoticeDismissed && (
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center z-40 p-4">
          <div className="bg-f1-neutral-900 border border-f1-yellow-500/50 max-w-sm w-full p-8 text-center shadow-2xl">
            <CheckeredFlagIcon className="w-12 h-12 mx-auto mb-4 text-f1-yellow-500" />
            <h2 className="text-2xl font-black text-f1-yellow-500 mb-3 uppercase tracking-widest">{t('predict.closedTitle')}</h2>
            <p className="text-white text-sm">
              {t('predict.closedText')}
            </p>
            <p className="text-white text-xs mt-4">{t('predict.closedView')}</p>
            <button
              onClick={() => setLockNoticeDismissed(true)}
              className="w-full py-3 mt-6 bg-f1-yellow-500 hover:brightness-110 text-black font-black text-sm tracking-widest uppercase active:scale-95 transition-all"
            >
              {t('predict.close')}
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3">

        {raceDate && <LockCountdown raceDate={raceDate} kind="race" />}

        {/* Practice results — handy to check before locking in a pick */}
        {round !== undefined && (
          <Link
            to={`/stats?round=${round}`}
            className="text-center text-xs font-bold text-f1-yellow-500 uppercase tracking-wider hover:underline py-3"
          >
            {t('predict.fpLink')}
          </Link>
        )}

        {/* Column headers */}
        <div className="grid grid-cols-2 gap-2 px-1">
          <div>
            <div className="flex flex-wrap items-center gap-x-2">
              <p className="text-[11px] font-bold text-f1-yellow-500 uppercase tracking-widest">{orderLabel}</p>
              {!hasQualifyingResults && (
                <button
                  onClick={fetchData}
                  className="text-[11px] text-white transition-colors whitespace-nowrap py-3 -my-3"
                  title={t('predict.refreshTitle')}
                >
                  {t('predict.refresh')}
                </button>
              )}
            </div>
            {hasQualifyingResults && (
              <button
                onClick={() => setShowQualiDetails(!showQualiDetails)}
                className="text-[11px] text-green-400 flex items-center gap-1 mt-0.5"
              >
                <span className="w-1.5 h-1.5 bg-green-500 inline-block" />
                {showQualiDetails ? t('predict.hideTimes') : t('predict.lapTimes')}
              </button>
            )}
          </div>
          <div className="flex items-start justify-between">
            <p className="text-[11px] font-bold text-f1-yellow-500 uppercase tracking-widest">{t('predict.yourGrid')}</p>
            <span className="text-[11px] text-white font-bold tabular-nums">{filledCount}/10</span>
          </div>
        </div>

        {/* Qualifying times panel */}
        {hasQualifyingResults && showQualiDetails && (
          <div className="bg-f1-neutral-950 border border-f1-neutral-800 p-3 text-xs max-h-[180px] overflow-y-auto">
            <div className="grid grid-cols-[20px_1fr_auto] gap-x-2 gap-y-1">
              {qualifyingDrivers.map((d) => (
                <div key={d.id} className="contents">
                  <span className="text-white font-mono">{d.position ? `P${d.position}` : '–'}</span>
                  <span className="font-f1 font-bold text-white">{acronym(d)}</span>
                  <span className="text-green-400 font-mono">{d.q3 || d.q2 || d.q1 || '—'}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Hint */}
        <p className="text-center text-[11px] text-white tracking-wider uppercase">
          {heldIndex !== null
            ? t('predict.hintHeld')
            : t('predict.hint')}
        </p>

        {/* Two-column area */}
        <div className="grid grid-cols-2 gap-2">

          {/* Left: driver list */}
          <RemoveZone onDrop={handleRemoveFromGrid}>
            <div className="space-y-1 max-h-[520px] overflow-y-auto pr-0.5">
              {qualifyingDrivers.map((driver) => (
                <QualifyingDriverCard
                  key={driver.id}
                  driver={driver}
                  isSelected={selectedIds.has(driver.id)}
                  onTap={handleTapDriver}
                />
              ))}
            </div>
          </RemoveZone>

          {/* Right: grid / timing tower */}
          <div className="bg-f1-neutral-900 py-2 px-2 border border-f1-neutral-800 flex flex-col gap-1">
            {/* Holding dock */}
            <div className={`h-9 flex items-stretch border transition-all ${
              heldIndex !== null
                ? 'border-f1-yellow-500/50'
                : 'border-dashed border-f1-neutral-700/40 bg-transparent'
            }`}>
              {heldIndex !== null && predictions[heldIndex] ? (
                <DriverChip
                  driver={predictions[heldIndex]!}
                  trailing={
                    <button
                      onClick={() => setHeldIndex(null)}
                      className="text-white/60 hover:text-white text-xs px-1 flex-shrink-0 leading-none"
                    >✕</button>
                  }
                />
              ) : (
                <span className="m-auto text-white text-[11px] tracking-wider uppercase">{t('predict.hold')}</span>
              )}
            </div>
            <div className="border-t border-f1-neutral-800" />
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((position) => (
              <GridSlot
                key={position}
                position={position}
                driver={predictions[position - 1]}
                onDrop={(item, pos) => { setHeldIndex(null); handleDrop(item, pos); }}
                onDragStart={(pos) => { if (heldIndex === pos - 1) setHeldIndex(null); }}
                onTap={handleTapGridSlot}
                onClear={handleClearSlot}
                isHeld={heldIndex === position - 1}
                hasHeld={heldIndex !== null}
              />
            ))}
          </div>
        </div>

        {/* Progress bar */}
        <div className="w-full h-1 bg-f1-neutral-800 overflow-hidden">
          <div
            className="h-full bg-f1-yellow-500 transition-all duration-300"
            style={{ width: `${(filledCount / 10) * 100}%` }}
          />
        </div>

        {/* First retirement bonus pick */}
        <div className="bg-f1-neutral-900 border border-f1-neutral-800 px-3 py-2.5">
          <label htmlFor="dnf-pick" className="flex items-center justify-between text-[11px] font-bold text-f1-yellow-500 uppercase tracking-widest mb-1.5">
            <span>{t('predict.firstRetirement')}</span>
            <span className="text-white normal-case font-normal tracking-normal">{t('predict.bonus')}</span>
          </label>
          <select
            id="dnf-pick"
            required
            value={dnfPick}
            onChange={(e) => setDnfPick(e.target.value === '' ? '' : Number(e.target.value))}
            className="w-full bg-f1-neutral-950 border border-f1-neutral-700 text-white text-sm px-3 py-2 focus:outline-none focus:border-f1-yellow-500"
          >
            <option value="" disabled>{t('predict.noPick')}</option>
            {qualifyingDrivers.map((driver) => (
              <option key={driver.id} value={driver.id}>{driver.name}</option>
            ))}
          </select>
        </div>

        {/* Submit */}
        {blockedReason && <p className="text-center text-sm font-bold text-f1-yellow-400">{blockedReason}</p>}
        <button
          onClick={handleSubmit}
          disabled={submitting || filledCount < 10 || dnfPick === '' || !!blockedReason}
          className={`w-full py-3.5 font-black text-sm tracking-widest uppercase transition-all ${
            filledCount < 10 || dnfPick === '' || blockedReason
              ? 'bg-f1-neutral-800 text-white cursor-not-allowed'
              : 'bg-f1-yellow-500 hover:brightness-110 text-black active:scale-95'
          }`}
        >
          {submitting ? t('predict.submitting') : filledCount < 10 ? t('predict.slotsRemaining', { n: 10 - filledCount }) : dnfPick === '' ? t('predict.chooseRetirement') : t('predict.confirm')}
        </button>

        <button
          onClick={() => navigate('/predictions')}
          className="w-full py-3 font-bold text-sm text-white bg-f1-neutral-850 active:scale-95 tracking-wider uppercase"
        >
          {t('predict.viewAll')}
        </button>

        {message && (
          <div className={`p-3 text-sm text-center font-bold ${
            message.includes('success') ? 'bg-green-900/60 text-green-300' : 'bg-red-900/60 text-red-300'
          }`}>
            {message}
          </div>
        )}
      </div>
    </DndProvider>
  );
};

export default PredictionInterface;
