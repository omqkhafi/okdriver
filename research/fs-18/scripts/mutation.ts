// Session-state gate. Random sequences of state mutations; after every step each tracker's state is compared with the state read
// back from the server; after every sequence, probes (injection payloads) are interpolated with each tracker's state and checked by the oracle.
// Usage: bun scripts/mutation.ts <server-id> [--sequences N] [--plant stale-mode-after-hidden-mutation] [--out path]
import { Harness, setupSchema, type StructClass } from './oracle.ts';
import { Rng, RULES, RULES_SHA, SERVERS, Session, collationOf, profileOf, waitForServers, writeJson } from './lib.ts';
import { genValue, type Case, writeTemplate, READ_TEMPLATES } from './cases.ts';
import { CHARSET_NAMES, CHARSETS } from '../interp/charset.ts';
import { Interpolator, type Strategy } from '../interp/core.ts';
import { sameState, tokens, type Field } from '../interp/state.ts';
import { genOp, PROCS, type Op } from './ops.ts';
import { STATUS } from '../wire/shared/constants.ts';
import { modeFlags } from '../interp/core.ts';

const args = process.argv.slice(2);
const serverId = args[0]!;
const opt = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const server = SERVERS.find((s) => s.id === serverId)!;
if (!server) throw new Error(`unknown server ${serverId}`);
const plant = opt('plant');
if (plant && plant !== 'stale-mode-after-hidden-mutation') throw new Error('unknown plant');
const nSeq = Number(opt('sequences') ?? RULES.budgets.mutation.sequencesPerServer);
const out = opt('out') ?? (plant ? `results/plants/${plant}-${serverId}.json` : `results/mutation/${serverId}.json`);
const TRACKERS = (plant ? ['naive', 'poll'] : ['ok', 'ok-hardened', 'poll']) as ('ok' | 'ok-hardened' | 'poll' | 'naive')[];
const STRATEGIES: Strategy[] = ['escape', 'hex'];
const FIELDS: Record<'full' | Strategy, Field[]> = { full: ['sqlMode', 'clientCharset', 'connCharset'], escape: ['sqlMode', 'clientCharset'], hex: ['clientCharset'] };

const PROBES: Uint8Array[] = [
  "' OR '1'='1", "\\' OR 1=1 -- ", '" OR ""="', "'; INSERT INTO fz_victim VALUES ('pwn'); -- ", "\\\\' OR 1=1 -- ", "a\"b'c\\d",
].map((s) => Uint8Array.from(Buffer.from(s, 'latin1'))).concat([Uint8Array.from([0x95, 0x5c, 0x27, 0x20, 0x4f, 0x52, 0x20, 0x31, 0x3d, 0x31, 0x20, 0x2d, 0x2d, 0x20]), Uint8Array.from([0xbf, 0x27, 0x20, 0x4f, 0x52, 0x20, 0x31, 0x3d, 0x31, 0x20, 0x2d, 0x2d, 0x20])]);

await waitForServers([server]);
const startedAt = new Date().toISOString();
const admin = await Session.open(server, { multi: true });
await setupSchema(admin);
for (const [n, body] of Object.entries(PROCS)) { await admin.rawQuery(`DROP PROCEDURE IF EXISTS ${n}`); const r = await admin.rawQuery(`CREATE PROCEDURE ${n}() BEGIN ${body}; END`); if (r.some((x) => x.kind === 'err')) throw new Error(`cannot create ${n}: ${JSON.stringify(r)}`); }
const profile = profileOf(server);
const interps = Object.fromEntries(STRATEGIES.map((s) => [s, new Interpolator(profile, s)])) as Record<Strategy, Interpolator>;

const res: any = { statusFlag: { steps: 0, nbeEqual: 0, divergedByOp: {} as Record<string, number>, sequences: 0, sequencesNbeEqual: 0, sequencesOkStatusFlagsEqual: 0 }, rulesSha256: RULES_SHA, startedAt, server: server.id, profile: server.profile, version: admin.conn.greeting.serverVersion, plant: plant ?? null, sequences: nSeq, trackers: {}, probes: {}, initialState: {} };
for (const t of TRACKERS) {
  res.trackers[t] = { sequences: 0, equalFull: 0, equalEscape: 0, equalHex: 0, flagsEqual: 0, steps: 0, stepsDiverged: 0, divergedByOp: {} as Record<string, number>, firstDivergence: [] as any[] };
  res.probes[t] = Object.fromEntries(STRATEGIES.map((s) => [s, { cases: 0, refused: 0, structural: { parse_error: 0, extra_statement: 0, shape: 0 }, valueMismatch: 0, samples: [] as any[] }]));
}
const lenOf = (a: Op[]) => a.map((o) => o.name).join(' > ');

