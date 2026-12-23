#!/bin/bash
# Start/stop the four servers with their users and tables (throwaway passwords, 127.0.0.1 only). usage: servers.sh up|down
# ProxySQL and MaxScale are started per step by scripts/targets.ts. Adapted from research/fs-09b/scripts/servers.sh.
cd "$(dirname "$0")"
PW=fs24-throwaway
case "$1" in
  up)
    bun -e 'for (const s of JSON.parse(require("fs").readFileSync("servers.json","utf8"))) console.log(s.id, s.family, s.image, s.port)' | while read -r id fam img port; do
      docker rm -f fs24-$id >/dev/null 2>&1
      env=MYSQL; [ $fam = mariadb ] && env=MARIADB
      docker run -d --name fs24-$id -p 127.0.0.1:$port:3306 -e ${env}_ROOT_PASSWORD=$PW -e ${env}_ROOT_HOST=% $img --innodb-buffer-pool-size=64M --max-connections=300 >/dev/null && echo started fs24-$id
    done
    bun -e 'for (const s of JSON.parse(require("fs").readFileSync("servers.json","utf8"))) console.log(s.id, s.family)' | while read -r id fam; do
      cli=$fam; [ $fam = mysql ] || cli=mariadb
      for i in $(seq 90); do docker exec -e MYSQL_PWD=$PW fs24-$id $cli -h127.0.0.1 -uroot -e 'select 1' >/dev/null 2>&1 && break; sleep 2; done
      sql="create database p; create table p.t3 (i int); insert into p.t3 values (1),(2),(3);
        create table p.w (tag varchar(40), i int);
        create user app@'%' identified by 'fs24-app'; grant all on p.* to app@'%';
        create user other@'%' identified by 'fs24-app'; grant all on p.* to other@'%';"
      [ $fam = mariadb ] && sql="$sql create user mx@'%' identified by 'fs24-mx'; grant select on mysql.* to mx@'%'; grant show databases, replication client, slave monitor on *.* to mx@'%';"
      docker exec -e MYSQL_PWD=$PW fs24-$id $cli -h127.0.0.1 -uroot -e "$sql" && echo ready fs24-$id
    done;;
  down) docker ps -aq --filter name=fs24- | xargs -r docker rm -f;;
esac
