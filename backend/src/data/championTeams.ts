// The teams a player can pick as constructors' champion, written by hand once a year (decisions.md,
// "Champion picks"). The key is Jolpi's constructorId, so a sponsor rename changes nothing and the final
// standings match directly; the team names on the driver rows are not used (they can change mid-winter).
// A season without a list cannot be switched on.

export interface ChampionTeam {
  key: string;
  name: string;
}

const TEAMS: Record<number, ChampionTeam[]> = {
  // Keys checked against Jolpi's 2026 constructors on 24 December 2026; Jolpi had no 2027 list yet.
  2027: [
    { key: 'alpine', name: 'Alpine' },
    { key: 'aston_martin', name: 'Aston Martin' },
    { key: 'audi', name: 'Audi' },
    { key: 'cadillac', name: 'Cadillac' },
    { key: 'ferrari', name: 'Ferrari' },
    { key: 'haas', name: 'Haas' },
    { key: 'mclaren', name: 'McLaren' },
    { key: 'mercedes', name: 'Mercedes' },
    { key: 'rb', name: 'Racing Bulls' },
    { key: 'red_bull', name: 'Red Bull' },
    { key: 'williams', name: 'Williams' },
  ],
};

export const teamsFor = (season: number): ChampionTeam[] => TEAMS[season] ?? [];
