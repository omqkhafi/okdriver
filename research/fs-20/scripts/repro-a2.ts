// POST HOC (not part of rules.json): the exact sequence behind the A2-N2 wrong rows. Two connections, each with its own random prefix (N2), one transaction each,
// the same SQL text under different transform_null_equals; the pooler's own link is recorded. 20 attempts; one excerpt is written.
// bun scripts/repro-a2.ts <target>   (writes results/trace-excerpts/a2-<target>.txt and results/posthoc.jsonl)
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { PgConn } from './lib/client.ts';
import { Session, type Policy } from './lib/driver.ts';
import { ctl, SEED_SCHEMA, killPoolerBackends } from './lib/ctl.ts';
import { RESULTS } from './lib/paths.ts';
import { bringUp, bringUpDirect } from './poolers.ts';

const target = process.argv[2] ?? 'pgbouncer-on';
const h = target === 'direct' ? await bringUpDirect() : await bringUp(target);
try {
  await ctl(SEED_SCHEMA);
  if (target !== 'direct') { await killPoolerBackends(); await new Promise((r) => setTimeout(r, 700)); }
  const policy: Policy = { scheme: 'N2', fallback: false, maxStmts: Infinity, maxBytes: Infinity };
  const mk = async (app: string) => new Session(await PgConn.connect({ host: h.target.host, port: h.target.port, user: h.target.user, password: h.target.password, database: h.target.database, appName: app, connectTimeoutMs: 15000 }), policy, { n: 0 });
  const A = await mk('fs20-a2-A'), B = await mk('fs20-a2-B');
  const SQL = 'SELECT count(*)::int AS c FROM adv_gt WHERE v = NULL';
  const val = (r: { rawRows: (Uint8Array | null)[][] }) => (r.rawRows[0]?.[0] ? new TextDecoder().decode(r.rawRows[0][0]!) : null);
  let attempts = 0, bWrong = 0, aWrong = 0, bErr = 0; let excerpt = '';
  for (let i = 0; i < 20; i++) {
    h.sproxy?.reset();
    const t0 = performance.timeOrigin + performance.now();
    await A.simple('BEGIN; SET LOCAL transform_null_equals = on');
    const a = await A.exec(SQL, [], []); await A.simple('ROLLBACK');
    await B.simple('BEGIN; SET LOCAL transform_null_equals = off');
    const b = await B.exec(SQL, [], []); await B.simple('ROLLBACK');
    const t1 = performance.timeOrigin + performance.now();
    attempts++;
    if (a.final.errors.length || val(a.final) !== '5') aWrong++;
    if (b.final.errors.length) bErr++; else if (val(b.final) !== '0') bWrong++;
    if (!excerpt && h.sproxy && !b.final.errors.length && val(b.final) !== '0') {
      const lines = [`target ${target}; attempt ${i}; A (prefix ${A.namer.prefix}) saw ${val(a.final)}, B (prefix ${B.namer.prefix}) saw ${val(b.final)}, B expected 0`, 'pooler-to-server link, in order (type, statement name or SQL), connection ids are the server-side proxy\'s:'];
      for (const m of h.sproxy.msgs.filter((m) => m.dir === 'c2s' && m.t >= t0 && m.t <= t1 && !['p', 'X'].includes(m.type))) lines.push(`  conn ${m.conn} ${m.type} ${JSON.stringify(m.d ?? {})}`);
      excerpt = lines.join('\n') + '\n';
    }
  }
  const row = { kind: 'posthoc-repro-a2', target, attempts, aWrong, bWrong, bErr, start: Date.now(), end: Date.now() };
  appendFileSync(RESULTS + 'posthoc.jsonl', JSON.stringify(row) + '\n');
  mkdirSync(RESULTS + 'trace-excerpts', { recursive: true });
  if (excerpt) writeFileSync(`${RESULTS}trace-excerpts/a2-${target}.txt`, excerpt);
  console.log(JSON.stringify(row));
  A.close(); B.close();
} finally { await h.down(); }
