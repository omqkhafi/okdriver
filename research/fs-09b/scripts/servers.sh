#!/bin/bash
# Start/stop the four servers and ProxySQL (throwaway password, 127.0.0.1 only). usage: servers.sh up|down|status
cd "$(dirname "$0")"
PW=fs09b-throwaway
PROXY=proxysql/proxysql@sha256:87013d022a1ed025429ec1e1c910e6bff9d93e6171e04080dbf4732447f2b793
case "$1" in
  up)
    bun -e 'for (const s of JSON.parse(require("fs").readFileSync("servers.json","utf8"))) console.log(s.id, s.family, s.image, s.port)' | while read id fam img port; do
      docker rm -f fs09b-$id >/dev/null 2>&1
      env=MYSQL; [ $fam = mariadb ] && env=MARIADB
      docker run -d --name fs09b-$id -p 127.0.0.1:$port:3306 -e ${env}_ROOT_PASSWORD=$PW -e ${env}_ROOT_HOST=% $img --innodb-buffer-pool-size=64M --max-connections=300 >/dev/null && echo started fs09b-$id
    done
    docker rm -f fs09b-proxysql >/dev/null 2>&1
    docker run -d --name fs09b-proxysql --network host $PROXY >/dev/null && echo started fs09b-proxysql;;
  down) docker ps -aq --filter name=fs09b- | xargs -r docker rm -f;;
  status) docker ps -a --filter name=fs09b- --format '{{.Names}} {{.Status}}';;
esac
