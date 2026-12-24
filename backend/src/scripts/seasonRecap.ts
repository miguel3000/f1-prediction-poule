import dotenv from 'dotenv';
dotenv.config();

import { computeSeason, freezeSeason, latestFrozenSeason, unfinishedRaces, Snapshot } from '../services/seasonRecapService';
import { recapMailStatus, sendSeasonRecaps, sendSeasonRecapTest } from '../services/seasonRecapMail';
import { parseRecapArgs } from '../utils/seasonRecapArgs';
import { championReport } from '../services/championScoring';

// The end of a season, by hand (decisions.md, "Season wrap-up"). Once a year, never from cron.
//
//   node dist/scripts/seasonRecap.js --season 2026                    dry run: what would be frozen
//   node dist/scripts/seasonRecap.js --season 2026 --freeze           freeze it: the podium goes live
//   node dist/scripts/seasonRecap.js --season 2026 --freeze --replace compute again (only before any mail)
//   node dist/scripts/seasonRecap.js --season 2026 --test             the mail, to ADMIN_EMAIL only
//        [--as "Nickname"] [--lang en|nl]                             with that player's numbers
//   node dist/scripts/seasonRecap.js --season 2026 --send             mail every player who has not had it
//        [--only "Nickname,Other"]
//
// With champion picks, the dry run shows the champions read from Jolpi, what they match and who picked
// what. A dry run and --freeze take --champion-driver "Name,Other spelling" and --champion-team key
// (data/championTeams) when that match is wrong or missing.
//
// --send mails real players: only after the owner has said yes. Output names players by nickname only.

const print = (s: Snapshot) => {
  console.log(`${s.season}: ${s.mainRaces} Grands Prix, ${s.sprintRaces} sprints, ${s.players.length} players with a recap`);
  console.log('\nFinal standings (main poule):');
  for (const p of s.players.filter((x) => x.rank !== null)) {
    console.log(`  ${String(p.rank).padStart(2)}. ${p.nickname.padEnd(28)} ${String(p.points).padStart(5)}${p.isAi ? '   (AI)' : ''}`);
  }
  const groupOnly = s.players.filter((x) => x.rank === null);
  if (groupOnly.length) console.log(`\nGroup-only players with a recap: ${groupOnly.map((p) => p.nickname).join(', ')}`);
  console.log('\nAwards:');
  for (const a of s.awards) console.log(`  ${a.award.padEnd(16)} ${a.nickname.padEnd(28)} ${a.value}  ${JSON.stringify(a.detail)}`);
};

const printMailStatus = async (season: number) => {
  const status = await recapMailStatus(season);
  console.log(`\nRecap mail: ${status.sent} sent, ${status.waiting.length} waiting`);
  if (status.waiting.length) console.log(`  Would get it: ${status.waiting.join(', ')}`);
  if (status.optedOut.length) console.log(`  Unsubscribed: ${status.optedOut.join(', ')}`);
  if (status.unconfirmed.length) console.log(`  Started but never confirmed, check by hand: ${status.unconfirmed.join(', ')}`);
};

const run = async () => {
  const command = parseRecapArgs(process.argv.slice(2));
  const { season } = command;

  if (command.action === 'test') {
    const result = await sendSeasonRecapTest(season, { as: command.as, language: command.language });
    console.log(`Test sent to ADMIN_EMAIL with the numbers of ${result.as} [${result.language}]`);
    return;
  }

  if (command.action === 'send') {
    const result = await sendSeasonRecaps(season, { nicknames: command.only });
    console.log(`Sent ${result.sent}`);
    if (result.failed.length) console.log(`Failed (run again to retry): ${result.failed.join(', ')}`);
    if (result.unknown.length) console.log(`No recap for: ${result.unknown.join(', ')}`);
    await printMailStatus(season);
    return;
  }

  if (command.action === 'freeze') {
    print(await freezeSeason(season, { replace: command.replace, champion: command.champion }));
    console.log('\nFrozen. The podium is now what players see on the homepage.');
    return;
  }

  const report = await championReport(season, command.champion);
  if (report.lines.length) console.log(`${report.lines.join('\n')}\n`);
  print(await computeSeason(season, report.scores));
  const problems = await unfinishedRaces(season);
  const frozen = (await latestFrozenSeason()) === season;
  if (problems.length) console.log(`\nCannot be frozen yet:\n  ${problems.join('\n  ')}`);
  else console.log(frozen ? '\nAlready frozen. Dry run: nothing changed, nothing sent.' : '\nDry run: nothing stored. Add --freeze to freeze it.');
  if (frozen) await printMailStatus(season);
};

run()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
