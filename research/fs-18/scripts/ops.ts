// The mutation operations shared by the sequence generator (mutation.ts) and anything that wants to replay them.
import { Rng } from './lib.ts';
import { CHARSET_NAMES } from '../interp/charset.ts';
import { TRACK_LIST } from '../interp/state.ts';

export const PROCS: Record<string, string> = {
  p_mode_nbe: "SET SESSION sql_mode='NO_BACKSLASH_ESCAPES'",
  p_mode_ansi: "SET SESSION sql_mode='ANSI_QUOTES'",
  p_names_gbk: 'SET NAMES gbk',
  p_names_sjis: 'SET NAMES sjis',
  p_cs_big5: 'SET character_set_client = big5',
  p_mode_dyn: "SET @fs18q='SET SESSION sql_mode=''NO_BACKSLASH_ESCAPES,ANSI_QUOTES'''; PREPARE fs18s FROM @fs18q; EXECUTE fs18s; DEALLOCATE PREPARE fs18s",
  p_names_dyn: "SET @fs18q='SET NAMES gbk'; PREPARE fs18s FROM @fs18q; EXECUTE fs18s; DEALLOCATE PREPARE fs18s",
  p_err_names: "SET NAMES sjis; SELECT 1; SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='boom'",
  p_err_mode: "SET SESSION sql_mode='ANSI_QUOTES'; SELECT 1; SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='boom'",
  p_track_off: "SET SESSION session_track_system_variables=''",
};
export const MODES = ['', 'NO_BACKSLASH_ESCAPES', 'ANSI_QUOTES', 'NO_BACKSLASH_ESCAPES,ANSI_QUOTES', 'ANSI', 'TRADITIONAL', 'STRICT_ALL_TABLES,NO_BACKSLASH_ESCAPES', 'ANSI_QUOTES,PIPES_AS_CONCAT', 'ORACLE', 'BOGUS_MODE'];

export interface Op { name: string; sql: string | null; hidden: boolean; reset?: boolean }
export function genOp(rng: Rng): Op {
  const r = rng.int(100);
  const cs = rng.pick(CHARSET_NAMES);
  if (r < 14) { const m = rng.pick(MODES); return { name: 'set_sql_mode', sql: `SET sql_mode = '${m}'`, hidden: false }; }
  if (r < 18) return { name: 'set_sql_mode_default', sql: 'SET sql_mode = DEFAULT', hidden: false };
  if (r < 28) return { name: 'set_names', sql: `SET NAMES ${cs}`, hidden: false };
  if (r < 36) return { name: 'set_character_set_client', sql: `SET character_set_client = ${cs}`, hidden: false };
  if (r < 40) return { name: 'set_character_set_connection', sql: `SET character_set_connection = ${cs}`, hidden: false };
  if (r < 56) { const p = rng.pick(['p_mode_nbe', 'p_mode_ansi', 'p_names_gbk', 'p_names_sjis', 'p_cs_big5', 'p_mode_dyn', 'p_names_dyn']); return { name: `call_${p}`, sql: `CALL ${p}()`, hidden: true }; }
  if (r < 64) { const p = rng.pick(['p_err_names', 'p_err_mode']); return { name: `call_${p}`, sql: `CALL ${p}()`, hidden: true }; }
  if (r < 72) return { name: 'call_p_track_off', sql: 'CALL p_track_off()', hidden: true };
  if (r < 76) return { name: 'set_track_list', sql: `SET SESSION session_track_system_variables = '${TRACK_LIST}'`, hidden: false };
  if (r < 86) { const m = rng.pick(MODES.slice(1, 8)); return { name: 'prepare_execute_set', sql: `SET @fs18d = 'SET SESSION sql_mode=''${m}'''; PREPARE fs18p FROM @fs18d; EXECUTE fs18p; DEALLOCATE PREPARE fs18p`, hidden: true }; }
  if (r < 90) return { name: 'prepare_execute_set_names', sql: `SET @fs18d = 'SET NAMES ${cs}'; PREPARE fs18p FROM @fs18d; EXECUTE fs18p; DEALLOCATE PREPARE fs18p`, hidden: true };
  if (r < 96) return { name: 'multi_statement_set', sql: `SET sql_mode = '${rng.pick(MODES.slice(1, 5))}'; SET NAMES ${cs}`, hidden: false };
  return { name: 'reset_connection', sql: null, hidden: false, reset: true };
}

