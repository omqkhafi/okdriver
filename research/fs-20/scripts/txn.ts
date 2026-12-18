// Fallback inside a transaction block (FS-20 step 3b): the candidate must raise a typed error and never retry. One probe client runs BEGIN, a named statement, then another
// statement, then ROLLBACK, 200 times, while 2 other clients keep the backends busy with named statements. For every 26000 / 42P05 inside the block the probe records:
// typed error raised, the next statement answered 25P02 (the transaction is aborted), and how many Bind messages and unnamed Parse messages the client-side
// proxy saw between BEGIN and ROLLBACK (a silent retry would be a second Bind or an unnamed Parse).
// bun scripts/txn.ts <target> [out.jsonl]
import { appendFileSync } from 'node:fs';
import { PgConn } from './lib/client.ts';
import { Session, type Policy } from './lib/driver.ts';
import { SHAPES, READS, verify } from './lib/shapes.ts';
import { ctl, seedKv, killPoolerBackends } from './lib/ctl.ts';
import { RecordingProxy } from './lib/proxy.ts';
import { checkFreeze } from './freeze.ts';
import { bringUp, bringUpDirect, CLIENT_PROXY_PORT, type Handle } from './poolers.ts';

export async function runTxn(h: Handle, out?: string): Promise<void> {
  const target = h.target.id; const frozen = out ? checkFreeze() : null;
  const cproxy = new RecordingProxy({ name: 'client-side', port: CLIENT_PROXY_PORT, targetHost: h.target.host, targetPort: h.target.port, delayMs: 0, keepHex: false, sqlMax: 60 });
  try {
    await cproxy.start();
    await ctl('CREATE TABLE IF NOT EXISTS kv (id int PRIMARY KEY, v text)'); await seedKv(6, 300);
    if (target !== 'direct') { await killPoolerBackends(); await new Promise((r) => setTimeout(r, 700)); }
    cproxy.reset();
    const start = Date.now();
    const policy: Policy = { scheme: 'N2', fallback: true, maxStmts: Infinity, maxBytes: Infinity };
    const mk = async (app: string) => new Session(await PgConn.connect({ host: '127.0.0.1', port: CLIENT_PROXY_PORT, user: h.target.user, password: h.target.password, database: h.target.database, appName: app, connectTimeoutMs: 15000 }), policy, { n: 0 });
    const probe = await mk('fs20txn-probe'); const churn = await Promise.all([mk('fs20txn-c1'), mk('fs20txn-c2')]);
    let stop = false;
    const busy = churn.map(async (s, i) => { let n = 0; while (!stop) { const sh = READS[(n++ + i) % READS.length]!; await s.exec(sh.sql, sh.oids, [String(1 + (n % 400))]); } });
    const st = { blocks: 0, okInBlock: 0, unavailable26000: 0, unavailable42P05: 0, typedRaised: 0, nextStatement25P02: 0, nextStatementOther: 0, retriedBinds: 0, unnamedParsesInBlock: 0, rolledBack: 0, wrongRows: 0, otherErrors: {} as Record<string, number> };
    const sa = SHAPES.filter((s) => s.kind === 'read');
    for (let i = 0; i < 200; i++) {
      const sh = sa[i % sa.length]!; const key = 1 + (i % 400);
      const t0 = performance.timeOrigin + performance.now();
      await probe.simple('BEGIN');
      const ex = await probe.exec(sh.sql, sh.oids, [String(key)]); st.blocks++;
      const t1 = performance.timeOrigin + performance.now();
      const connId = [...cproxy.conns.entries()].find(([, c]) => c.app === 'fs20txn-probe')![0];
      const inWin = cproxy.msgs.filter((m) => m.conn === connId && m.dir === 'c2s' && m.t >= t0 && m.t <= t1 + 1);
      const binds = inWin.filter((m) => m.type === 'B').length; const unnamedParses = inWin.filter((m) => m.type === 'P' && (m.d as any).name === '').length;
      const code = ex.firstError?.code;
      if (!code) { st.okInBlock++; const v = verify(sh, key, ex.final); if (v.kind === 'wrong') st.wrongRows++; }
      else if (code === '26000' || code === '42P05') {
        if (code === '26000') st.unavailable26000++; else st.unavailable42P05++;
        if (ex.typed) st.typedRaised++;
        st.retriedBinds += Math.max(0, binds - 1); st.unnamedParsesInBlock += unnamedParses;
        const next = await probe.exec(sh.sql, sh.oids, [String(key)]); // the transaction is aborted: the next statement must be refused
        if (next.firstError?.code === '25P02') st.nextStatement25P02++; else st.nextStatementOther++;
      } else st.otherErrors[code] = (st.otherErrors[code] ?? 0) + 1;
      const rb = await probe.simple('ROLLBACK'); if (!rb.errors.length && probe.status === 'I') st.rolledBack++;
    }
    stop = true; await Promise.all(busy);
    const row = { kind: 'txn', target, start, end: Date.now(), freeze: frozen?.rulesSha256.slice(0, 12) ?? null, ...st };
    for (const s of [probe, ...churn]) s.close();
    if (out) appendFileSync(out, JSON.stringify(row) + '\n'); else console.log(JSON.stringify(row, null, 1));
  } finally { await cproxy.stop(); }
}
if (import.meta.main) { const [target = 'direct', out] = process.argv.slice(2); const h = target === 'direct' ? await bringUpDirect() : await bringUp(target); try { await runTxn(h, out); } finally { await h.down(); } }
