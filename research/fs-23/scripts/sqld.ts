// A local libSQL server in Docker. Image pinned by digest.
import { $ } from "bun";
import { mkdirSync } from "node:fs";

export const IMAGE = "ghcr.io/tursodatabase/libsql-server@sha256:df2fc3d8753aa096b0df0d1f2a16d6009442992f62b2bc6292d96b8a3f5f6de9";

export async function startSqld(name: string, env: Record<string, string> = {}) {
  await $`docker rm -f -v ${name}`.quiet().nothrow();
  const flags = Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
  await $`docker run -d --name ${name} -p 127.0.0.1::8080 ${flags} ${IMAGE}`.quiet();
  const port = (await $`docker port ${name} 8080`.text()).trim().split(":").at(-1)!;
  const http = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    try {
      await fetch(`${http}/health`);
      break;
    } catch (e) {
      if (i > 100) throw e;
      await Bun.sleep(100);
    }
  }
  const version = (await $`docker exec ${name} sqld --version`.text()).split("\n")[0]!;
  return { http, ws: `ws://127.0.0.1:${port}`, version };
}

export const stopSqld = (name: string) => $`docker rm -f -v ${name}`.quiet().nothrow();

/** Copy the database files out so an independent reader can open them. */
export async function copyDb(name: string, dir: string): Promise<string> {
  mkdirSync(dir, { recursive: true });
  await $`docker cp ${name}:/var/lib/sqld/iku.db/dbs/default/. ${dir}`.quiet();
  return `${dir}/data`;
}
