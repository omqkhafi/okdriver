// Starts one unit, applies the seeded workload, takes the oracle's decode, and saves everything the reader runs need to work/state/<unit>.json.
// Usage: bun scripts/prepare.ts <unit>
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { ROOT, cliSql, installMysqlBinlog, oracleVersion, rules, rulesSha256, sh, startUnit } from '../lib/servers.ts';
import { binlogOracle, normLsn, pgOracle, type TxnC } from '../lib/oracle.ts';
import { committedTxnCount, generate, renderScripts, schemaSql } from '../lib/workload.ts';
import { GtidSet } from '../readers/mysql.ts';

const unit = process.argv[2]!;
const SLOTS = 48;
const t0 = Date.now();
const log = (m: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${unit}: ${m}`);

const r = await startUnit(unit);
const engine = r.def.engine;
log(`started ${r.version}`);
const toolVersion = engine === 'mysql' ? await installMysqlBinlog(r) : await oracleVersion(r);
const R = rules();
const steps = generate(R.seed);
const scripts = renderScripts(engine, steps);
const workloadSha = createHash('sha256').update(JSON.stringify(steps)).digest('hex');
await cliSql(r, schemaSql(engine));

const initial: Record<string, any> = {};
const catalogSql = engine === 'postgres'
  ? "select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_schema='public' and table_name='item';"
  : "select group_concat(column_name order by ordinal_position) from information_schema.columns where table_schema='fs11' and table_name='item';";
if (engine === 'postgres') {
  const slots: Record<string, string> = {};
  const q = (await cliSql(r, "select * from pg_create_logical_replication_slot('fs11_oracle','test_decoding');")).trim().split('|');
  initial['oracleSlot'] = normLsn(q[1]!);
  let sql = '';
  for (let i = 0; i < SLOTS; i++) sql += `select slot_name, lsn from pg_create_logical_replication_slot('fs11_r${i}','pgoutput');\n`;
  for (const line of (await cliSql(r, sql)).trim().split('\n')) { const [n, l] = line.split('|') as [string, string]; slots[n] = normLsn(l); }
  initial['slots'] = slots;
} else if (engine === 'mysql') {
  initial['gtidSet'] = (await cliSql(r, 'select @@global.gtid_executed;')).trim().replace(/\\n/g, '');
  let st = ''; try { st = await cliSql(r, 'SHOW BINARY LOG STATUS;'); } catch { st = await cliSql(r, 'SHOW MASTER STATUS;'); }
  const [file, pos] = st.trim().split('\t'); initial['file'] = file; initial['offset'] = Number(pos);
} else {
  initial['gtid'] = (await cliSql(r, 'select @@global.gtid_binlog_pos;')).trim();
  const st = await cliSql(r, 'SHOW MASTER STATUS;');
  const [file, pos] = st.trim().split('\t'); initial['file'] = file; initial['offset'] = Number(pos);
}
log('initial ' + JSON.stringify(initial).slice(0, 160));

const t1 = Date.now();
await cliSql(r, scripts.partA);
const catalogA = (await cliSql(r, catalogSql)).trim();
await cliSql(r, scripts.partB);
const catalogB = (await cliSql(r, catalogSql)).trim();
log(`workload applied in ${((Date.now() - t1) / 1000).toFixed(1)}s; columns ${catalogA} -> ${catalogB}`);

const evidence: Record<string, unknown> = {};
if (engine === 'postgres') {
  const o = await cliSql(r, "select c.reltoastrelid::regclass::text from pg_class c where relname='item';");
  const toast = o.trim();
  evidence['toastTable'] = toast;
  evidence['toastChunks'] = Number((await cliSql(r, `select count(*) from ${toast};`)).trim());
  evidence['largestDocBytes'] = Number((await cliSql(r, 'select max(pg_column_size(doc)) from item;')).trim());
} else {
  evidence['largestDocBytes'] = Number((await cliSql(r, 'select max(length(doc)) from item;')).trim());
}

// oracle
let txns: TxnC[]; let oracleText: string; let oracleSample: string;
if (engine === 'postgres') {
  const o = await pgOracle(r, 'fs11_oracle'); txns = o.txns; oracleText = o.text; oracleSample = o.sample;
} else {
  const logs = (await cliSql(r, 'SHOW BINARY LOGS;')).trim().split('\n').map((l) => l.split('\t')[0]!);
  const o = await binlogOracle(r, logs); oracleText = o.text; oracleSample = o.sample;
  if (engine === 'mysql') { const set = GtidSet.parse(initial['gtidSet']); const first = set.toString(); const m = /^([0-9a-f-]+):1-(\d+)/.exec(first)!; txns = o.txns.filter((t) => t.id.startsWith(m[1]!) && Number(t.id.split(':')[1]) > Number(m[2])); }
  else { const seq0 = Number(initial['gtid'].split('-')[2]); txns = o.txns.filter((t) => Number(t.id.split('-')[2]) > seq0); }
  evidence['binlogFiles'] = logs;
}
const expected = committedTxnCount(steps) + (engine === 'postgres' ? 0 : 1);
log(`oracle: ${txns.length} transactions (expected ${expected}), ${txns.reduce((n, t) => n + t.ops.length, 0)} ops`);

// inventory: does the oracle's text show what rules.json says it shows; header keys the inventory does not name
const inv: any[] = R.inventory[engine];
const invText = JSON.stringify(inv);
const hits = inv.map((e) => ({ native: e.native, class: e.class, shows: e.shows === null ? null : new RegExp(e.shows, 'm').test(oracleText) }));
const keys = new Set<string>();
if (engine !== 'postgres') for (const line of oracleText.split('\n')) if (line.startsWith('#') && !line.startsWith('###')) for (const m of line.matchAll(/\b([a-z][a-z_]+)=/g)) keys.add(m[1]!);
const unnamed = [...keys].filter((k) => !invText.includes(k) && !['meta', 'nullable', 'is_null'].includes(k));
const invResult = { unit, oracleTool: toolVersion, hits: Object.fromEntries(hits.map((h) => [h.native, h.shows])), matched: hits.filter((h) => h.shows === true).length, notShown: hits.filter((h) => h.shows === false).map((h) => h.native), protocolNative: hits.filter((h) => h.shows === null).length, unnamedHeaderKeys: unnamed };
log('inventory ' + JSON.stringify(invResult).slice(0, 300));

mkdirSync(path.join(ROOT, 'work', 'state'), { recursive: true });
writeFileSync(path.join(ROOT, 'work', 'state', `${unit}.json`), JSON.stringify({ unit, engine, port: r.def.port, container: r.name, image: r.image, digest: r.digest, version: r.version, settings: r.settings, oracleTool: toolVersion, initial, catalogA, catalogB, evidence, txns, expected, rulesSha256: rulesSha256(), workloadSha, committed: committedTxnCount(steps) }));
writeFileSync(path.join(ROOT, 'work', 'state', `${unit}.oracle.txt`), oracleText);
mkdirSync(path.join(ROOT, 'results', 'prepare'), { recursive: true });
writeFileSync(path.join(ROOT, 'results', 'prepare', `${unit}.json`), JSON.stringify({ unit, engine, image: r.image, digest: r.digest, version: r.version, settings: r.settings, oracleTool: toolVersion, initial, catalogA, catalogB, evidence, expectedTxns: expected, oracleTxns: txns.length, oracleOps: txns.reduce((n, t) => n + t.ops.length, 0), workloadSha256: workloadSha, rulesSha256: rulesSha256(), inventory: invResult }, null, 1) + '\n');
writeFileSync(path.join(ROOT, 'results', 'prepare', `${unit}.oracle-sample.txt`), oracleSample + '\n');
void sh;
log('done');
