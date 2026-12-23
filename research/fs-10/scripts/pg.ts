// A throwaway PostgreSQL 19.0 container for the snapshot and the PREPARE oracle.
// Each call starts a container with its own name and stops it afterwards; `--rm` lets Docker drop it.
import { SQL } from "bun";
import { readFileSync } from "node:fs";

const docker = (args: string[]) => Bun.spawnSync(["docker", ...args], { stdout: "pipe", stderr: "pipe" });

export async function startPostgres(): Promise<{ db: SQL; stop: () => Promise<void> }> {
  const name = `fs10-pg-${process.pid}`;
  const up = docker(["run", "-d", "--rm", "--name", name, "-p", "127.0.0.1:55610:5432", "-e", "POSTGRES_HOST_AUTH_METHOD=trust", "postgres:19.0"]);
  if (up.exitCode !== 0) throw new Error(up.stderr.toString());
  for (let i = 0; ; i++) {
    const db = new SQL({ url: "postgres://postgres@127.0.0.1:55610/postgres", max: 1 });
    try {
      await db`select 1`;
      await db.unsafe(readFileSync(new URL("../schema/schema.sql", import.meta.url), "utf8"));
      return {
        db,
        stop: async () => {
          await db.close();
          docker(["stop", name]);
        },
      };
    } catch (error) {
      await db.close().catch(() => {});
      if (i > 60) {
        docker(["stop", name]);
        throw error;
      }
      await Bun.sleep(500);
    }
  }
}
