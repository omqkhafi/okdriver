// Records the machine and tool versions of this study in results/environment.json.   bun scripts/environment.ts
import { writeFileSync } from 'node:fs';
import { release, cpus, totalmem } from 'node:os';
import path from 'node:path';
import { ROOT, rulesSha256, sh } from './lib/servers.ts';

const docker = (await sh('docker', ['version', '--format', '{{.Server.Version}}'])).out.trim();
const date = new Date().toISOString().slice(0, 10);
writeFileSync(path.join(ROOT, 'results/environment.json'), JSON.stringify({ date, rulesSha256: rulesSha256(), bun: Bun.version, docker, kernel: release(), cpus: cpus().length, memoryGiB: Math.round(totalmem() / 2 ** 30), note: 'one Linux machine; servers in containers on loopback; images from mirror.gcr.io/library pinned by digest (results/units/*.json)' }, null, 1) + '\n');
console.log('environment written');
