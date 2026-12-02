// Counts code lines (not blank, not comment-only) of the reader files, to show how much of the binlog readers MySQL and MariaDB share.
// Usage: bun scripts/count-lines.ts
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '..');
const count = (f: string) => readFileSync(path.join(ROOT, f), 'utf8').split('\n').filter((l) => l.trim() !== '' && !l.trim().startsWith('//') && !l.trim().startsWith('*') && !l.trim().startsWith('/*')).length;
const files = { 'readers/binlog-rows.ts': 'shared by MySQL and MariaDB', 'readers/binlog-core.ts': 'shared by MySQL and MariaDB', 'readers/mysql.ts': 'MySQL only', 'readers/mariadb.ts': 'MariaDB only', 'readers/pgoutput.ts': 'PostgreSQL only', 'readers/common.ts': 'all three (delivery and the planted faults)' };
const rows = Object.entries(files).map(([f, who]) => ({ file: f, who, lines: count(f) }));
const shared = rows.filter((r) => r.who.startsWith('shared')).reduce((n, r) => n + r.lines, 0);
const my = rows.find((r) => r.file.endsWith('/mysql.ts'))!.lines; const ma = rows.find((r) => r.file.endsWith('/mariadb.ts'))!.lines;
const out = { rows, binlogShared: shared, mysqlOnly: my, mariadbOnly: ma, sharedPercentOfBinlogReaderCode: Math.round((1000 * shared) / (shared + my + ma)) / 10 };
writeFileSync(path.join(ROOT, 'results', 'count-lines.json'), JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify(out, null, 1));
