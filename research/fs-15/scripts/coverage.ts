// What the oracle set can check: contract behaviour ids (ADR 053) and, because no contract exists yet, the feature
// ids of spec/features/inventory.json. The classification is this study's judgement; the script fails when the spec
// holds an id that the table does not classify. bun scripts/coverage.ts -> results/coverage.json
import { readdirSync, readFileSync } from 'node:fs';
import { save } from './run.ts';

type Can = 'yes' | 'partial' | 'no';
/** can: what differential oracles can decide. checked: this corpus exercises it today. */
interface Entry { can: Can; checked: boolean; why: string }

const behaviours: Record<string, Entry> = {
  'errors.vendor-code-untouched': { can: 'yes', checked: true, why: 'PostgreSQL SQLSTATE and MySQL-family errno/SQLSTATE agree across all three; SQLite only as the primary result code (the CLI prints no extended code)' },
  'errors.shared-fields': { can: 'no', checked: false, why: 'fields of OKDriver\'s own error object; no other client has them' },
  'outcomes.two-levels': { can: 'no', checked: false, why: 'the shape of OKDriver\'s own outcome object' },
  'outcomes.transaction-state-per-engine': { can: 'no', checked: false, why: 'forked behaviour with engine tests; an oracle could read server state after a failure, but no client reports OKDriver\'s transaction state' },
  'result-modes.default-row-plain-object': { can: 'no', checked: false, why: 'a JavaScript API shape' },
};

const y = (why: string, checked = true): Entry => ({ can: 'yes', checked, why });
const p = (why: string): Entry => ({ can: 'partial', checked: false, why });
const n = (why: string): Entry => ({ can: 'no', checked: false, why });
const features: Record<string, Entry> = {
  'text-and-binary-execution': y('decoded values against server text; binary decoding is checked because the expected value is the same (oracles read text only)'),
  returning: y('rows of RETURNING'),
  'multi-result-sets': y('every result set can be compared', false),
  'prepared-statements': { ...y('same statement with parameters through reference drivers; the CLI has its own PREPARE only', false), can: 'yes' },
  transactions: p('server-visible effect after commit and rollback; not the driver\'s state machine'),
  savepoints: p('server-visible effect'),
  'transactional-batch': p('server-visible effect; atomicity under faults needs fault injection'),
  'bulk-load': p('rows read back by an oracle after the load'),
  'large-objects': p('bytes read back by an oracle'),
  'server-cursors': p('same rows as a plain query; fetch size and portal behaviour are invisible'),
  'streaming-backpressure': p('same rows as a plain query; backpressure itself is timing and memory'),
  pipelining: p('same results as one by one; wire ordering needs a recording proxy'),
  'one-round-trip-execution': n('round trips are counted by a recording proxy (FS-06), not by comparing values'),
  notifications: p('payloads an oracle can also receive; delivery timing and loss are not value comparison'),
  'replication-cdc': p('decoded changes against psql or mysqlbinlog output; not built'),
  'wal-busy-backup': p('a backup can be opened and compared; busy timing cannot'),
  'extensions-custom-functions': p('results of a loaded function; loading is not compared'),
  'compiled-statement-plans': p('same results as interpreted decoding; needs OKDriver on both sides'),
  'build-time-query-compiler': p('column types against the server\'s metadata (\\gdesc, column info)'),
  'protocol-version-negotiation': n('wire exchange; needs a recorder and a mock or old server'),
  'password-authentication': n('success or refusal is comparable with the CLI, but the security property is in the exchange'),
  'authentication-allowlist': n('refusing a downgrade needs a hostile server'),
  tls: n('verification failures need a hostile certificate setup'),
  'dynamic-credentials': n('driver-side timing and callbacks'),
  'multi-host-failover': n('needs failover injection and timing'),
  'query-cancellation': n('timing: which statement the server cancels (FS-19 used fault harnesses)'),
  'pooler-proxy-profiles': n('pooler behaviour needs the pooler and a second client (FS-06, FS-21)'),
  'session-contract-checker': n('a property of OKDriver\'s own checker'),
  'connection-pool': n('pool scheduling and limits'),
  'worker-execution': n('threading behaviour'),
  'graceful-shutdown': n('process lifecycle and timing'),
  observability: n('OKDriver\'s own telemetry'),
  'agent-safe-mode': n('OKDriver\'s own refusal rules'),
};

const root = new URL('../../../spec/', import.meta.url).pathname;
const inventory = JSON.parse(readFileSync(root + 'features/inventory.json', 'utf8'));
const contracts = readdirSync(root + 'samples').map((f) => JSON.parse(readFileSync(root + 'samples/' + f, 'utf8')));
const sampleIds: string[] = contracts.flatMap((c: any) => c.behaviours.map((b: any) => b.id));
const contractIds = contracts.filter((c: any) => c.status !== 'sample').flatMap((c: any) => c.behaviours.map((b: any) => b.id));
const featureIds: string[] = inventory.features.map((f: any) => f.id);

for (const [ids, table] of [[sampleIds, behaviours], [featureIds, features]] as const) {
  const missing = ids.filter((i) => !table[i]), extra = Object.keys(table).filter((i) => !ids.includes(i));
  if (missing.length || extra.length) throw new Error(`classification out of step: missing ${missing}, extra ${extra}`);
}
const count = (t: Record<string, Entry>) => ({ total: Object.keys(t).length, yes: Object.values(t).filter((e) => e.can === 'yes').length, partial: Object.values(t).filter((e) => e.can === 'partial').length, no: Object.values(t).filter((e) => e.can === 'no').length, checkedByCorpus: Object.values(t).filter((e) => e.checked).length });
const out = { contract: { documentsNotSample: contracts.filter((c: any) => c.status !== 'sample').length, behaviourIds: contractIds.length }, sampleBehaviours: { counts: count(behaviours), table: behaviours }, features: { counts: count(features), table: features } };
save('coverage', out);
if (import.meta.main) console.log(JSON.stringify({ contract: out.contract, samples: out.sampleBehaviours.counts, features: out.features.counts }));
