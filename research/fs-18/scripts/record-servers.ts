// Records what the study ran against: image digests, exact versions and the defaults that matter. Usage: bun scripts/record-servers.ts
import { SERVERS, Session, waitForServers, writeJson } from './lib.ts';
await waitForServers(SERVERS);
const out: any[] = [];
for (const sv of SERVERS) {
  const s = await Session.open(sv, { multi: false });
  const one = async (sql: string) => String((await s.rawRows(sql))[0]![0]);
  const dig = Bun.spawnSync(['docker', 'image', 'inspect', sv.image, '--format', '{{index .RepoDigests 0}}']).stdout.toString().trim();
  out.push({
    id: sv.id, profile: sv.profile, image: sv.image, imageDigest: dig, version: await one('SELECT VERSION()'), versionComment: await one('SELECT @@version_comment'),
    defaults: {
      sql_mode: await one('SELECT @@GLOBAL.sql_mode'), session_track_system_variables: await one('SELECT @@GLOBAL.session_track_system_variables'),
      character_set_server: await one('SELECT @@GLOBAL.character_set_server'), collation_server: await one('SELECT @@GLOBAL.collation_server'),
      character_set_client_after_handshake_45: (await s.readState()).clientCharset,
    },
  });
  await s.close();
}
writeJson('results/servers.json', out);
console.log(out.map((o) => `${o.id} ${o.version} ${o.imageDigest}`).join('\n'));
