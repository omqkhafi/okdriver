// RESEARCH CODE, no safety claim. The MariaDB profile of the study interpolator. MariaDB prints the composite mode name next to its
// parts (ANSI, ORACLE) and still has the legacy composite modes, all of which include ANSI_QUOTES.
import { Interpolator, type Hooks, type ProfileSpec, type Strategy } from './core.ts';
import { CHARSET_NAMES } from './charset.ts';

export const mariadbProfile: ProfileSpec = {
  id: 'mariadb',
  ansiTokens: ['ANSI', 'ORACLE', 'DB2', 'MAXDB', 'MSSQL', 'POSTGRESQL'],
  charsets: new Set(CHARSET_NAMES),
};
export const mariadbInterpolator = (strategy: Strategy, hooks?: Hooks) => new Interpolator(mariadbProfile, strategy, hooks);
