// Planted faults: bun scripts/plant.ts <engine> [<engine> ...] -> results/faults-<engine>.json
// 1. In each oracle's result in turn (every engine).
// 2. In the subject's decoder (PostgreSQL only): realistic decoder mistakes.
import { compareAll, formatDifference, compareTwo } from './lib/canon.ts';
import { faultsFor } from './lib/faults.ts';
import { CORPUS, type Engine } from './corpus.ts';
import { fullSet, save } from './run.ts';
import { subject, decode, type Decoder } from './subject/subject.ts';
import { typeNames } from './oracles/postgres.ts';

export const DECODER_FAULTS: Record<string, Decoder> = {
  'int8-through-number': (t, s) => (s !== null && t === 'bigint' ? Number(s) : decode(t, s)),
  'int4-off-by-one': (t, s) => (s !== null && t === 'integer' ? Number(s) + 1 : decode(t, s)),
  'float8-through-fround': (t, s) => (s !== null && t === 'double precision' ? Math.fround(Number(s)) : decode(t, s)),
  'bytea-drops-last-byte': (t, s) => (s !== null && t === 'bytea' ? Buffer.from(s.slice(2), 'hex').subarray(0, -1) : decode(t, s)),
  'text-read-as-latin1': (t, s) => (s !== null && t === 'text' ? Buffer.from(s, 'utf8').toString('latin1') : decode(t, s)),
  'null-becomes-empty': (t, s) => (s === null ? '' : decode(t, s)),
  'bool-inverted': (t, s) => (s !== null && t === 'boolean' ? s !== 't' : decode(t, s)),
  'timestamp-through-date': (t, s) => (s !== null && t === 'timestamp with time zone' && s !== '-infinity' && s !== 'infinity' ? new Date(s).toISOString() : decode(t, s)),
};

let failed = false;
for (const engine of process.argv.slice(2) as Engine[]) {
  const set = await fullSet(engine);
  if (set.errors.length) throw new Error(set.errors.join('\n'));
  const byKind: Record<string, { planted: number; detected: number }> = {};
  const missed: string[] = [], examples: Record<string, string> = {};
  let control = 0;
  for (const s of CORPUS[engine]) {
    const clean = set.results.get(s.id)!;
    control += compareAll(s.id, clean, s.limits).length;
    for (const oracle of set.oracles) {
      for (const f of faultsFor(clean[oracle]!)) {
        const d = compareAll(s.id, { ...clean, [oracle]: f.apply(clean[oracle]!) }, s.limits);
        const named = d.filter((x) => (x.a === oracle || x.b === oracle) && (f.kind === 'dropped-row' ? x.what === 'row-count' : x.what === 'cell' && x.row === f.row && x.column === f.column));
        const ok = named.length > 0 && d.every((x) => x.a === oracle || x.b === oracle);
        const k = (byKind[f.kind] ??= { planted: 0, detected: 0 });
        k.planted++;
        if (ok) { k.detected++; examples[f.kind] ??= formatDifference(named[0]!); }
        else missed.push(`${s.id} ${oracle} ${f.kind} row ${f.row} column ${f.column}`);
      }
    }
  }
  const decoder: Record<string, { differences: number; statements: string[]; example: string }> = {};
  let subjectControl: string[] | undefined;
  if (engine === 'postgres') {
    const types = await typeNames();
    for (const [name, dec] of [['none', decode] as const, ...Object.entries(DECODER_FAULTS)]) {
      const sub = await subject(types, dec);
      const found: string[] = [], statements = new Set<string>();
      for (const s of CORPUS[engine]) {
        const r = await sub.run(s);
        for (const [o, x] of Object.entries(set.results.get(s.id)!))
          for (const d of compareTwo(s.id, 'subject', r, o, x, s.limits)) { found.push(formatDifference(d)); statements.add(s.id); }
      }
      sub.close();
      if (name === 'none') subjectControl = found;
      else decoder[name] = { differences: found.length, statements: [...statements], example: found[0] ?? '' };
    }
  }
  const out = { engine, controlDifferences: control, subjectControl, byKind, missed: { count: missed.length, list: missed }, examples, decoder };
  save('faults-' + engine, out);
  // A miss is expected only on a cell listed as a limit for some oracle.
  const limited = new Set(CORPUS[engine].flatMap((s) => (s.limits ?? []).map((l) => `${s.id} row 0 column ${l.column}`)));
  const unexpected = missed.filter((m) => { const [id, , , , row, , column] = m.split(' '); return !limited.has(`${id} row ${row} column ${column}`); });
  if (control || subjectControl?.length || unexpected.length || Object.values(decoder).some((d) => d.differences === 0)) failed = true;
  console.log(JSON.stringify({ ...out, missed: { count: missed.length, list: missed.slice(0, 10) } }, null, 1));
}
process.exit(failed ? 1 : 0);
