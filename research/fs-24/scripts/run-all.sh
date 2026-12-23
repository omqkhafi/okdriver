#!/usr/bin/env bash
# Every recorded step. Needs bun, Docker and Docker Hub. Each step is one `timeout 900` process (the 15-minute cap).
# Run from research/fs-24 after `scripts/servers.sh up` and `bun scripts/freeze.ts write`.
#   scripts/run-all.sh direct|proxysql|maxscale
# The recorded run had two lanes side by side: `direct` then `maxscale`, and `proxysql`, each with its own hop port.
cd "$(dirname "$0")/.." || exit 1
step() { # target cell [args]
  echo "== $* $(date -u +%H:%M:%S)"
  timeout 900 bun scripts/study.ts "$@" > "work/$1.$2${3:-}.log" 2>&1 || echo "FAILED $* (exit $?)"
}
mkdir -p work
case "$1" in
  direct)
    export HOP=35501
    for s in my84 my97 ma114 ma131; do
      v="F0 F1 F2"; [[ $s == ma* ]] && v="F0 F1 F2 F3 F4 F5"
      step direct-$s reach; step direct-$s behaviour; step direct-$s idle
      for x in $v; do step direct-$s sweep --variant=$x; done
      step direct-$s pipeline
    done;;
  proxysql)
    export HOP=35502
    for s in ma114 ma131 my84 my97; do
      t=proxysql-$s
      step $t reach; step $t idle; step $t ids; step $t pipeline
      for x in F0 F1 F2; do step $t sweep --variant=$x; step $t cross --variant=$x; done
    done;;
  maxscale)
    export HOP=35503
    for t in maxscale-ma114 maxscale-ma131 maxshared-ma114 maxshared-ma131; do
      step $t reach; step $t idle; step $t ids; step $t pipeline
      for x in F0 F1 F2; do step $t sweep --variant=$x; step $t cross --variant=$x; done
    done;;
  *) echo "usage: $0 direct|proxysql|maxscale"; exit 2;;
esac
echo "done $1 $(date -u +%H:%M:%S)"
