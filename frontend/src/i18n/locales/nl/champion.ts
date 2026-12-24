import type { champion as en_champion } from '../en/champion';

export const champion: Record<keyof typeof en_champion, string> = {
  'champ.title': 'Jouw kampioenen {season}',
  'champ.titleOther': 'Kampioenen {season}',
  'champ.step2': 'Je voorspelling',
  'champ.driver': 'Wereldkampioen coureurs ({n} punten)',
  'champ.team': 'Wereldkampioen constructeurs ({n} punten)',
  'champ.driverShort': 'Coureur',
  'champ.teamShort': 'Team',
  'champ.chooseDriver': 'Kies een coureur',
  'champ.chooseTeam': 'Kies een team',
  'champ.closes': 'Je kunt je keuze aanpassen tot {when}, Nederlandse tijd.',
  'champ.save': 'Kampioenen opslaan',
  'champ.saving': 'Opslaan...',
  'champ.change': 'Wijzig',
  'champ.first': 'Kies eerst je kampioenen',
  'champ.notOnGrid': '{driver} rijdt niet meer mee. Kies opnieuw.',
};