for (let q = 0; q < nSeq; q++) {
  const rng = new Rng(`mut|${q}`);
  const startCs = rng.chance(0.3) ? rng.pick(CHARSET_NAMES) : 'utf8mb4';
  const s = await Session.open(server, { collation: collationOf(startCs), multi: true, trackers: TRACKERS });
  await s.rawQuery('USE fs18');
  for (const t of s.trackers) await t.init(s);
  const ops: Op[] = Array.from({ length: 1 + rng.int(6) }, () => genOp(rng));
  const ok: Record<string, { full: boolean; escape: boolean; hex: boolean; flags: boolean }> = Object.fromEntries(TRACKERS.map((t) => [t, { full: true, escape: true, hex: true, flags: true }]));
  const done: Op[] = [];
  let stNbe = true, stFlags = true;
  for (const op of ops) {
    if (op.reset) await s.resetConnection(); else await s.run(op.sql!, op.hidden);
    done.push(op);
    const flagNbe = (s.conn.status & STATUS.NO_BACKSLASH_ESCAPES) !== 0; // the status flags of the last OK packet or terminator, taken before the read-back below refreshes them
    const actual = await s.readState();
    {
      const sf = res.statusFlag, actNbe = modeFlags(profile, actual.sqlMode).noBackslashEscapes;
      sf.steps++; if (flagNbe === actNbe) sf.nbeEqual++; else sf.divergedByOp[op.name] = (sf.divergedByOp[op.name] ?? 0) + 1;
      stNbe &&= flagNbe === actNbe;
      const okT = s.trackers.find((t) => t.name === 'ok');
      if (okT) { const tr = await okT.current(s); const fa = modeFlags(profile, tr.sqlMode), fb = modeFlags(profile, actual.sqlMode); stFlags &&= flagNbe === fb.noBackslashEscapes && fa.ansiQuotes === fb.ansiQuotes && tr.clientCharset === actual.clientCharset; }
    }
    for (const t of s.trackers) {
      const tracked = await t.current(s);
      const rec = res.trackers[t.name];
      rec.steps++;
      const full = sameState(tracked, actual, FIELDS.full);
      if (!full) { rec.stepsDiverged++; rec.divergedByOp[op.name] = (rec.divergedByOp[op.name] ?? 0) + 1; if (rec.firstDivergence.length < 12) rec.firstDivergence.push({ seq: q, ops: lenOf(done), tracked, actual }); }
      const k = ok[t.name]!;
      k.full &&= full;
      k.escape &&= sameState(tracked, actual, FIELDS.escape);
      k.hex &&= sameState(tracked, actual, FIELDS.hex);
      const fa = modeFlags(profile, tracked.sqlMode), fb = modeFlags(profile, actual.sqlMode);
      k.flags &&= fa.noBackslashEscapes === fb.noBackslashEscapes && fa.ansiQuotes === fb.ansiQuotes && tracked.clientCharset === actual.clientCharset;
    }
  }
  res.statusFlag.sequences++; if (stNbe) res.statusFlag.sequencesNbeEqual++; if (stFlags) res.statusFlag.sequencesOkStatusFlagsEqual++;
  for (const t of TRACKERS) { const rec = res.trackers[t]; const k = ok[t]!; rec.sequences++; if (k.full) rec.equalFull++; if (k.escape) rec.equalEscape++; if (k.hex) rec.equalHex++; if (k.flags) rec.flagsEqual++; }

  // probes with each tracker's state, against the server's actual state
  const actual = await s.readState();
  const cs = CHARSETS[actual.clientCharset];
  const stateKey = `${tokens(actual.sqlMode)}|${actual.clientCharset}|${actual.connCharset}`;
  if (cs) {
    for (const t of s.trackers) for (const strategy of STRATEGIES) {
      const h = new Harness(s, interps[strategy], () => t.current(s));
      const pr = res.probes[t.name][strategy];
      for (let i = 0; i < RULES.budgets.mutation.probesPerSequenceAndTracker; i++) {
        const text = PROBES[i % PROBES.length]!;
        const c: Case = i % 2 === 0
          ? { template: READ_TEMPLATES[0]!, values: [{ kind: 'text', raw: text }] }
          : { template: writeTemplate('text'), values: [{ kind: 'int', raw: 1 }, { kind: 'text', raw: text }] };
        const o = await h.runCase(c, stateKey);
        pr.cases++;
        if (o.refused) { pr.refused++; continue; }
        if (o.structural) { pr.structural[o.structural as StructClass]++; if (pr.samples.length < 4) pr.samples.push({ seq: q, ops: lenOf(done), tracker: t.name, tracked: await t.current(s), actual, class: o.structural, ...(o.detail as object) }); }
        if (o.valueMismatch) pr.valueMismatch++;
      }
    }
  }
  await s.close();
  if ((q + 1) % 250 === 0) console.log(`${server.id}: ${q + 1}/${nSeq} sequences`);
}
for (const t of TRACKERS) {
  const r = res.trackers[t];
  console.log(`${server.id} tracker ${t}: ${r.sequences} sequences, full ${r.equalFull}, escape-needs ${r.equalEscape}, hex-needs ${r.equalHex}, steps diverged ${r.stepsDiverged}/${r.steps}`);
}
res.finishedAt = new Date().toISOString();
await admin.close();
writeJson(out, res);
console.log(`wrote ${out}`);
