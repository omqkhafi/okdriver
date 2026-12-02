// RESEARCH CODE, no safety claim. The MySQL profile of the study interpolator: profile data plus the shared core.
import { Interpolator, type Hooks, type ProfileSpec, type Strategy } from './core.ts';
import { CHARSET_NAMES } from './charset.ts';

export const mysqlProfile: ProfileSpec = {
  id: 'mysql',
  // MySQL 8.4 and later list composite modes expanded (ANSI_QUOTES appears itself); ANSI is kept in case a server prints it.
  ansiTokens: ['ANSI'],
  charsets: new Set(CHARSET_NAMES),
};
export const mysqlInterpolator = (strategy: Strategy, hooks?: Hooks) => new Interpolator(mysqlProfile, strategy, hooks);
