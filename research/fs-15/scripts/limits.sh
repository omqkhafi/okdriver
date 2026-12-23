#!/bin/sh
# Reproduces the oracle limits listed in corpus.ts, and the CLI output forms the parsers cannot use for bytes.
# Run from research/fs-15: sh scripts/limits.sh > results/limits.txt  (needs sqlite3, bun, node and docker)
q="select 'a' || char(0) || 'b' a"
echo "== text NUL: sqlite3 $(sqlite3 -version | cut -d' ' -f1)"; printf '.mode quote\n%s;\n' "$q" | sqlite3 :memory:
echo "== text NUL: bun:sqlite, Bun $(bun -v)"
bun -e "const {Database}=require('bun:sqlite'); console.log(JSON.stringify(new Database(':memory:').query(\"$q\").get()))"
echo "== text NUL: node:sqlite, Node $(node -v)"
node --no-warnings -e "const {DatabaseSync}=require('node:sqlite'); console.log(JSON.stringify(new DatabaseSync(':memory:').prepare(\"$q\").get()))"
echo "== -0.0: sqlite3"; printf '.mode quote\nselect -0.0 a, 0.0 b;\n' | sqlite3 :memory:
echo "== empty result with .headers on: sqlite3 (nothing is printed between the lines)"
printf '.mode quote\n.headers on\nselect 1 a where 0;\n' | sqlite3 :memory:; echo "== end"
for e in mysql mariadb; do
  bun scripts/run.ts up $e >/dev/null
  echo "== text NUL: $e CLI, --xml then batch (od -c)"
  docker exec -e MYSQL_PWD=fs15 fs15-$e $e -uroot --default-character-set=utf8mb4 --xml -e "select concat('a', char(0), 'b') a" | grep '<field' | od -c
  docker exec -e MYSQL_PWD=fs15 fs15-$e $e -uroot --default-character-set=utf8mb4 --batch --binary-mode -e "select concat('a', char(0 using utf8mb4), 'b') a" | od -c
  docker rm -f -v fs15-$e >/dev/null
done
