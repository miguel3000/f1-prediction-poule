import { common } from './common';
import { errors } from './errors';
import { auth } from './auth';
import { home } from './home';
import { races } from './races';
import { lb } from './lb';
import { ds } from './ds';
import { teams } from './teams';
import { news } from './news';
import { stats } from './stats';
import { live } from './live';
import { profile } from './profile';
import { pw } from './pw';
import { rules } from './rules';
import { about } from './about';
import { privacy } from './privacy';
import { meta } from './meta';
import { tutorial } from './tutorial';
import { groups } from './groups';
import { player } from './player';
import { seo } from './seo';
import { recap } from './recap';
import { champion } from './champion';

// One flat dictionary built from per-area files (common, auth, ...), so every
// key is "area.name" and a missing Dutch key is a compile error.
export const en = {
  ...common,
  ...errors,
  ...auth,
  ...home,
  ...races,
  ...lb,
  ...ds,
  ...teams,
  ...news,
  ...stats,
  ...live,
  ...profile,
  ...pw,
  ...rules,
  ...about,
  ...privacy,
  ...meta,
  ...tutorial,
  ...groups,
  ...player,
  ...seo,
  ...recap,
  ...champion,
};
