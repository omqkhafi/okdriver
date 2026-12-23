import { spawn } from 'node:child_process';
export interface Out { code: number; stdout: Buffer; stderr: string }
export function run(cmd: string, args: string[], input: string, timeoutMs = 30000): Promise<Out> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [], err: Buffer[] = [];
    const to = setTimeout(() => { p.kill('SIGKILL'); reject(new Error(`timeout: ${cmd}`)); }, timeoutMs);
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => err.push(d));
    p.stdin.on('error', () => {});
    p.on('error', (e) => { clearTimeout(to); reject(e); });
    p.on('close', (code) => { clearTimeout(to); resolve({ code: code ?? -1, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString('utf8') }); });
    p.stdin.end(input);
  });
}
