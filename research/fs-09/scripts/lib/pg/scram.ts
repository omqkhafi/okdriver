// COPIED from research/fs-17/scripts/lib/pg/scram.ts at commit 2366e3da66e0bd8da02ba1d18a721b706d63e0c2 (blob a0c34382b3913475ff6ff00ade36b6d03e096ef7), itself a copy of research/fs-06/scripts/lib/scram.ts. Not imported across study folders; unchanged below this line. Original first line follows.
// COPIED from research/fs-06/scripts/lib/scram.ts at commit 5930580cd61a7bf5e03ab0f77f7c2f2320bf1d8d (blob d84a498ae218eedfa8196b3f1571cfb3e536527f). Not imported across study folders; unchanged below this line except where marked FS-17.
// SCRAM-SHA-256 client side (RFC 5802 / RFC 7677) with node:crypto. No channel binding ("n,,").
import { createHash, createHmac, pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto';

const hmac = (k: Buffer, d: string | Buffer) => createHmac('sha256', k).update(d).digest();
const sha256 = (d: Buffer) => createHash('sha256').update(d).digest();

export class ScramClient {
  private nonce = randomBytes(18).toString('base64');
  private clientFirstBare = '';
  private serverSignature: Buffer | null = null;
  constructor(private user: string, private password: string) {}

  first(): string {
    // PostgreSQL ignores the username in the SCRAM message when the startup message already carries it.
    this.clientFirstBare = `n=,r=${this.nonce}`;
    return `n,,${this.clientFirstBare}`;
  }

  final(serverFirst: string): string {
    const a = Object.fromEntries(serverFirst.split(',').map((p) => [p[0]!, p.slice(2)]));
    const r = a.r!, s = Buffer.from(a.s!, 'base64'), i = parseInt(a.i!, 10);
    if (!r.startsWith(this.nonce)) throw new Error('SCRAM: server nonce does not extend client nonce');
    const salted = pbkdf2Sync(this.password, s, i, 32, 'sha256');
    const clientKey = hmac(salted, 'Client Key');
    const storedKey = sha256(clientKey);
    const withoutProof = `c=biws,r=${r}`;
    const authMessage = `${this.clientFirstBare},${serverFirst},${withoutProof}`;
    const sig = hmac(storedKey, authMessage);
    const proof = Buffer.from(clientKey.map((b, idx) => b ^ sig[idx]!));
    this.serverSignature = hmac(hmac(salted, 'Server Key'), authMessage);
    return `${withoutProof},p=${proof.toString('base64')}`;
  }

  verify(serverFinal: string): void {
    const v = serverFinal.split(',').find((p) => p.startsWith('v='));
    if (!v || !this.serverSignature) throw new Error('SCRAM: no server signature');
    const got = Buffer.from(v.slice(2), 'base64');
    if (got.length !== this.serverSignature.length || !timingSafeEqual(got, this.serverSignature)) throw new Error('SCRAM: server signature mismatch');
  }
}
