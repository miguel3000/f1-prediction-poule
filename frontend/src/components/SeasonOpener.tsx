import { useEffect, useState } from 'react';
import Banner from './Banner';
import { getSeasonOpener, type SeasonOpener as Opener } from '../services/api';

// Countdown to lights out of next season's first race, the same signage stack as the race weekend
// countdown. Shown between seasons, while our own calendar has no race to come. Renders nothing when the
// server has no opener (404) or the request fails: the page is complete without it.
const SeasonOpener = () => {
  const [opener, setOpener] = useState<Opener | null>(null);

  useEffect(() => {
    getSeasonOpener()
      .then((res) => setOpener(res.data))
      .catch(() => {});
  }, []);

  if (!opener) return null;

  return (
    <div className="mt-8" data-testid="season-opener">
      <Banner
        nextRaceDate={new Date(opener.race_start)}
        nextRaceName={opener.race_name}
        season={opener.season}
      />
    </div>
  );
};

export default SeasonOpener;
