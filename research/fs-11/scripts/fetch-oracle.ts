// Fetches mysqlbinlog for the MySQL oracle: the image ships none. Downloads the newest mysql-community-client RPM of the
// 8.4 and 9.7 lines from repo.mysql.com, checks the RPM signature with the vendor key shipped inside the server image,
// extracts the one binary into work/oracle/. Records versions and sha256 in results/oracle-tools.json.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, MIRROR, imageDigest, sh } from '../lib/servers.ts';

const lines = [
  { line: '84', repo: 'mysql-8.4-community', image: 'mysql:8.4' },
  { line: '97', repo: 'mysql-9.7-community', image: 'mysql:9.7' },
];
const work = path.join(ROOT, 'work');
mkdirSync(path.join(work, 'rpm'), { recursive: true });
mkdirSync(path.join(work, 'oracle'), { recursive: true });
const out: any[] = [];

/** Extracts one file from a cpio 'newc' archive. */
function cpioFile(d: Buffer, suffix: string): Buffer {
  let o = 0;
  for (;;) {
    if (d.toString('latin1', o, o + 6) !== '070701') throw new Error('not a newc archive');
    const f = (i: number) => parseInt(d.toString('latin1', o + 6 + 8 * i, o + 14 + 8 * i), 16);
    const size = f(6), nl = f(11);
    const name = d.toString('latin1', o + 110, o + 110 + nl - 1);
    const o2 = (o + 110 + nl + 3) & ~3;
    if (name === 'TRAILER!!!') throw new Error('file not in archive: ' + suffix);
    if (name.endsWith(suffix)) return d.subarray(o2, o2 + size);
    o = (o2 + size + 3) & ~3;
  }
}

for (const l of lines) {
  const base = `https://repo.mysql.com/yum/${l.repo}/el/9/x86_64/`;
  const idx = await sh('curl', ['-sS', '--fail', '-m', '60', base]);
  if (idx.code) throw new Error('listing failed: ' + idx.err);
  const names = [...new Set([...idx.out.matchAll(/mysql-community-client-(\d+\.\d+\.\d+)-1\.el9\.x86_64\.rpm/g)].map((m) => m[1]!))];
  names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const ver = names.at(-1)!;
  const file = `mysql-community-client-${ver}-1.el9.x86_64.rpm`;
  const rpmPath = path.join(work, 'rpm', file);
  const dl = await sh('curl', ['-sS', '--fail', '-m', '120', '-o', rpmPath, base + file]);
  if (dl.code) throw new Error('download failed: ' + dl.err);
  const sha = createHash('sha256').update(readFileSync(rpmPath)).digest('hex');
  // signature check with the vendor key inside the server image, in a throwaway container
  const image = `${MIRROR}/${l.image.split(':')[0]}@${await imageDigest(l.image)}`;
  const chk = await sh('docker', ['run', '--rm', '-v', `${path.join(work, 'rpm')}:/r:ro`, '--entrypoint', 'sh', image, '-c', `rpm --import /etc/pki/rpm-gpg/RPM-GPG-KEY-mysql && rpm -Kv /r/${file} && rpm2cpio /r/${file} | wc -c`]);
  const sigOk = /V4 RSA\/SHA256 Signature, key ID [0-9a-f]+: OK/.test(chk.out) && !/NOT OK|BAD|MISSING/i.test(chk.out);
  if (!sigOk) throw new Error('signature check failed for ' + file + '\n' + chk.out + chk.err);
  await sh('docker', ['run', '--rm', '-v', `${path.join(work, 'rpm')}:/r`, '--entrypoint', 'sh', image, '-c', `rpm2cpio /r/${file} > /r/${file}.cpio`]);
  const bin = cpioFile(readFileSync(rpmPath + '.cpio'), '/usr/bin/mysqlbinlog');
  const dest = path.join(work, 'oracle', `mysqlbinlog${l.line}`);
  writeFileSync(dest, bin, { mode: 0o755 });
  out.push({ line: l.line, repo: base, rpm: file, rpmSha256: sha, binarySha256: createHash('sha256').update(bin).digest('hex'), signature: 'V4 RSA/SHA256 OK against the key in the server image' });
  console.log('ok', file, sha.slice(0, 12));
}
writeFileSync(path.join(ROOT, 'results', 'oracle-tools.json'), JSON.stringify(out, null, 1) + '\n');
