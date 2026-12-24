import { useEffect, useState } from 'react';
import { getChampionStatus } from '../services/api';

// The season with a champion pick to tell about, or null: then no page mentions it. Null while the
// switch is off and nobody has a pick, so the rule stays unannounced until the owner switches it on.
export const useChampionSeason = (): number | null => {
  const [season, setSeason] = useState<number | null>(null);
  useEffect(() => {
    getChampionStatus()
      .then((res) => setSeason(res.data.season))
      .catch(() => setSeason(null));
  }, []);
  return season;
};
