// Flag accumulation, and CALL: a transaction opened inside it, and commits or rollbacks before a deadlock.
import { open } from "./probe.ts";
for (const [name, port] of [["mysql", 33060], ["maria", 33070]] as const) {
  console.log("=====", name);
  const c = await open(port), r = await open(port);
  const q = async (s: string, x = c, code = 3) => console.log((x === c ? "" : "  rival ") + s.slice(0, 70).padEnd(70), await x.query(s, code));
  for (const p of ["p4","p5","p6","p7","p8"]) await q("drop procedure if exists " + p);
  await q("delete from t where id>2");
  await q("create procedure p4() begin create table if not exists d (i int); update t set v=v+1 where id in (1,2); end");
  await q("create procedure p5() begin create table if not exists d (i int); start transaction; update t set v=v+1 where id=1; do sleep(1); update t set v=v+1 where id=2; end");
  await q("create procedure p6() begin start transaction; insert into t values (30,0); end");
  await q("create procedure p7() begin create table if not exists d (i int); select 1; end");
  await q("create procedure p8() begin rollback; update t set v=v+1 where id in (1,2); end");
  await q("SET SESSION session_track_transaction_info='STATE'");
  console.log("--- accumulation");
  for (const s of ["START TRANSACTION", "select 1", "insert into t values (20,0)", "savepoint a", "select * from t", "insert into t values (21,0)", "rollback to savepoint a", "select 2", "insert into t values (1,0)"]) await q(s);
  await q("", c, 0x0e); await q("select 3"); await q("rollback");
  console.log("--- call that begins");
  for (const s of ["START TRANSACTION", "insert into t values (31,0)", "call p6()", "rollback", "delete from t where id>2"]) await q(s);
  console.log("--- call ddl no error");
  for (const s of ["START TRANSACTION", "insert into t values (32,0)", "call p7()", "delete from t where id>2"]) await q(s);
  for (const [proc, label] of [["p4", "ddl then autocommit deadlock"], ["p5", "ddl, begin, deadlock"], ["p8", "rollback in proc then deadlock"]]) {
    for (const mine of ["update t set v=1 where id=1", "insert into t values (40,0)"]) {
    console.log("---", label, "| ours:", mine);
    await q("drop table if exists d");
    await q("START TRANSACTION", r); await q("insert into t values (10,0),(11,0),(12,0),(13,0),(14,0),(15,0),(16,0)", r); await q("update t set v=2 where id=2", r);
    await q("START TRANSACTION"); await q(mine);
    const call = c.query(`call ${proc}()`); await Bun.sleep(1800);
    await q("update t set v=2 where id=1", r);
    console.log("call ->", await Promise.race([call, Bun.sleep(3000).then(() => "still waiting")]));
    await q("rollback", r);
    await call;
    await q("", c, 0x0e); await q("select 1"); await q("rollback"); await q("delete from t where id>2");
  } }
  c.close(); r.close();
}
