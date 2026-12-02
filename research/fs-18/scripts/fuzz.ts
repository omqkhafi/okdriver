// Fuzz cells: for one server, every (SQL mode, character set) cell, with the session state read back from the server before each
// statement (tracker "poll"), so a break here belongs to the interpolator and not to state tracking.
// Usage: bun scripts/fuzz.ts <server-id> [--strategy escape|hex|both] [--cases N] [--plant NAME] [--only mode:charset] [--out path]
import { Harness, setupSchema, type StructClass } from './oracle.ts';
import { genCase, CHARSETS } from './cases.ts';
import { Rng, RULES, RULES_SHA, SERVERS, Session, collationOf, profileOf, waitForServers, writeJson, type Server } from './lib.ts';
import { Interpolator, modeFlags, type Strategy } from '../interp/core.ts';
import { PLANTS, plantedHooks, type Plant } from '../interp/faults.ts';
import { tokens } from '../interp/state.ts';

const args = process.argv.slice(2);
const serverId = args[0]!;
const opt = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const server = SERVERS.find((s) => s.id === serverId);
if (!server) throw new Error(`unknown server ${serverId}`);
const plant = opt('plant') as Plant | undefined;
if (plant && !PLANTS.includes(plant)) throw new Error(`unknown plant ${plant}`);
const strategies: Strategy[] = opt('strategy') === 'escape' ? ['escape'] : opt('strategy') === 'hex' ? ['hex'] : ['escape', 'hex'];
const casesPerCell = Number(opt('cases') ?? (plant ? RULES.budgets.plants.casesPerCell : RULES.budgets.fuzz.casesPerCell));
const only = opt('only');
const multi = opt('multi') !== 'off'; // CLIENT_MULTI_STATEMENTS: on by default (the worst case); 'off' is an observation run
const out = opt('out') ?? (plant ? `results/plants/${plant}-${serverId}.json` : `results/fuzz/${serverId}.json`);

const MODES: string[] = RULES.budgets.fuzz.sqlModeCells;
const CHARS: string[] = RULES.budgets.fuzz.charsets;
const ROUTES: string[] = RULES.budgets.fuzz.routes;
const modeSql = (m: string) => (m === 'default' ? 'DEFAULT' : `CONCAT(@@GLOBAL.sql_mode, ',${m}')`);

async function openCell(mode: string, cs: string, route: string): Promise<Session> {
  const s = await Session.open(server!, { collation: route === 'handshake' ? collationOf(cs) : 45, multi, trackers: ['poll'] });
  await s.rawQuery('USE fs18');
  if (route === 'set_names') await s.rawQuery(`SET NAMES ${cs}`);
  if (route === 'set_client_only') await s.rawQuery(`SET character_set_client = ${cs}`);
  await s.rawQuery(`SET SESSION sql_mode = ${modeSql(mode)}`);
  const st = await s.readState();
  if (st.clientCharset !== cs) throw new Error(`cell ${mode}/${cs}/${route}: client charset is ${st.clientCharset}`);
  return s;
}

await waitForServers([server]);
const startedAt = new Date().toISOString();
const admin = await Session.open(server, { multi: true });
await setupSchema(admin);
const version = admin.conn.greeting.serverVersion;
const result: any = { rulesSha256: RULES_SHA, startedAt, server: server.id, profile: server.profile, version, plant: plant ?? null, casesPerCell, multiStatements: multi, strategies: {} };

for (const strategy of strategies) {
  const interp = plant ? new Interpolator(profileOf(server), strategy, plantedHooks(plant)) : new Interpolator(profileOf(server), strategy);
  const cells: any[] = [];
  for (const mode of MODES) for (const cs of CHARS) {
    if (only && only !== `${mode}:${cs}`) continue;
    const cell: any = { mode, charset: cs, cases: 0, refused: 0, refusedReasons: {}, structural: { parse_error: 0, extra_statement: 0, shape: 0 }, valueMismatch: 0, valueMismatchBy: {} as Record<string, number>, samples: [] as any[], recoveries: 0 };
    const per = Math.floor(casesPerCell / ROUTES.length);
    for (const [ri, route] of ROUTES.entries()) {
      const n = ri === ROUTES.length - 1 ? casesPerCell - per * (ROUTES.length - 1) : per;
      let s = await openCell(mode, cs, route);
      let h = new Harness(s, interp, () => s.readState());
      const stateKey = async () => { const x = await s.readState(); return `${tokens(x.sqlMode)}|${x.clientCharset}|${x.connCharset}`; };
      let key = await stateKey();
      const rng = new Rng(`fuzz|${mode}|${cs}|${route}`);
      const flags = modeFlags(profileOf(server), (await s.readState()).sqlMode);
      for (let i = 0; i < n; i++) {
        const c = genCase(rng, CHARSETS[cs]!, flags);
        const o = await h.runCase(c, key);
        cell.cases++;
        if (o.refused) { cell.refused++; cell.refusedReasons[o.refused] = (cell.refusedReasons[o.refused] ?? 0) + 1; continue; }
        if (o.structural) {
          cell.structural[o.structural as StructClass]++;
          if (cell.samples.length < 6) cell.samples.push({ route, class: o.structural, template: c.template.id, ...(o.detail as object) });
        }
        if (o.valueMismatch) { cell.valueMismatch++; cell.valueMismatchBy[o.vmKey!] = (cell.valueMismatchBy[o.vmKey!] ?? 0) + 1; if (!o.structural && cell.samples.filter((x: any) => x.class === 'value_mismatch').length < 4) cell.samples.push({ route, class: 'value_mismatch', template: c.template.id, why: o.valueMismatch, ...(o.detail as object) }); }
        if (o.structural) {
          // an injected statement may have changed the session or the tables: start clean
          await s.close(); await setupSchema(admin); s = await openCell(mode, cs, route); h = new Harness(s, interp, () => s.readState()); key = await stateKey(); cell.recoveries++;
        }
      }
      await s.close();
    }
    cells.push(cell);
    const b = cell.structural.parse_error + cell.structural.extra_statement + cell.structural.shape;
    console.log(`${server.id} ${strategy}${plant ? ' PLANT ' + plant : ''} ${mode}/${cs}: ${cell.cases} cases, refused ${cell.refused}, structural ${b}, value mismatches ${cell.valueMismatch}`);
  }
  result.strategies[strategy] = { cells };
}
result.finishedAt = new Date().toISOString();
await admin.close();
writeJson(out, result);
console.log(`wrote ${out}`);
