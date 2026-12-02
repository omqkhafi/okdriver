#!/usr/bin/env bash
# Records whether workerd allows code generation while the module is being evaluated (start-up) and not inside a request.
# Needs work/wd from a previous `node drive.ts workerd` (the bundle and config). Writes results/workerd-startup.json.
set -euo pipefail
cd "$(dirname "$0")/../work/wd"
taskset -c 2 ../../../../node_modules/.bin/workerd serve --experimental config.capnp > /dev/null 2>&1 &
pid=$!
trap 'kill $pid 2>/dev/null || true' EXIT
for i in $(seq 1 50); do curl -s -X POST 127.0.0.1:8815/info -d '{}' -o /tmp/fs12-info.json && break || sleep 0.2; done
node -e "const i=JSON.parse(require('fs').readFileSync('/tmp/fs12-info.json','utf8')); console.log(JSON.stringify({functionAtStartup:i.functionAtStartup,functionInRequest:i.hasFunction,ua:i.ua},null,1))" > ../../results/workerd-startup.json
cat ../../results/workerd-startup.json
