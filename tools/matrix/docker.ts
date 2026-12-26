// The containers of one target. Every name starts with `okdm-<target>`, so that targets run side by side.
import { spawnSync } from "node:child_process";

export function docker(args: readonly string[], timeoutMs = 600_000): string {
  const done = spawnSync("docker", args, { encoding: "utf8", timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 });
  if (done.status !== 0) throw new Error(`docker ${args[0]} failed: ${(done.stderr || done.stdout || String(done.error)).trim().slice(-600)}`);
  return done.stdout.trim();
}

const quietly = (args: readonly string[]): string => {
  const done = spawnSync("docker", args, { encoding: "utf8" });
  return `${done.stdout ?? ""}${done.stderr ?? ""}`.trim();
};

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function until<T>(what: string, attempt: () => T | Promise<T>, ms = 180_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    try {
      return await attempt();
    } catch (error) {
      if (Date.now() > end || (error as { fatal?: boolean }).fatal === true) throw new Error(`${what}: ${(error as Error).message}`);
      await sleep(1000);
    }
  }
}

export interface Box {
  readonly name: string;
  /** The published port on 127.0.0.1 of a container port. */
  port(of: number): number;
  exec(...command: string[]): string;
  /** Waits until `probe` succeeds. A container that has exited fails at once, with its log. */
  ready(...probe: string[]): Promise<void>;
  /** The same container started again: `ready` after it, and ask for `port` again. */
  restart(): void;
  log(): string;
}

export interface Run {
  readonly env?: Readonly<Record<string, string>>;
  readonly ports?: readonly number[];
  readonly options?: readonly string[];
  readonly command?: readonly string[];
}

export class Stack {
  private readonly names: string[] = [];
  readonly network: string;

  constructor(readonly prefix: string) {
    this.network = `okdm-${prefix}`;
    this.down();
    docker(["network", "create", this.network]);
  }

  run(role: string, image: string, run: Run = {}): Box {
    const name = `${this.network}-${role}`;
    quietly(["rm", "-fv", name]);
    this.names.push(name);
    docker([
      "run", "-d", "--name", name, "--network", this.network, "--network-alias", role,
      ...(run.ports ?? []).flatMap((p) => ["-p", `127.0.0.1::${p}`]),
      ...Object.entries(run.env ?? {}).flatMap(([k, v]) => ["-e", `${k}=${v}`]),
      ...(run.options ?? []),
      image,
      ...(run.command ?? []),
    ]);
    const exec = (...command: string[]): string => docker(["exec", name, ...command], 30_000);
    const log = (): string => quietly(["logs", "--tail", "25", name]);
    return {
      name,
      exec,
      log,
      restart: () => void docker(["restart", name]),
      port: (of) => Number(docker(["port", name, String(of)]).split("\n")[0]!.split(":").pop()),
      ready: async (...probe) => {
        await until(`${name} did not become ready`, () => {
          if (quietly(["inspect", "-f", "{{.State.Running}}", name]) !== "true") throw Object.assign(new Error(`the container exited: ${log().slice(-600)}`), { fatal: true });
          exec(...probe);
        });
      },
    };
  }

  down(): void {
    const found = quietly(["ps", "-aq", "--filter", `name=^${this.network}-`]);
    if (found !== "") quietly(["rm", "-fv", ...found.split("\n")]);
    quietly(["network", "rm", this.network]);
  }
}
